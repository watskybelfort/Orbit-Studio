/**
 * Grabación de micro a la playlist (el flujo de voz sobre beat de Orbit):
 * el botón de grabar abre el micro, graba mientras suena el transporte y al
 * parar guarda la toma como WAV en userData/recordings (esquema `recording:`
 * en SampleRef.path), la sube al kernel y coloca el clip de audio en el beat
 * donde empezó — todo en un undo.
 *
 * **La toma la captura el KERNEL, en crudo.** Antes esto lo hacía
 * `MediaRecorder`, que en este Electron solo sabe webm/opus: cada toma se
 * comprimía con pérdida y se volvía a decodificar para escribirla como WAV de
 * 24 bits que ya no tenía 24 bits de información. Ahora el micro entra por la
 * entrada del nodo del kernel y sus muestras vuelven tal cual en los frames de
 * medidores. Además arranca en el bloque siguiente al mensaje (~3 ms) en vez
 * de cuando el navegador tenga a bien abrir su codificador.
 *
 * **Y una toma por ENTRADA ARMADA, no una sola.** Con una interfaz de varias
 * entradas, cada ruta armada (`model/input-routing.ts` de `@orbit/core`)
 * graba lo suyo y cae en SU pista, todo en el mismo paso de undo: dos micros
 * a la vez salen de UN stream multicanal, nunca de dos `getUserMedia` sobre el
 * mismo aparato — el motivo está tres párrafos más abajo, en `startRecording`.
 */

import {
  armedInputRoutes,
  beatsInBar,
  meterBeatUnit,
  newId,
  type Clip,
  type Command,
  type EffectSlot,
  type Id,
  type Project,
  type ResolvedInputRoute,
  type SampleRef,
  type TimeSig,
  tr,
} from '@orbit/core';
import { encodeWav, type InputCaptureChunk } from '@orbit/engine';
import { create } from 'zustand';
import { sha1Hex } from '../browser/sound-actions';
import { currentBeat, engine, ensureAudioReady, play, playbackRequestVersion, setPlayMode, stopPlayback, store } from './app';
import { onAudioCut } from './audio-health';
import {
  currentInputRoutes,
  currentInputStream,
  inputMonitorGeneration,
  isInputMonitorOpening,
  setInputStreamFactory,
  startInputMonitor,
  stopInputMonitor,
  tuneForTake,
  useInputMonitorStore,
} from './input-monitor';
import { getLatencyCompensationSamples, useLatencyCalibrationStore } from './latency-calibration';
import { latencyBeats, placePrerollClip, takeCompensationSamples } from './input-latency';
import { noSignalText, peakOf, shouldWarnNoSignal, silentTakeWarning, takeClipWarning } from './capture-peak';
import {
  activeRecordingJournalId,
  discardRecordingJournal,
  finishRecordingJournal,
  journalChunk,
  journalPrintedChunk,
  startRecordingJournal,
} from './recording-journal';
import { collectWorkletSamples, noteRecordingWritten, withPinnedSamples } from './sample-gc';
import { classifyOverlap, heightForTakeLanes, nextTakeNumber, recordedTakeSegments, takeName, type OverlapDecision, type OverlapPolicy } from './take-stack';
import { journalSampleId } from './take-journal';
import { framesToBeats, LivePeaks, liveTakeClips, type LiveTakeClip } from './live-take';
import { useUiStore } from './ui';
import { takeCutsNotice, type TakeCut, type TakePiece } from './record-cuts';
import { lastLocalUndo, toast, undoAction, type ToastKind, type UndoTarget } from './toasts';
import {
  barLabel,
  DEFAULT_RECORD_PREFS,
  describeTakeStart,
  parseRecordPrefs,
  planNextTake,
  RECORD_PREFS_KEY,
  resolveRecordTarget,
  routeKey,
  type NextTake,
  type RecordGrid,
  type RecordMode,
  type RecordPrefs,
  type RecordTarget,
  type Span,
} from './record-plan';
import { voicedEndFrames, voicedOnsetFrame } from './take-trim';
import { planVocalSetup } from './vocal';
import {
  PrintedJournalStream,
  activeInputChain,
  assemblePrinted,
  printedTakeCommands,
  rawTakeName,
  type PrintedPart,
  type StereoTake,
} from './printed-capture';

export type RecorderPhase = 'idle' | 'countin' | 'recording' | 'saving';

interface RecorderState extends RecordPrefs {
  phase: RecorderPhase;
  error: string | null;
  /** Beats que faltan durante la cuenta (para el rótulo del botón: 4·3·2·1). */
  countdown: number;
  /** Tomas no insertadas o guardados fallidos de una sesión anterior. */
  recoveryNotice: string | null;
  /**
   * Selección de tiempo de la Playlist (la que pinta la marca de «próxima
   * toma»): la región que re-graba el modo «Nueva toma encima». Vive aquí para
   * que la marca y `startRecording` decidan con la MISMA selección.
   */
  selection: Span | null;
}

export const useRecorderStore = create<RecorderState>(() => ({
  ...DEFAULT_RECORD_PREFS,
  phase: 'idle',
  error: null,
  countdown: 0,
  recoveryNotice: null,
  selection: null,
}));

/** Clave de los avisos del grabador en la cola: uno nuevo sustituye al anterior. */
export const RECORDER_TOAST = 'recorder';

/**
 * Aviso del grabador por la cola de avisos. Antes era un `notice` que competía
 * por el hueco único de la barra con los de archivo y export (y se tapaban).
 */
function recorderToast(text: string, kind: ToastKind = 'info'): void {
  toast({ text, kind, dedupeKey: RECORDER_TOAST });
}

/**
 * La Playlist publica aquí su selección de tiempo (o null al soltarla). No es
 * una preferencia: no se guarda en ajustes.
 */
export function setRecordSelection(selection: Span | null): void {
  const next = selection && selection.end > selection.start ? { start: selection.start, end: selection.end } : null;
  const prev = useRecorderStore.getState().selection;
  if (prev === next || (prev && next && prev.start === next.start && prev.end === next.end)) return;
  useRecorderStore.setState({ selection: next });
}

// ── Preferencias persistentes (modo, rejilla, pre-roll, clic, recorte) ────

/** El usuario tocó una preferencia antes de que terminara de leerse el archivo. */
let prefsTouched = false;

function savePrefs(): void {
  const s = useRecorderStore.getState();
  const payload: RecordPrefs = {
    mode: s.mode, grid: s.grid, countInBars: s.countInBars,
    clickInCountIn: s.clickInCountIn, trimSilence: s.trimSilence,
  };
  const api = typeof window !== 'undefined' ? window.orbit : undefined;
  void api?.settings?.set?.({ [RECORD_PREFS_KEY]: payload })?.catch(() => undefined);
}

function setPrefs(patch: Partial<RecordPrefs>): void {
  prefsTouched = true;
  useRecorderStore.setState(patch);
  savePrefs();
}

/**
 * Lee las preferencias guardadas. Solo aplica lo válido y lo que no se tocó ya.
 * Se lanza sola una vez al cargar el módulo (ver el final del archivo); se
 * exporta para releerlas a mano.
 */
export async function loadRecorderPrefs(): Promise<void> {
  try {
    const api = typeof window !== 'undefined' ? window.orbit : undefined;
    const all = await api?.settings?.get?.();
    if (prefsTouched || !all) return;
    const parsed = parseRecordPrefs(all[RECORD_PREFS_KEY]);
    if (Object.keys(parsed).length > 0) useRecorderStore.setState(parsed);
  } catch {
    // Sin ajustes legibles se queda lo de fábrica.
  }
}

/** Modo de grabación: seguir después de lo último, nueva toma encima o desde el cursor. */
export function setRecordMode(mode: RecordMode): void {
  setPrefs({ mode });
}

/** Rejilla a la que se redondea el inicio en modo «seguir después». */
export function setRecordGrid(grid: RecordGrid): void {
  setPrefs({ grid });
}

/** Compases de pre-roll: 0, 1 o 2. */
export function setCountInBars(bars: number): void {
  setPrefs({ countInBars: Math.min(2, Math.max(0, Math.round(bars))) });
}

/** ¿Suena el clic del metrónomo en el pre-roll? */
export function setClickInCountIn(on: boolean): void {
  setPrefs({ clickInCountIn: on });
}

/** Recortar el silencio final de las tomas (no destructivo). */
export function setTrimSilence(on: boolean): void {
  setPrefs({ trimSilence: on });
}

export function dismissRecorderRecovery(): void {
  useRecorderStore.setState({ recoveryNotice: null });
}

export function dismissRecorderError(): void {
  useRecorderStore.setState({ error: null });
}

/**
 * Pista donde cayó la última toma DE CADA ENTRADA: la siguiente vuelve a esa
 * pista (paso «memoria» de `resolveRecordTarget`), y ahí `classifyOverlap`
 * decide si continúa en el carril 0 o se apila como otra versión. Va por ruta
 * y no global porque con dos micros a la vez cada uno tiene su propia pista —
 * apilar la guitarra encima de la voz sería comping entre cosas distintas.
 *
 * La clave es el id de la ruta; la entrada implícita (sin enrutado declarado)
 * usa la cadena vacía, o sea el comportamiento de siempre.
 */
const lastTakeTrackByRoute = new Map<string, Id>();
/** Estamos recogiendo muestras del kernel. */
let capturing = false;

interface RecordingSession {
  epoch: number;
  projectId: string;
  title: string;
  arrangementId: string;
  tempo: number;
  rate: number;
  latency: number;
  /** Beat donde entra la toma (lo planeó `record-plan.ts`). */
  start: number;
  /**
   * Beat del transporte donde empezó la CAPTURA. Con pre-roll es antes de
   * `start`: lo cantado en la cuenta (la anacrusa) también se graba.
   */
  captureStart: number;
  /** Cómo se tratan los solapes al guardar (ver `classifyOverlap`). */
  policy: OverlapPolicy;
  /** Modo toma sin loop: la captura se para sola en `punch.end`. */
  punch: Span | null;
  /** Recortar la cola de silencio al guardar. */
  trimSilence: boolean;
  /** Entradas que graban a la vez (para elegir pista). */
  armedCount: number;
  /** Índice de la entrada principal (la «voz» de la grabación). */
  primaryIndex: number;
  /** El monitor ya abierto o pendiente se toma prestado: no se cierra. */
  ownsInput: boolean;
  inputGeneration: number;
  cancelled: boolean;
  metronome: boolean;
  /** Región de loop activa al empezar: la toma se parte en sus vueltas. */
  loop: { start: number; end: number } | null;
  /** El segundo 0 del WAV en el reloj del sonido, y cuánto acabó durando. */
  audioStart: number | null;
  audioSeconds: number;
  /** Cortes de sonido mientras se grababa (REN-05). */
  cuts: TakeCut[];
  /** Vuelve a decir cómo quedó la toma: un corte del final se confirma con ella ya guardada. */
  announce?: () => void;
  unsubscribe: () => void;
  finishTail?: () => void;
  stopping?: Promise<void>;
}

let session: RecordingSession | null = null;
const sessionCurrent = (take: RecordingSession) => !take.cancelled &&
  take.epoch === store.historyEpoch && take.projectId === store.project.id;
const ownsRecorder = (take: RecordingSession) => session === take && sessionCurrent(take);

/** Una toma en curso: los trozos que va soltando el kernel para UNA ruta. */
interface TakeBuffer {
  /** Índice de la ruta dentro de `currentInputRoutes()`. */
  index: number;
  route: ResolvedInputRoute;
  left: Float32Array[];
  right: Float32Array[];
  total: number;
  /**
   * Pico absoluto de lo capturado. Se mide al empujar cada bloque y no al
   * guardar: recorrer la toma entera dos veces al final es trabajo de más en
   * el único momento en que el usuario ya está esperando su WAV.
   */
  peak: number;
  /** Ya se avisó en vivo de que no llega señal (C-07): una vez por toma. */
  silenceWarned?: boolean;
  /** Carril de comping que le tocó al colocarla (lo pone `placeOnTrack` al guardar). */
  lane?: number;
  /** Forma de onda resumida para pintar la toma en la Playlist mientras se graba. */
  live: LivePeaks;
  /**
   * La toma IMPRESA (v3.20, docs/AUTOTUNE.md §3.3), trozo a trozo y en paralelo
   * a `left`/`right`: null en los paquetes que no la trajeron (sin cadena de
   * entrada encendida). Vacía de impresa = toma solo cruda, como siempre.
   */
  printed: (PrintedPart | null)[];
  /** Retardo de la cadena de entrada (muestras), el del primer paquete impreso. */
  printedLatency: number | null;
  /** Copia de los efectos de entrada encendidos de su pista al empezar a grabar. */
  chain: EffectSlot[];
  /** La impresa camino del diario en disco, ya alineada (respaldo ante un crash). */
  printedJournal: PrintedJournalStream;
}

/**
 * Las tomas de esta grabación, una por entrada armada y en orden de índice.
 * Vacío = no se está grabando.
 */
let takes: TakeBuffer[] = [];
/**
 * Las tomas recién paradas, mientras se guardan: `releaseInput` vacía `takes`
 * antes de codificar el WAV, y sin esto la toma desaparecería de la Playlist
 * un momento hasta que entra el clip de verdad. Se suelta al terminar.
 */
let savingTakes: TakeBuffer[] = [];

/**
 * Índice de la ruta cuyo audio llega por el camino de SIEMPRE —el
 * `inputCaptureL/R` del frame de medidores, que el kernel rellena con la
 * primera ruta que grabe—. Las demás llegan por `engine.onInputCaptures`.
 *
 * Que la primera siga viniendo por donde vino siempre no es una peculiaridad
 * gratuita: es lo que deja intacto el caso normal (un micro, una toma) y con
 * él la calibración de latencia, que se cuelga de ese mismo camino.
 */
let primaryRoute = 0;

/**
 * La impresa de la ruta principal, en espera de su cruda. El motor manda la
 * cruda de esa ruta por el camino de siempre (`inputCaptureL/R`, que llega por
 * `pushInputChunk`) y su impresa dentro de `inputCaptures`, que se reparte
 * ANTES que los medidores (`engine.ts`). Se emparejan por identidad: el kernel
 * pone en los dos sitios el MISMO Float32Array crudo.
 */
let primaryPrinted: { raw: Float32Array; part: PrintedPart; latency: number } | null = null;

/**
 * Sumidero alternativo para la entrada en crudo: lo usa la calibración de
 * latencia (`latency-calibration.ts`) para quedarse con los paquetes en vez
 * de que caigan en la toma. Las dos cosas NUNCA corren a la vez —grabar una
 * toma y calibrar el bucle del aparato se rechazan mutuamente, ver
 * `startRecording` y `runLatencyCalibration`— así que no hace falta
 * repartir, solo desviar.
 */
let rawInputSink: ((left: Float32Array, right: Float32Array) => void) | null = null;

export function setRawInputSink(
  sink: ((left: Float32Array, right: Float32Array) => void) | null,
): void {
  rawInputSink = sink;
}

/**
 * Trozo de entrada en crudo de un frame del kernel (lo llama el puente de
 * medidores). Llegan cada ~43 ms y se pegan al final sin copiar nada: la
 * concatenación se hace UNA vez, al cerrar la toma.
 *
 * Este camino trae SIEMPRE la primera ruta que esté grabando, y es el que
 * comparte con la calibración: mientras su sumidero está puesto, aquí no se
 * queda nada. Las rutas de más (grabar dos micros a la vez) no pasan por aquí
 * —pasan por `handleInputCaptures`— justamente para que este desvío siga
 * siendo lo que era: un `if` al principio y nada más.
 */
export function pushInputChunk(left: Float32Array, right: Float32Array): void {
  if (rawInputSink) {
    rawInputSink(left, right);
    return;
  }
  if (!capturing) return;
  const pending = primaryPrinted;
  primaryPrinted = null;
  const paired = pending && pending.raw === left ? pending : null;
  pushTakeChunk(primaryRoute, left, right, paired?.part ?? null, paired?.latency ?? 0);
}

/** Pega un trozo a la toma de una ruta (si esa ruta está grabando). */
function pushTakeChunk(
  routeIndex: number,
  left: Float32Array,
  right: Float32Array,
  printed: PrintedPart | null = null,
  latency = 0,
): void {
  const take = takes.find((t) => t.index === routeIndex);
  if (!take) return;
  take.left.push(left);
  take.right.push(right);
  take.printed.push(printed);
  if (printed && take.printedLatency === null) take.printedLatency = latency;
  take.total += left.length;
  const peak = peakOf(left, right);
  if (peak > take.peak) take.peak = peak;
  // Entrada muerta: a los pocos segundos sin nada, se dice YA, mientras aún
  // se puede parar y revisar el micro (C-07).
  if (shouldWarnNoSignal(take.peak, take.total, session?.rate ?? 0, take.silenceWarned === true)) {
    take.silenceWarned = true;
    recorderToast(noSignalText(), 'warning');
  }
  take.live.push(left, right);
  // Copia de seguridad en disco: si la app muere, esto es lo único que queda.
  journalChunk(routeIndex, left, right);
  // Y la impresa, si la hay: sin ella, recuperar la toma devolvía la voz sin
  // el autotune que se oyó al cantar.
  const aligned = take.printedJournal.push(left, right, printed, latency);
  if (aligned) journalPrintedChunk(routeIndex, aligned.left, aligned.right);
}

/**
 * Las rutas de MÁS de una grabación multicanal, tal como las manda el motor, y
 * la impresa de todas (la principal incluida).
 *
 * La cruda de la principal se salta a propósito: esa llega por
 * `pushInputChunk` con el mismo Float32Array, y recogerla dos veces duplicaría
 * la toma. De la principal aquí solo se guarda su impresa, que espera a su
 * cruda (`primaryPrinted`). Y con la calibración en marcha `takes` está vacío,
 * así que esto no hace nada — las dos cosas no corren nunca a la vez (ver
 * `startRecording`).
 */
function handleInputCaptures(chunks: InputCaptureChunk[]): void {
  if (!capturing) return;
  for (const chunk of chunks) {
    const part = chunk.printedL && chunk.printedR ? { left: chunk.printedL, right: chunk.printedR } : null;
    if (chunk.routeIndex === primaryRoute) {
      primaryPrinted = part ? { raw: chunk.left, part, latency: chunk.inputLatency ?? 0 } : null;
      continue;
    }
    if (takes.length < 2) continue;
    pushTakeChunk(chunk.routeIndex, chunk.left, chunk.right, part, chunk.inputLatency ?? 0);
  }
}

function concatChunks(parts: Float32Array[], total: number): Float32Array {
  const out = new Float32Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/**
 * Fuente del micro, inyectable para QA (fuente sintética, sin micro real). Se
 * queda como envoltorio del monitor de entrada, que es quien abre el micro
 * ahora, para no romper el gancho que ya existía.
 */
export function setRecorderStreamFactory(f: () => Promise<MediaStream>): void {
  setInputStreamFactory(() => f());
}

export async function toggleRecording(): Promise<void> {
  const { phase } = useRecorderStore.getState();
  if (repeating && phase !== 'recording' && phase !== 'countin') {
    // Entre la toma que se cierra y la que iba a empezar: parar es no empezarla.
    repeating.cancelled = true;
    return;
  }
  if (phase === 'recording') return stopRecording();
  if (phase === 'countin') {
    // Cancelar durante la cuenta: ni toma ni clip.
    cancelCountIn = true;
    return;
  }
  if (phase === 'idle') return startRecording();
}

/** Dónde empezó la última línea grabada. */
let lastLine: { projectId: string; arrangementId: string; start: number } | null = null;
/** «Otra vez» en vuelo: cerrando la toma anterior, aún sin empezar la nueva. */
let repeating: { cancelled: boolean } | null = null;

/** El beat que repetiría «Otra vez», o null si no hay línea que repetir. */
function lineToRepeat(): number | null {
  if (session && useRecorderStore.getState().phase !== 'idle') return session.start;
  const project = store.project;
  return lastLine && lastLine.projectId === project.id && lastLine.arrangementId === project.activeArrangementId
    ? lastLine.start
    : null;
}

/** Repetir una línea: dónde empezó, y el micro que la anterior dejó abierto (su generación). */
interface Repeat { start: number; mic: number | null }

export function canRecordAgain(): boolean {
  return lineToRepeat() !== null;
}

/**
 * «Otra vez» (PRO-08): corta la toma, vuelve a donde empezó con su pre-roll y graba
 * encima. La de antes se guarda debajo, callada. En la cuenta atrás, la reinicia; en
 * reposo, repite la última línea; y sin ninguna, graba como siempre.
 */
export async function recordAgain(): Promise<void> {
  if (repeating) return;
  const { phase } = useRecorderStore.getState();
  // El micro se está abriendo para la primera toma: ya va a empezar donde toca.
  if (phase === 'idle' && starting) return;
  const start = lineToRepeat();
  if (start === null) return startRecording();
  const take = phase === 'idle' ? null : session;
  // El micro no se cierra entre toma y toma: abrirlo cuesta más que guardar la línea.
  let mic: number | null = null;
  if (take?.ownsInput) {
    mic = take.inputGeneration;
    take.ownsInput = false;
  }
  if (phase === 'countin') cancelCountIn = true;
  if (phase === 'recording') {
    if (useUiStore.getState().playing) stopPlayback();
    else void stopRecording(take);
  }
  const mine = { cancelled: false };
  repeating = mine;
  try {
    await (phase === 'countin' ? startRun : take?.stopping);
  } finally {
    repeating = null;
  }
  if (mine.cancelled || starting || (take && !sessionCurrent(take))) {
    if (mic !== null && mic === inputMonitorGeneration()) stopInputMonitor();
    return;
  }
  if (useUiStore.getState().playing) stopPlayback();
  return startRecording({ start, mic });
}

/**
 * Stop/Pausa del TRANSPORTE también cierran la toma en curso.
 *
 * Sin esto, pulsar Espacio o ⏹ paraba el motor y dejaba la fase en
 * `recording`: el micro seguía capturando, el clip crecía con el silencio de
 * después y solo el botón Rec lo cerraba. Es el gesto más natural del mundo
 * —parar la canción— y no puede dejar una toma abierta.
 *
 * Durante la cuenta atrás cancela la cuenta (no hay audio que guardar); en
 * `saving` no hace nada: la toma ya está cerrándose y su WAV no se pierde.
 */
export function stopRecordingForTransport(): void {
  const { phase } = useRecorderStore.getState();
  // (En `countin` la llamada es de la propia cuenta, que se deshace para reiniciarse.)
  if (repeating && phase !== 'countin') repeating.cancelled = true;
  if (phase === 'countin') {
    cancelCountIn = true;
    return;
  }
  if (phase === 'recording') void stopRecording();
}

/** Bandera de cancelación mientras corre la cuenta atrás. */
let cancelCountIn = false;
/** Hay un arranque de grabación en vuelo (ver la guarda de `startRecording`). */
let starting = false;
/** El arranque en curso, para quien tenga que esperar a que se deshaga. */
let startRun: Promise<void> | null = null;

/**
 * Cuenta atrás SIN sitio por delante (grabar desde el compás 1): el transporte
 * se queda parado en el beat objetivo y la cuenta la lleva el KERNEL —clic por
 * beat al tempo del proyecto y, un beat después del último, el transporte
 * entra solo en `target`.
 *
 * Antes esto era un `setTimeout` por compás con el metrónomo puesto, y el
 * metrónomo del kernel solo clica rodando: la cuenta no sonaba. Y el arranque
 * llegaba cuando despertaba el temporizador, no en el beat.
 *
 * Devuelve el beat de entrada JUSTO cuando se cierra la cuenta (medido con el
 * reloj de audio), que es cuando quien llama tiene que abrir el micro.
 */

async function waitCountIn(bars: number, beatsPerBar: number, unit: number, target: number, take: RecordingSession): Promise<number | null> {
  await engine.init();
  if (!ownsRecorder(take)) return null;
  useUiStore.setState({ positionBeats: target });
  engine.seek(target);
  const beats = bars * beatsPerBar;
  useRecorderStore.setState({ phase: 'countin', countdown: beats / unit, error: null });
  /*
   * La espera se mide con el RELOJ DE AUDIO, que es el mismo con el que el
   * kernel enciende el transporte al cerrar la cuenta. Esperar en cambio a
   * que un frame de medidores diga `playing` mete hasta 46 ms entre el
   * downbeat y el `recorder.start()` de quien llama: la toma entera corrida
   * respecto del beat donde luego se coloca su clip.
   */
  const ctx = engine.audioContext;
  const t0 = ctx?.currentTime ?? 0;
  engine.countIn(beats, beatsPerBar, target, unit);
  const countSec = (beats * 60) / Math.max(1, take.tempo);
  // Red de seguridad por si el audio no llegara a sonar (worklet caído,
  // contexto suspendido): sin esto la espera se queda con el micro abierto.
  const deadline = performance.now() + countSec * 1000 + 1500;
  /** ¿Hemos llegado a ver la cuenta viva? (antes del primer frame, no). */
  let sawCount = false;
  while (!cancelCountIn && ownsRecorder(take)) {
    const left = ctx ? t0 + countSec - ctx.currentTime : Infinity;
    if (left <= 0) break;
    if (useUiStore.getState().playing) break;
    if (performance.now() > deadline) {
      engine.cancelCountIn();
      await play(() => ownsRecorder(take));
      break;
    }
    const beatsLeft = engine.lastMeters?.countInBeatsLeft ?? 0;
    // La cuenta estaba viva y ha desaparecido sin encender el transporte:
    // alguien dio a Stop por otro lado (el kernel cancela la cuenta con el
    // stop). Sin esto la espera seguía hasta el plazo y arrancaba sola.
    if (sawCount && beatsLeft === 0) {
      cancelCountIn = true;
      break;
    }
    if (beatsLeft > 0) sawCount = true;
    if (beatsLeft !== useRecorderStore.getState().countdown) {
      useRecorderStore.setState({ countdown: beatsLeft });
    }
    // Fino en el último tramo: el corte tiene que caer EN el downbeat.
    await new Promise((r) => setTimeout(r, left > 0.05 ? 20 : 2));
  }

  if (!ownsRecorder(take)) return null;
  useRecorderStore.setState({ countdown: 0 });
  if (cancelCountIn) {
    cancelCountIn = false;
    engine.cancelCountIn();
    useRecorderStore.setState({ phase: 'idle' });
    return null;
  }
  return target;
}

/**
 * Pre-roll antes de grabar: el transporte arranca en `from` (uno o dos
 * compases antes) y la toma entra EXACTA en `target`, el beat que planeó
 * `record-plan.ts` —tras lo último de la pista, en el cursor o en la región de
 * la toma—.
 *
 * La captura empieza YA en el pre-roll, justo después de la orden de play:
 * lo cantado en la cuenta no se pierde, y una anacrusa (entrar medio beat
 * antes del 1, lo normal en rap) queda dentro de la toma. Que `startCapture`
 * vaya pegado a la orden de play, en la misma tarea, es lo que fija el beat del
 * audio en t=0: los dos mensajes llegan al kernel en el mismo bloque.
 *
 * `click` decide si el metrónomo suena en el pre-roll; sin clic solo suena el
 * proyecto (voz sobre un beat de trap: el clic encima del hi-hat estorba).
 */
async function runCountIn(bars: number, from: number, target: number, take: RecordingSession, click: boolean): Promise<number | null> {
  const unit = meterBeatUnit(store.project.timeSig);
  const wasMetronome = useUiStore.getState().metronome;
  cancelCountIn = false;

  // Grabando desde el compás 1 no hay sitio ANTES para el pre-roll: `from` se
  // recorta a 0, que ya es `target`, y la condición de salida del bucle se
  // cumplía en la primera vuelta — la cuenta atrás no contaba nada y la
  // grabación entraba al instante. Sin sitio por delante, la cuenta se hace
  // con el transporte PARADO y el clic del kernel (no hay beat que oír, así
  // que el clic se mantiene aunque `click` sea falso).
  if (target - from <= 1e-6) {
    return waitCountIn(bars, beatsInBar(store.project.timeSig), unit, target, take);
  }
  const span = target - from;

  if (click) {
    useUiStore.setState({ metronome: true });
    engine.setMetronome(true);
  }
  useUiStore.setState({ positionBeats: from });
  engine.seek(from);
  useRecorderStore.setState({ phase: 'countin', countdown: span / unit, error: null });

  const pendingPlay = play(() => ownsRecorder(take));
  const request = playbackRequestVersion();
  await pendingPlay;
  // La captura arranca con la orden de play (ver arriba): el audio en t=0 es
  // el beat `from`.
  if (ownsRecorder(take) && playbackRequestVersion() === request && !cancelCountIn) {
    take.captureStart = from;
    startCapture();
  }
  const deadline = performance.now() + 1500;
  // Plazo de la cuenta ENTERA. Si el loop no contiene el target, `currentBeat`
  // nunca llega y este bucle no terminaba: se quedaba con el micro abierto y la
  // fase en `countin` hasta que el usuario cancelaba.
  const hardDeadline = performance.now() + (span * 60_000) / Math.max(1, take.tempo) + 5000;
  let acknowledged = false;

  while (!cancelCountIn && ownsRecorder(take)) {
    if (performance.now() > hardDeadline) {
      cancelCountIn = true;
      useRecorderStore.setState({ error: tr('La cuenta atrás no alcanzó el beat de entrada (¿loop fuera del caret?).', 'The count-in didn’t reach the start beat (loop outside the caret?).') });
      break;
    }
    if (playbackRequestVersion() !== request) {
      cancelCountIn = true;
      break;
    }
    // play() envía la orden; el primer medidor tarda hasta unos 46 ms. Un
    // playing=false anterior al acuse no es Stop. Una intención nueva sí lo
    // cancela inmediatamente, y el plazo evita retener el micro sin motor.
    if (!useUiStore.getState().playing) {
      if (acknowledged || performance.now() >= deadline) {
        cancelCountIn = true;
        if (!acknowledged) useRecorderStore.setState({ error: tr('El motor no confirmó el inicio de la reproducción.', 'The engine didn’t confirm playback started.') });
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
      continue;
    }
    acknowledged = true;
    const beat = currentBeat();
    if (beat >= target - 1e-3) break;
    // La cuenta se enseña en BEATS (4·3·2·1), igual que la del kernel. Tope
    // arriba: el primer frame de medidores puede llegar con la posición vieja
    // y la cuenta arrancaría con un beat de más.
    const left = Math.min(span / unit, Math.max(1, Math.ceil((target - beat) / unit)));

    if (left !== useRecorderStore.getState().countdown) {
      useRecorderStore.setState({ countdown: left });
    }
    // Fino en el último tramo: la fase pasa a `recording` EN el downbeat. La
    // captura ya corre desde el pre-roll, así que esto ya no decide dónde
    // empieza el audio —lo fija `captureStart`—, solo cuándo lo ve el usuario.
    await new Promise((r) => setTimeout(r, target - beat < 0.1 ? 2 : 25));
  }

  if (!ownsRecorder(take)) return null;
  if (click && !wasMetronome) {
    useUiStore.setState({ metronome: false });
    engine.setMetronome(false);
  }
  useRecorderStore.setState({ countdown: 0 });
  if (cancelCountIn) {
    cancelCountIn = false;
    if (playbackRequestVersion() === request) stopPlayback();
    useRecorderStore.setState({ phase: 'idle' });
    return null;
  }
  // El transporte viene rodando desde la cuenta: aquí es donde está de verdad.
  return currentBeat();
}

function startRecording(repeat?: Repeat): Promise<void> {
  const run = beginRecording(repeat);
  startRun = run;
  return run;
}

async function beginRecording(repeat?: Repeat): Promise<void> {
  if (!window.orbit) {
    useRecorderStore.setState({ error: tr('Grabar requiere la app de escritorio', 'Recording requires the desktop app') });
    return;
  }
  // `toggleRecording` decide por `phase`, pero `phase` no pasa a 'recording'
  // hasta DESPUÉS de pedir el micro: dos clics rápidos en Rec entraban los dos.
  // El segundo pisaba `media`, la referencia al primer stream se perdía y sus
  // tracks no los paraba nadie —el micro se quedaba abierto hasta cerrar la
  // app— mientras los dos MediaRecorder empujaban al mismo array de trozos.
  if (starting) return;
  // La calibración de latencia se queda con los paquetes de entrada en
  // crudo (ver `rawInputSink`): grabar mientras corre le robaría la toma
  // entera y las tomas saldrían vacías.
  if (useLatencyCalibrationStore.getState().status === 'measuring') {
    useRecorderStore.setState({ error: tr('Calibrando la latencia de entrada: espera a que termine.', 'Calibrating input latency: wait until it finishes.') });
    return;
  }
  starting = true;
  const project = store.project;
  const take: RecordingSession = {
    epoch: store.historyEpoch, projectId: project.id, title: project.meta.title,
    arrangementId: project.activeArrangementId, tempo: project.tempo,
    // La latencia de la toma incluye la de la MEZCLA (PDC de Autotune o
    // limitador): lo que se oía al cantar iba así de tarde (`takeCompensationSamples`).
    rate: engine.sampleRate,
    latency: takeCompensationSamples(
      getLatencyCompensationSamples(),
      engine.mixLatencySeconds(),
      engine.outputLatencySeconds(),
      engine.sampleRate,
    ),
    start: 0, captureStart: 0,
    policy: 'cursor', punch: null, trimSilence: useRecorderStore.getState().trimSilence, armedCount: 1, primaryIndex: 0,
    ownsInput: false, inputGeneration: -1, cancelled: false,
    metronome: useUiStore.getState().metronome,
    loop: useUiStore.getState().loopRegion,
    audioStart: null, audioSeconds: Infinity, cuts: [],
    unsubscribe: () => undefined,
  };
  session = take;
  const unsubscribe = store.subscribeBeforeReplace(() => {
    take.cancelled = true;
    take.unsubscribe();
    if (session !== take) return;
    const inCount = useRecorderStore.getState().phase === 'countin';
    if (inCount) {
      cancelCountIn = true;
      engine.cancelCountIn();
      stopPlayback();
      useUiStore.setState({ metronome: take.metronome });
      engine.setMetronome(take.metronome);
      // Lo capturado en el pre-roll no es una toma: se tira, no se guarda.
      if (capturing) discardRecordingJournal();
    }
    // Cortar AHORA evita que los120ms de cola o el kernel de B entren en A.
    if (!inCount && (capturing || take.stopping)) void stopRecording(take, true);
    else releaseInput(take);
    session = null;
    starting = false;
    lastTakeTrackByRoute.clear();
    useRecorderStore.setState({ phase: 'idle', countdown: 0, error: null });
  });
  take.unsubscribe = () => { unsubscribe(); take.unsubscribe = () => undefined; };
  try {
    await ensureAudioReady();
    if (!ownsRecorder(take)) return;
    // Si el monitor ya tiene el micro abierto, se graba de ESE: abrir un
    // segundo getUserMedia sobre el mismo aparato es pedirle al sistema dos
    // capturas del mismo micro, y en Windows eso va de resamplear por su
    // cuenta a directamente fallar.
    take.ownsInput = currentInputStream() === null && !isInputMonitorOpening();
    if (repeat && repeat.mic !== null && repeat.mic === inputMonitorGeneration()) {
      take.ownsInput = true;
      take.inputGeneration = repeat.mic;
    }
    if (currentInputStream() === null) {
      const opening = startInputMonitor();
      take.inputGeneration = inputMonitorGeneration();
      const opened = await opening;
      if (!ownsRecorder(take)) return;
      if (!opened) throw new Error(useInputMonitorStore.getState().error ?? tr('No se pudo abrir el micro', 'Couldn’t open the mic'));
    }
    take.rate = engine.sampleRate;
    /*
     * Qué se graba: las entradas ARMADAS del proyecto, resueltas contra el
     * aparato que acaba de abrirse. Sin enrutado declarado sale una sola —la
     * implícita, el par 1-2— y todo lo de abajo se comporta exactamente como
     * cuando esto solo sabía grabar un micro.
     *
     * Las rutas que apuntan a canales que este aparato no tiene se quedan
     * fuera (`armedInputRoutes`): armar una entrada que no existe no puede
     * dejar la grabación esperando una toma que no va a llegar nunca.
     */
    // Con el micro ya abierto solo para medir, grabar desde el menú o la paleta
    // no pasa por el botón REC: el Autotune automático se pone aquí, antes de
    // resolver las rutas y de copiar la cadena. Si ya está, no hace nada.
    tuneForTake();
    const armed = armedInputRoutes(currentInputRoutes());
    if (armed.length === 0) {
      throw new Error(
        tr(
          'Ninguna entrada armada con canales disponibles: revisa Ajustes → Entradas.',
          'No armed input has available channels: check Settings → Inputs.',
        ),
      );
    }
    // La cadena de entrada se copia AHORA, al empezar: es la que va a sonar en
    // la toma impresa aunque luego se toque el Mixer mientras se canta.
    takes = armed.map(({ index, route }) => ({
      index, route, left: [], right: [], total: 0, peak: 0, live: new LivePeaks(),
      printed: [], printedLatency: null, chain: activeInputChain(store.project.mixer[route.mixerTrack]),
      printedJournal: new PrintedJournalStream(),
    }));
    primaryPrinted = null;
    primaryRoute = takes[0]!.index;
    take.armedCount = armed.length;
    take.primaryIndex = primaryRoute;
    /*
     * Dónde entra la toma lo decide `record-plan.ts`, la MISMA función que
     * pinta la marca de «próxima toma» en la Playlist: tras lo último de la
     * pista (por defecto), encima del último tramo (modo toma) o en el cursor.
     * Rodando, la posición buena es la extrapolada: la del store viene del
     * último frame de medidores y puede ir hasta 46 ms por detrás.
     */
    const ui = useUiStore.getState();
    const playing = ui.playing;
    const prefs = useRecorderStore.getState();
    const plan = planNextTake({
      project: store.project,
      armed,
      memory: lastTakeTrackByRoute,
      vocalPlan: planVocalSetup,
      prefs,
      caret: ui.positionBeats,
      playing,
      ...(playing ? { currentBeat: currentBeat() } : null),
      loop: take.loop,
      // La misma selección que pinta la marca: si no, en modo toma la marca
      // diría una región y la toma grabaría otra.
      selection: prefs.selection,
      ...(repeat ? { again: repeat.start } : null),
    })!;
    const startBeat = plan.start;
    take.policy = plan.policy;
    take.punch = plan.punch;
    take.trimSilence = prefs.trimSilence;
    /*
     * Grabar con loop y el caret FUERA de la región: el kernel envuelve en
     * cuanto arranca, así que la toma nacería en un beat que nunca se alcanza
     * (y la cuenta atrás esperaba ahí para siempre, con el micro abierto). El
     * plan la lleva al inicio del loop, que es donde va a sonar la toma.
     */
    if (plan.reason === 'loop' && Math.abs(startBeat - ui.positionBeats) > 1e-9) {
      recorderToast(
        tr(
          'La toma empieza en el inicio del loop: el caret estaba fuera de la región.',
          'The take starts at the loop start: the caret was outside the region.',
        ),
      );
    } else if (!playing) {
      const note = describeTakeStart(store.project, plan, ui.positionBeats);
      // Tras el final del beat no hay nada sonando: se dice al arrancar.
      const text = [note, plan.warning].filter(Boolean).join(' ');
      if (text) recorderToast(text, plan.warning ? 'warning' : undefined);
    }
    take.start = startBeat;
    take.captureStart = startBeat;

    const bars = prefs.countInBars;
    if (bars > 0 && !playing) {
      const at = await runCountIn(bars, plan.prerollFrom, startBeat, take, prefs.clickInCountIn);
      if (!ownsRecorder(take)) return;
      if (at === null) {
        if (capturing) discardRecordingJournal();
        releaseInput(take);
        take.unsubscribe();
        session = null;
        starting = false;
        return;
      }
      if (!capturing) {
        // Cuenta del kernel desde el compás 1 (sin sitio para el pre-roll): la
        // captura entra al cerrar la cuenta, en el beat que ella dice.
        take.start = at;
        take.captureStart = at;
        startCapture();
      }
      enterRecording(take);
      return;
    }

    // Sin cuenta: el transporte arranca donde entra la toma, no donde estaba
    // el caret (que tras Stop es el compás 1).
    if (!playing && Math.abs(ui.positionBeats - startBeat) > 1e-9) {
      engine.seek(startBeat);
      useUiStore.setState({ positionBeats: startBeat });
    }
    startCapture();
    enterRecording(take);
    // Con el transporte parado, arranca para grabar encima del beat.
    if (!playing) await play(() => ownsRecorder(take));
  } catch (err) {
    if (ownsRecorder(take)) {
      if (useRecorderStore.getState().phase === 'countin') {
        useUiStore.setState({ metronome: take.metronome });
        engine.setMetronome(take.metronome);
      }
      // Si la captura llegó a abrirse, el diario se tira: no hay toma que
      // guardar y no debe ofrecerse como recuperable al arrancar.
      if (capturing) discardRecordingJournal();
      releaseInput(take);
      take.unsubscribe();
      session = null;
      starting = false;
      useRecorderStore.setState({
        phase: 'idle',
        error: err instanceof Error ? err.message : tr('No se pudo abrir el micro', 'Couldn’t open the mic'),
      });
    }
  } finally {
    if (session === take) starting = false;
  }
}

/**
 * Le dice al kernel que empiece a mandar la entrada en crudo. Con pre-roll
 * esto pasa durante la cuenta (la fase sigue en `countin`): la toma «empieza»
 * de cara al usuario en `enterRecording`.
 */
function startCapture(): void {
  capturing = true;
  cutsTake = session;
  if (session) session.audioStart = engine.audioContext?.currentTime ?? null;
  // El gancho se engancha AQUÍ y no al cargar el módulo: `engine` viene de
  // `./app`, que a su vez importa esto, y tocarlo mientras se evalúa el módulo
  // es tocarlo a medio construir.
  engine.onInputCaptures = handleInputCaptures;
  engine.setInputCapture(true, takes.map((t) => t.index));
  if (session) {
    startRecordingJournal({
      title: session.title,
      projectId: session.projectId,
      arrangementId: session.arrangementId,
      tempo: session.tempo,
      sampleRate: session.rate,
      // El audio en t=0 es el inicio de la CAPTURA (con pre-roll, antes de la
      // toma): la recuperación lo coloca ahí y no corre nada.
      start: session.captureStart,
      latency: session.latency,
      loop: session.loop,
      // La cadena que imprime cada ruta va con el diario: sin ella, una toma
      // recuperada no podría volver a «Usar la voz cruda» con su autotune.
      routes: takes.map((take) => ({
        index: take.index,
        name: take.route.name,
        ...(take.chain.length > 0 ? { chain: take.chain } : null),
      })),
    });
  }
}

/**
 * La toma a la que se apuntan los cortes de sonido. Sigue siendo la última
 * después de pararla: un corte tarda hasta un segundo en confirmarse.
 */
let cutsTake: RecordingSession | null = null;

onAudioCut((cut) => {
  if (!cutsTake || cutsTake.audioStart === null) return;
  const second = cut.at - cutsTake.audioStart;
  if (second < 0 || second > cutsTake.audioSeconds) return;
  cutsTake.cuts.push({ second, times: cut.times });
  cutsTake.announce?.();
});

/**
 * La toma ya cuenta: fase `recording` y, con un final marcado y sin loop, el vigilante
 * del punch-out, que para la captura sola al final de la región.
 */
function enterRecording(take: RecordingSession): void {
  // Un aviso de la toma anterior no describe a esta (se limpia en
  // `startRecording`, antes de la posible nota del loop).
  useRecorderStore.setState({ phase: 'recording', error: null });
  lastLine = { projectId: take.projectId, arrangementId: take.arrangementId, start: take.start };
  if (take.punch && !take.loop) watchPunchOut(take, take.punch.end);
}

/**
 * Para la toma al cruzar el punch-out. Mide `currentBeat()` como el bucle del
 * pre-roll: fino en el último tramo para que el corte caiga en el borde; lo
 * que se pase unos milisegundos lo recorta el guardado al final de la región.
 */
function watchPunchOut(take: RecordingSession, end: number): void {
  const tick = () => {
    if (session !== take || !capturing || take.stopping || !ownsRecorder(take)) return;
    if (useRecorderStore.getState().phase !== 'recording') return;
    const beat = useUiStore.getState().playing ? currentBeat() : -Infinity;
    if (beat >= end - 1e-3) {
      void stopRecording(take);
      return;
    }
    setTimeout(tick, end - beat < 0.25 ? 5 : 20);
  };
  setTimeout(tick, 20);
}

/** Deja de capturar y cierra el micro SI era nuestro. */
function releaseInput(take: RecordingSession): void {
  if (session !== take) return;
  capturing = false;
  takes = [];
  primaryPrinted = null;
  engine.setInputCapture(false);
  if (take.ownsInput && take.inputGeneration === inputMonitorGeneration()) stopInputMonitor();
  take.ownsInput = false;
}

/**
 * En qué pista cae la toma de una entrada: `resolveRecordTarget` de
 * `record-plan.ts`, la misma que pinta la marca de «próxima toma». La ruta que
 * declara su pista manda; la implícita converge con el botón Voz; y nunca se
 * reparte por «la primera libre en este tramo» ni nace una «Grabaciones».
 *
 * `claimed` son las pistas que ya se llevó otra entrada de ESTA grabación: dos
 * micros a la vez no pueden caer uno encima del otro.
 */
function takeTarget(
  project: Project,
  take: TakeBuffer,
  context: RecordingSession,
  claimed: ReadonlySet<Id>,
  memory: ReadonlyMap<string, Id>,
): RecordTarget {
  return resolveRecordTarget(project, take.route, {
    arrangementId: context.arrangementId,
    claimed,
    memory,
    primary: take.index === context.primaryIndex,
    armedCount: context.armedCount,
    vocalPlan: planVocalSetup,
  });
}

/**
 * Carril y solapes de la toma en su pista (`classifyOverlap`): una versión
 * alternativa se apila y calla SOLO las tomas de audio que pisa; una
 * continuación se queda en el carril 0 y se ajusta al hueco. Un patrón no se
 * mutea nunca.
 */
function placeOnTrack(
  project: Project,
  trackId: Id,
  span: Span,
  policy: OverlapPolicy,
  commands: Command[],
): OverlapDecision {
  const existing = Object.values(project.clips).filter((clip) => clip.playlistTrackId === trackId);
  const decision = classifyOverlap(span, existing, policy);
  if (decision.mute.length > 0) {
    commands.push({ type: 'patchClips', patches: decision.mute.map((id) => ({ id, muted: true })) });
  }
  return decision;
}

/** Alto actual de una pista, aunque nazca en este mismo batch. */
function trackHeight(project: Project, trackId: Id, commands: readonly Command[]): number {
  const existing = project.playlistTracks[trackId];
  if (existing) return existing.height;
  const created = commands.find(
    (cmd): cmd is Extract<Command, { type: 'addPlaylistTrack' }> =>
      cmd.type === 'addPlaylistTrack' && cmd.track.id === trackId,
  );
  return created?.track.height ?? 56;
}

interface RecordedTake {
  take: TakeBuffer;
  /** La cruda: la que mide la colocación (pre-roll, latencia, recorte). */
  left: Float32Array;
  right: Float32Array;
  /** La impresa ya alineada con la cruda (misma duración), o null. */
  printed: StereoTake | null;
}

/** Lo que la Playlist necesita para pintar una entrada que está grabando. */
export interface LiveTakeView {
  trackId: Id;
  clips: LiveTakeClip[];
  peaks: LivePeaks;
  sampleRate: number;
  tempo: number;
}

/**
 * Las tomas en curso, colocadas donde van a caer al parar. La Playlist lo
 * llama en cada fotograma mientras suena, así que no guarda nada: decide la
 * pista y el carril EN SECO —una memoria de pistas copiada y comandos que se
 * tiran—, con las mismas funciones que usará el guardado sobre el mismo
 * proyecto. Si la toma fuera a estrenar una pista nueva, esa pista aún no
 * existe y no se pinta. Lo capturado en el pre-roll no se pinta: la toma se
 * ve desde donde entra.
 */
export function liveRecordingView(): LiveTakeView[] {
  const current = session;
  const live = takes.length > 0 ? takes : savingTakes;
  if (!current || current.cancelled || live.length === 0) return [];
  const project = store.project;
  if (project.id !== current.projectId || project.activeArrangementId !== current.arrangementId) return [];
  const claimed = new Set<Id>();
  const memory = new Map(lastTakeTrackByRoute);
  const prerollBeats = Math.max(0, current.start - current.captureStart);
  const out: LiveTakeView[] = [];
  for (const buffer of live) {
    if (buffer.live.frames === 0) continue;
    const totalBeats = framesToBeats(buffer.live.frames, current.rate, current.tempo) - prerollBeats;
    if (!(totalBeats > 0)) continue;
    const target = takeTarget(project, buffer, current, claimed, memory);
    claimed.add(target.trackId);
    memory.set(routeKey(buffer.route), target.trackId);
    if (!project.playlistTracks[target.trackId]) continue;
    const segments = recordedTakeSegments(current.start, totalBeats, current.loop);
    const spanStart = Math.min(...segments.map((segment) => segment.start));
    const spanEnd = Math.max(...segments.map((segment) => segment.start + segment.length));
    const decision = placeOnTrack(project, target.trackId, { start: spanStart, end: spanEnd }, current.policy, []);
    const clips = liveTakeClips(current.start, totalBeats, current.loop, decision.lane).map((clip) => ({
      ...clip,
      offsetBeats: clip.offsetBeats + prerollBeats,
    }));
    const first = clips[0];
    if (first && !decision.stack && clips.length === 1) {
      first.start += decision.headTrim;
      first.offsetBeats += decision.headTrim;
      first.length = Math.max(0, first.length - decision.headTrim);
      if (decision.tailLimit !== null) first.length = Math.max(0, Math.min(first.length, decision.tailLimit - first.start));
    }
    out.push({ trackId: target.trackId, clips, peaks: buffer.live, sampleRate: current.rate, tempo: current.tempo });
  }
  return out;
}

/** Segundos de la toma en marcha, sin la cuenta atrás. Salen de lo grabado, no de un reloj aparte. */
export function recordedSeconds(): number {
  const current = session;
  const live = takes[0]?.live;
  if (!current || !live) return 0;
  const beats = framesToBeats(live.frames, current.rate, current.tempo) - Math.max(0, current.start - current.captureStart);
  return Math.max(0, (beats * 60) / current.tempo);
}

/**
 * Dónde y en qué pista caerá la PRÓXIMA toma si se pulsa Rec ahora, con el
 * modo, la rejilla y el pre-roll actuales. Es la misma decisión que toma
 * `startRecording`: la Playlist pinta con esto la marca de «próxima toma» y el
 * botón de grabar su aviso. Null mientras se graba o sin entradas armadas.
 *
 * `selection` es la selección de tiempo de la Playlist, si la hay (región del
 * modo «Nueva toma encima»).
 */
export function nextTakePlan(selection?: Span | null): NextTake | null {
  const state = useRecorderStore.getState();
  if (state.phase !== 'idle') return null;
  const project = store.project;
  if (!project) return null;
  const ui = useUiStore.getState();
  return planNextTake({
    project,
    armed: armedInputRoutes(currentInputRoutes()),
    memory: lastTakeTrackByRoute,
    vocalPlan: planVocalSetup,
    prefs: state,
    caret: ui.positionBeats,
    playing: ui.playing,
    ...(ui.playing ? { currentBeat: currentBeat() } : null),
    loop: ui.loopRegion,
    // Sin argumento, la que publicó la Playlist: la misma que usará Rec.
    selection: selection === undefined ? state.selection : selection,
  });
}

function stopRecording(take: RecordingSession | null = session, immediate = false): Promise<void> {
  if (!take) return Promise.resolve();
  if (take.stopping) {
    if (immediate) take.finishTail?.();
    return take.stopping;
  }
  if (!capturing || session !== take) return Promise.resolve();
  if (ownsRecorder(take)) useRecorderStore.setState({ phase: 'saving' });
  /*
   * Deja de capturar YA. Antes el kernel seguía mandando audio 120 ms más y
   * esos samples entraban en el WAV: en una toma con loop, la última "pasada"
   * era la cola de silencio y quedaba como la única activa (las musicales,
   * muteadas). Lo que se conserva es la cola EN VUELO (~43 ms/frame), que es
   * audio anterior al stop y sí pertenece a la toma.
   */
  engine.setInputCapture(false);

  let timer: ReturnType<typeof setTimeout> | undefined;
  let separated = false;
  const recorded = new Promise<RecordedTake[]>((resolve) => {
    take.finishTail = () => {
      if (separated) return;
      separated = true;
      clearTimeout(timer);
      const audio = takes.map((buffer) => ({
        take: buffer,
        left: concatChunks(buffer.left, buffer.total),
        right: concatChunks(buffer.right, buffer.total),
        // La impresa, sin el retardo de la cadena y del mismo largo que la cruda.
        printed: assemblePrinted(buffer.left, buffer.right, buffer.printed, buffer.printedLatency ?? 0),
      })).filter((item) => item.left.length > 0);
      take.audioSeconds = Math.max(0, ...audio.map((item) => item.left.length)) / take.rate;
      savingTakes = takes;
      releaseInput(take);
      resolve(audio);
    };
  });
  take.stopping = (async () => {
    try {
      await saveRecordedTakes(take, await recorded);
    } finally {
      savingTakes = [];
      take.unsubscribe();
      if (ownsRecorder(take)) useRecorderStore.setState({ phase: 'idle' });
      if (session === take) session = null;
    }
  })();
  // Al parar normalmente se espera lo que tarda el último frame de medidores
  // en llegar; el kernel ya dejó de capturar (ver arriba), así que aquí solo
  // entran samples anteriores al stop.
  if (immediate) take.finishTail!();
  else timer = setTimeout(take.finishTail!, 120);
  return take.stopping;
}

/** Ninguna pieza por debajo de un semicorchea: se vería como una raya. */
const MIN_PIECE_BEATS = 0.25;

/**
 * Las piezas de clip de una toma (una por vuelta de loop), en beats y
 * segundos de la toma. Aquí se juntan todas las reglas del audio de la toma:
 *
 * - **Pre-roll**: la captura empezó en `captureStart`; el clip entra en
 *   `start` con la cabeza oculta en el `audioOffset`, o antes si hay una
 *   anacrusa cantada en el último beat (`voicedOnsetFrame`), sin pisar el
 *   final de lo anterior en la pista.
 * - **Latencia** del aparato: compensada en cada pieza.
 * - **Cola de silencio**: con `trimSilence`, la última pieza acaba donde acaba
 *   la voz (`voicedEndFrames`) y una vuelta final muda no cuenta. El WAV sigue
 *   entero: se recupera con el asa.
 * - **Punch-out** del modo toma: nada pasa del final de la región.
 */
function takeClipPieces(
  project: Project,
  context: RecordingSession,
  trackId: Id,
  durationSec: number,
  left: Float32Array,
  right: Float32Array,
): TakePiece[] {
  const rate = context.rate;
  const beatSec = 60 / context.tempo;
  const latencia = latencyBeats(context.latency, rate, context.tempo);
  const prerollSec = Math.min(durationSec, Math.max(0, context.start - context.captureStart) * beatSec);
  const postBeats = Math.max(0, durationSec - prerollSec) / beatSec;
  const segments = recordedTakeSegments(context.start, postBeats, context.loop);

  // Hasta dónde hay voz. Nunca menos de un beat tras la entrada: una toma muda
  // o un susurro bajo el umbral se quedan como estaban.
  let usableSec = durationSec;
  if (context.trimSilence && left.length > 0) {
    usableSec = voicedEndFrames(left, right, rate) / rate;
    usableSec = Math.max(usableSec, Math.min(durationSec, prerollSec + beatSec));
  }

  // Lo anterior en la pista, para que la anacrusa no lo pise.
  let prevEnd: number | null = null;
  for (const clip of Object.values(project.clips)) {
    if (clip.playlistTrackId !== trackId || clip.kind !== 'audio') continue;
    const end = clip.start + clip.length;
    if (end <= context.start + 1e-6 && (prevEnd === null || end > prevEnd)) prevEnd = end;
  }

  const pieces: TakePiece[] = [];
  for (const [index, segment] of segments.entries()) {
    const fromSec = prerollSec + segment.offsetBeats * beatSec;
    if (index > 0 && fromSec >= usableSec - 1e-6) break;
    const toSec = Math.min(fromSec + segment.length * beatSec, usableSec);
    if (index === 0) {
      let onsetSec: number | null = null;
      if (prerollSec > 0) {
        const audioZero = context.captureStart - latencia;
        const windowFrom = Math.max(0, (context.start - 1 - audioZero) * beatSec);
        const windowTo = Math.max(0, (context.start - audioZero) * beatSec);
        const onset = voicedOnsetFrame(left, right, rate, windowFrom * rate, windowTo * rate);
        onsetSec = onset === null ? null : onset / rate;
      }
      const first = placePrerollClip({
        captureStart: context.captureStart,
        target: segment.start,
        durationSec: Math.max(toSec, prerollSec),
        delaySamples: context.latency,
        sampleRate: rate,
        tempoBpm: context.tempo,
        onsetSec,
        prevEnd,
      });
      pieces.push({ start: first.start, length: first.lengthBeats, audioOffset: first.audioOffset });
      continue;
    }
    pieces.push({
      start: Math.max(0, segment.start - latencia),
      length: Math.max(MIN_PIECE_BEATS, (toSec - fromSec) / beatSec),
      audioOffset: fromSec,
    });
  }
  // Punch-out del modo toma (sin loop: con loop manda la región).
  const punch = context.punch;
  if (punch && !context.loop && pieces.length === 1) {
    const piece = pieces[0]!;
    piece.length = Math.max(MIN_PIECE_BEATS, Math.min(piece.length, punch.end - piece.start));
  }
  return pieces;
}

/** Continuación: la pieza empieza donde acaba lo anterior y no pasa de lo siguiente. */
function fitToGap(piece: TakePiece, decision: OverlapDecision, beatSec: number): void {
  if (decision.headTrim > 0) {
    const trim = Math.min(decision.headTrim, Math.max(0, piece.length - MIN_PIECE_BEATS));
    piece.start += trim;
    piece.audioOffset += trim * beatSec;
    piece.length -= trim;
  }
  if (decision.tailLimit !== null) {
    piece.length = Math.max(MIN_PIECE_BEATS, Math.min(piece.length, decision.tailLimit - piece.start));
  }
}

/** Pone la canción a sonar desde un beat. */
function listenFrom(beat: number): void {
  if (useUiStore.getState().playing) stopPlayback();
  setPlayMode('song');
  engine.seek(beat);
  useUiStore.setState({ positionBeats: beat });
  void play();
}

/**
 * El aviso de cómo quedó la toma. Si el sonido se cortó mientras se grababa, lo
 * dice y ofrece escucharlo; y ese no se va solo, porque puede costar repetirla.
 */
function announceTake(
  context: RecordingSession,
  pieces: readonly TakePiece[],
  timeSig: TimeSig,
  saved: { text: string; kind: ToastKind; undo: UndoTarget | null },
): void {
  context.announce = () => {
    const cuts = takeCutsNotice(context.cuts, pieces, context.tempo, timeSig);
    const undo = saved.undo ? [undoAction(saved.undo)] : [];
    // Repitiendo la línea, la nueva ya está en marcha y la guardada se ve debajo: el
    // aviso solo taparía los botones de la toma. Lo que salió mal sí se dice.
    if (!cuts && repeating && saved.kind === 'success') return;
    if (!cuts) {
      toast({ text: saved.text, kind: saved.kind, actions: undo, dedupeKey: RECORDER_TOAST });
      return;
    }
    const from = cuts.listenFrom;
    toast({
      text: `${saved.text} ${cuts.text}`,
      kind: 'warning',
      sticky: true,
      dedupeKey: RECORDER_TOAST,
      actions: [...(from === null ? [] : [{ label: tr('Escuchar', 'Listen'), run: () => listenFrom(from) }]), ...undo],
    });
  };
  context.announce();
}

async function saveRecordedTakes(context: RecordingSession, recorded: RecordedTake[]): Promise<void> {
  const sampleRate = context.rate;

  /** Todas las tomas permanecen sujetas hasta el único batch: mientras se
   * guarda/decodifica la segunda, la primera aún no tiene referencias en el
   * proyecto. Así Ctrl+Z no recolecta audio recién grabado. Se insertan juntas
   * para conservar un solo undo y decidir el comping sobre el mismo proyecto;
   * un fallo conserva los WAV completos sin dejar una grabación a medias.
   * withPinnedSamples libera también al cancelar o fallar. */
  /*
   * El id del sample sale del DIARIO de la toma (`journalSampleId`): así, si
   * el diario se queda en disco (una recarga a mitad de guardar), el arranque
   * ve que esa toma ya está en el proyecto y no la ofrece como perdida.
   */
  const journalId = activeRecordingJournalId();
  // El id del diario va a la CRUDA: es lo que el diario guarda, y es lo que el
  // arranque busca en el proyecto para saber que la toma ya entró.
  const takeIds = recorded.map(({ take }) => (journalId ? journalSampleId(journalId, take.index) : newId()));
  // La impresa, si la hay, es otro sample (el que suena en el clip).
  const printedIds = recorded.map(({ printed }) => (printed ? newId() : null));
  /** Un WAV escrito: la versión que suena o la cruda que la acompaña. */
  interface WrittenFile { file: string; bytes: number; sample: SampleRef }
  const written: (WrittenFile & {
    take: TakeBuffer; left: Float32Array; right: Float32Array;
    /** Con toma impresa: la cruda guardada aparte (`sample` es la impresa). */
    raw: WrittenFile | null;
  })[] = [];
  /** Todos los archivos que llegaron a disco, para el aviso de recuperación. */
  const savedFiles: string[] = [];
  const failed: string[] = [];
  const unsaved: string[] = [];
  let operationError: string | null = null;
  let uploaded = false;
  let inserted = false;
  const report = (reason: string) => {
    useRecorderStore.setState({ recoveryNotice: [
      tr(`Grabación de «${context.title}»: ${reason}.`, `Recording of “${context.title}”: ${reason}.`),
      ...(savedFiles.length ? [
        tr(
          `WAV conservados: ${savedFiles.map((file) => `«${file}»`).join(', ')}.`,
          `WAVs kept: ${savedFiles.map((file) => `“${file}”`).join(', ')}.`,
        ),
        tr(
          'La ruta de datos está en Ayuda → Acerca de. En esa ruta, abre recordings; puedes arrastrar los WAV al proyecto.',
          'The data path is in Help → About. In that path, open recordings; you can drag the WAVs into the project.',
        ),
      ] : []),
      ...(unsaved.length
        ? [tr(`No se confirmó ningún WAV recuperable para: ${unsaved.join(', ')}.`, `No recoverable WAV was confirmed for: ${unsaved.join(', ')}.`)]
        : []),
      ...failed,
    ].join(' ') });
  };
  try {
    await withPinnedSamples([...takeIds, ...printedIds.filter((id): id is string => id !== null)], async () => {
      try {
        const api = window.orbit;
        if (!api) throw new Error(tr('Sin puente de escritorio', 'No desktop bridge'));
        if (recorded.length === 0) throw new Error(tr('La toma salió vacía', 'The take came out empty'));

        // El clip nace corrido hacia atrás lo que tarda el bucle salida→entrada
        // de ESTE aparato (calibrado en `latency-calibration.ts`): sin esto, cada
        // toma cae unos milisegundos tarde respecto de lo que el usuario oyó
        // cantar, y hoy eso se corregía a ojo arrastrando el clip en la playlist.
        // Sin calibrar (0 muestras) esto no mueve nada — mismo comportamiento de
        // siempre. La cuenta en sí vive en `input-latency.ts` (pura, testeada).
        //
        // El desplazamiento es el MISMO para todas las tomas de la vuelta: entraron
        // por el mismo aparato y por el mismo bloque de audio. Lo que cambia por
        // toma es cuánto cae fuera del compás 1 (su `audioOffset`).

        const stamp = new Date();
        const two = (n: number) => String(n).padStart(2, '0');
        const clock = `${two(stamp.getHours())}.${two(stamp.getMinutes())}.${two(stamp.getSeconds())}`;

        for (const [i, { take, left, right, printed }] of recorded.entries()) {
          const human = `Toma ${clock}${take.route.routeId ? ` ${take.route.name}` : ''}`;
          let file: string | null = null;
          try {
            /*
             * Con toma impresa se escriben DOS WAV: la impresa (la que suena en
             * el clip) y la cruda (para «Usar la voz cruda»). Sin ella, uno solo
             * como siempre. Las dos miden lo mismo: `assemblePrinted` ya alineó
             * la impresa contra la cruda.
             */
            const versions = printed
              ? [
                  { id: printedIds[i]!, audio: printed, suffix: '' },
                  { id: takeIds[i]!, audio: { left, right }, suffix: ' cruda' },
                ]
              : [{ id: takeIds[i]!, audio: { left, right }, suffix: '' }];
            const files: WrittenFile[] = [];
            for (const version of versions) {
              // En crudo y directo a WAV de 24 bits: ningún códec de por medio.
              const wav = encodeWav(version.audio.left, version.audio.right, sampleRate, 24);
              const duration = version.audio.left.length / sampleRate;
              const wavBuf = wav.buffer.slice(
                wav.byteOffset,
                wav.byteOffset + wav.byteLength,
              ) as ArrayBuffer;

              // Nombre por CONTENIDO (mismo criterio que `editFileName` del editor).
              // El reloj solo era único dentro de la MISMA vuelta: dos grabaciones a
              // la misma hora —o la otra ventana escribiendo— compartían nombre y
              // `recording:save` pisa, así que la toma nueva se llevaba por delante
              // la de antes con su audio ya irrepetible. La entrada sigue en el
              // nombre para leerse, pero la unicidad la pone el sha1.
              const sampleId = version.id;
              const hash = (await sha1Hex(wavBuf)) ?? sampleId;
              // Aun tras abandonar A se conservan TODAS las entradas irrepetibles.
              // Una escritura fallida tampoco impide intentar guardar las restantes.
              const saved = await api.recording.save(`${human}${version.suffix} ${hash}.wav`, wav);
              file ??= saved;
              savedFiles.push(saved);
              const sample: SampleRef = {
                id: sampleId,
                // El NOMBRE es el humano, no el del archivo: el auto-mapa de notas
                // lee los nombres y un hash hexadecimal es puro falso positivo.
                name: `${human}${version.suffix}`,
                path: `recording:${saved}`,
                hash,
                duration,
              };
              files.push({ file: saved, sample, bytes: wav.byteLength });
              // Las dos van al motor: la cruda no suena, pero volver a ella es
              // un clic y no puede encontrarse un clip mudo.
              if (sessionCurrent(context) && failed.length === 0) {
                uploaded = true;
                await engine.loadSample(sampleId, wavBuf, () => sessionCurrent(context) && !!store.project.arrangements[context.arrangementId]);
              }
            }
            const main = files[0]!;
            written.push({ ...main, take, left, right, raw: files[1] ?? null });
          } catch (err) {
            if (!file) unsaved.push(human);
            operationError = err instanceof Error ? err.message : tr('No se pudo guardar o cargar la toma', 'Couldn’t save or load the take');
            failed.push(`${human}: ${operationError}`);
          }
        }

        // Los WAV ya son la copia buena: el diario se cierra AQUÍ, antes de
        // insertar y avisar. Cerrarlo al final dejaba un hueco en el que una
        // recarga ofrecía «se cerró la app durante una toma» con la toma ya
        // puesta (y el `finally` de abajo lo vuelve a intentar, idempotente).
        if (journalId && written.length === recorded.length) await finishRecordingJournal(journalId);

        if (!sessionCurrent(context)) {
          report(tr('no se insertó porque cambiaste de proyecto', 'not inserted because you switched projects'));
          return;
        }
        const project = store.project;
        if (!project.arrangements[context.arrangementId]) {
          report(tr('no se insertó porque el arreglo de origen ya no existe', 'not inserted because the source arrangement no longer exists'));
          return;
        }
        if (failed.length) {
          report(tr('no se insertó la grabación completa', 'the full recording wasn’t inserted'));
          if (ownsRecorder(context)) useRecorderStore.setState({ error: operationError });
          return;
        }

        const commands: Command[] = [];
        const claimed = new Set<Id>();
        const names: string[] = [];
        /** Dónde quedó la toma principal, para el aviso con Deshacer. */
        let landed: { trackName: string; start: number; stacked: boolean; muted: number; pieces: TakePiece[] } | null = null;
        for (const { sample, take, left, right, raw } of written) {
          const target = takeTarget(project, take, context, claimed, lastTakeTrackByRoute);
          // «Voz · toma 3»: numerada por las tomas de SU pista. La hora se
          // queda en el nombre del archivo (y en el tooltip de la toma).
          sample.name = takeName(target.trackName, nextTakeNumber(project, target.trackId));
          commands.push({ type: 'registerSample', sample });
          if (raw) {
            raw.sample.name = rawTakeName(sample.name);
            commands.push({ type: 'registerSample', sample: raw.sample });
          }
          names.push(sample.name);
          commands.push(...target.commands);
          claimed.add(target.trackId);
          lastTakeTrackByRoute.set(routeKey(take.route), target.trackId);
          const pieces = takeClipPieces(project, context, target.trackId, sample.duration, left, right);
          const span = {
            start: Math.min(...pieces.map((piece) => piece.start)),
            end: Math.max(...pieces.map((piece) => piece.start + piece.length)),
          };
          const decision = placeOnTrack(project, target.trackId, span, context.policy, commands);
          take.lane = decision.lane;
          if (!landed) {
            landed = { trackName: target.trackName, start: span.start, stacked: decision.stack, muted: decision.mute.length, pieces };
          }
          if (!decision.stack && pieces.length === 1) fitToGap(pieces[0]!, decision, 60 / context.tempo);
          const lastLane = decision.lane + pieces.length - 1;
          /*
           * Cada carril nuevo hace crecer la pista para que todos se lean. Sin
           * esto, cuatro tomas de voz en una pista de 56 px se reparten 14 px
           * cada una. Va en el mismo `batch`: deshacer devuelve también la altura.
           */
          const baseH = trackHeight(project, target.trackId, commands);
          const taller = heightForTakeLanes(baseH, lastLane + 1);
          if (taller > baseH) {
            commands.push({ type: 'patchPlaylistTrack', trackId: target.trackId, patch: { height: taller } });
          }
          const many = pieces.length > 1;
          const clips: Clip[] = pieces.map((piece, index) => {
            const lane = many ? decision.lane + index : decision.lane;
            return {
              id: newId(),
              kind: 'audio',
              playlistTrackId: target.trackId,
              start: piece.start,
              length: piece.length,
              // Con loop, cada vuelta es una toma: suena la última.
              muted: many ? index < pieces.length - 1 : false,
              sampleId: sample.id,
              audioOffset: piece.audioOffset,
              audioGain: 1,
              ...(lane > 0 ? { lane } : null),
            };
          });
          commands.push({ type: 'addClips', clips });
          // Toma impresa: suena la impresa y la cruda queda apuntada en el pool,
          // con la cadena que sonó, en el MISMO batch (un paso de undo).
          if (raw) {
            const chain = take.chain.length > 0 ? take.chain : activeInputChain(project.mixer[take.route.mixerTrack]);
            commands.push(...printedTakeCommands(clips.map((clip) => clip.id), raw.sample.id, sample.id, chain));
          }
        }

        // Todas las tomas de la vuelta en UN paso de undo: se grabaron juntas y
        // deshacerlas de una en una dejaría media grabación puesta.
        const label =
          names.length === 1
            ? tr(`Grabar "${names[0]}"`, `Record “${names[0]}”`)
            : tr(`Grabar ${names.length} entradas`, `Record ${names.length} inputs`);
        store.dispatch({ type: 'batch', label, commands }, { label });
        inserted = true;
        // El pico se midió sobre el audio CRUDO, así que este aviso habla de la
        // toma y no del master: el LED de clipping del transporte es otra cosa.
        // Una toma en silencio digital se guarda (es del usuario), pero no se
        // anuncia como «Toma guardada»: se dice que no llegó señal (C-07).
        const peaks = written.map(({ sample, take }) => ({ name: sample.name, peak: take.peak }));
        const warning = silentTakeWarning(peaks) ?? takeClipWarning(peaks);
        if (warning) {
          // El aviso de saturación ocupa el hueco del de «toma guardada»: si
          // además calló la anterior, lo dice aquí (callar nunca es mudo).
          const muted = landed && landed.stacked && landed.muted > 0
            ? tr(` La toma anterior en «${landed.trackName}» quedó callada.`, ` The previous take on “${landed.trackName}” was muted.`)
            : '';
          announceTake(context, landed?.pieces ?? [], project.timeSig, { text: warning + muted, kind: 'warning', undo: null });
        } else if (landed) {
          // Una toma que calla a otra lo dice, con Deshacer a mano: el comping
          // ya no es accidental, pero callar lo grabado nunca puede ser mudo.
          const where = barLabel(landed.start, project.timeSig);
          const text = landed.stacked && landed.muted > 0
            ? tr(
              `Nueva toma encima en «${landed.trackName}», ${where}: suena la nueva y la anterior queda callada.`,
              `New take on top on “${landed.trackName}”, ${where}: the new one plays and the previous one is muted.`,
            )
            : tr(`Toma guardada en «${landed.trackName}», ${where}.`, `Take saved on “${landed.trackName}”, ${where}.`);
          announceTake(context, landed.pieces, project.timeSig, { text, kind: 'success', undo: lastLocalUndo(store) });
        }
        // El ledger solo reclama tomas que sí pertenecieron a esta sesión. Los
        // WAV conservados para recuperación quedan fuera del GC del proyecto B.
        for (const { sample, bytes, raw } of written) {
          noteRecordingWritten({ sampleId: sample.id, path: sample.path, bytes });
          if (raw) noteRecordingWritten({ sampleId: raw.sample.id, path: raw.sample.path, bytes: raw.bytes });
        }
        if (ownsRecorder(context)) useRecorderStore.setState({ error: null });
      } catch (err) {
        const error = err instanceof Error ? err.message : tr('No se pudo guardar la toma', 'Couldn’t save the take');
        report(error);
        if (ownsRecorder(context)) useRecorderStore.setState({ error });
      }
    });
  } finally {
    if (uploaded && !inserted) collectWorkletSamples(engine, store.project);
    // La copia buena ya está en disco: el diario sobra. Si algo falló, se deja
    // para que el arranque siguiente lo ofrezca (el audio es irrepetible).
    if (recorded.length > 0 && written.length === recorded.length) {
      await finishRecordingJournal(journalId ?? undefined);
    }
  }
}

/**
 * Para la grabación por una causa AJENA a quien graba: el micro desapareció a
 * mitad de la toma (hot-unplug, o el dispositivo activo dejó de estar
 * disponible tras un cambio de dispositivo del sistema — ver
 * `input-monitor.ts:handleStreamLost`, quien es el único que llama a esto).
 * Eso no se puede bloquear —el cable ya se fue—, así que se guarda lo que se
 * alcanzó a capturar, igual que cualquier `stopRecording` normal, y se
 * sobreescribe el motivo con uno que dice CLARO que la toma se cortó ahí, para
 * que quien cantó sepa que tiene que repetirla en vez de descubrirlo al
 * escuchar un clip corto sin ninguna pista de por qué.
 *
 * La CUENTA ATRÁS también es una toma en curso (el micro ya está abierto y la
 * captura entra al cerrar la cuenta): ahí no hay nada que guardar, así que se
 * cancela y se avisa — dejarla seguir arrancaba una toma sin stream.
 */
export async function abortRecordingForLostDevice(reason: string): Promise<void> {
  if (useRecorderStore.getState().phase === 'countin') {
    cancelCountIn = true;
    useRecorderStore.setState({ phase: 'idle', error: reason });
    return;
  }
  if (!capturing) return;
  const take = session;
  await stopRecording();
  if (take && sessionCurrent(take) && session === null) useRecorderStore.setState({ error: reason });
}

/*
 * Las preferencias guardadas (modo, rejilla, cuenta, clic, recorte) se leen
 * UNA vez al cargar el módulo, que es cuando el renderer arranca: si nadie
 * llamara a `loadRecorderPrefs`, el modo y la cuenta elegidos se perderían en
 * cada sesión aunque se escriban bien. No pisa nada que el usuario —o un
 * test— haya tocado antes de que termine la lectura (`prefsTouched` y
 * `parseRecordPrefs`, que solo devuelve claves válidas).
 */
if (typeof window !== 'undefined' && typeof window.orbit?.settings?.get === 'function') {
  void loadRecorderPrefs();
}

// Gancho de QA solo-dev: inyectar una fuente sintética en vez del micro real.
const env = (import.meta as { env?: { DEV?: boolean } }).env;
if (env?.DEV === true && typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>)['__orbitSetRecStream'] = setRecorderStreamFactory;
}
