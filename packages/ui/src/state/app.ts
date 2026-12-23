/**
 * Núcleo de estado de la app: UN ProjectStore + UN AudioEngine, cableados.
 * Cualquier cambio del proyecto recompila y sincroniza el kernel, agrupando
 * ráfagas de comandos en una sola compilación.
 */

import { ProjectStore, patternInUse, type Command } from '@orbit/core';
import { AudioEngine } from '@orbit/engine';
import { setKernelNotes } from './active-notes';
import { watchAudioCuts } from './audio-health';
import { setInputPeak } from './input-monitor';
import { pushInputChunk, stopRecordingForTransport, useRecorderStore } from './recorder';
import { installRecordingSweepHook, pinnedSamples, uiAudioCacheStats } from './sample-gc';
import { peaksCacheStats, peaksListenerCount } from './sample-peaks';
import { pushCaptureChunk } from './track-capture';
import { ingestTuneFrame } from '../editors/autotune/tune-feed';
import { decideSync } from './engine-fast-path';
import { masterSides, pushMasterSides } from '../editors/mixer/master-meter';
import { audible } from '../widgets/meter-ballistics';
import { publishMeterFrame } from './meter-feed';


import { pushMasterStreamChunk } from '../collab/master-stream';
import { renderSampleCacheStats } from '../export/render-inputs';
import { useUiStore } from './ui';
import { clearClipboard } from './clipboard';
import { soundingMode, type PlayModeName } from './play-mode';

export const store = new ProjectStore();
store.subscribeBeforeReplace(clearClipboard);
export const engine = new AudioEngine();
store.subscribeBeforeReplace(() => engine.invalidateSampleLoads());

/**
 * Ventana de agrupación de la resincronización. Antes era un `queueMicrotask`,
 * que solo junta lo que cae en el MISMO tick: los comandos locales de un
 * arrastre sí, pero cada mensaje del socket de colaboración llega en su propio
 * macrotask, así que una ráfaga remota costaba una compilación COMPLETA del
 * proyecto por comando. 40 ms sigue por debajo del umbral de "instantáneo" y se
 * come la ráfaga entera.
 */
const SYNC_DEBOUNCE_MS = 40;

/**
 * Tope desde el primer cambio pendiente. Sin él, un flujo continuo (arrastrar
 * una perilla a 60 fps, un peer moviendo un fader) reiniciaría el debounce sin
 * parar y no oirías el barrido hasta soltar.
 */
const SYNC_MAX_WAIT_MS = 120;

let syncTimer: ReturnType<typeof setTimeout> | null = null;
let syncDeadline = 0;
/** Hay cambios sin llevar al kernel (porque el motor está congelado). */
let syncPending = false;
/** El kernel ya recibió al menos un snapshot (si no, congelar sería silencio). */
let syncedOnce = false;
let syncFrozen = false;

function pushSnapshot(): void {
  if (syncTimer !== null) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  syncDeadline = 0;
  syncPending = false;
  syncedOnce = true;
  engine.syncProject(store.project);
}

function queueSync(): void {
  // Congelado: el modelo sigue cambiando (la UI converge con la sala) pero el
  // kernel se queda con el último snapshot. Al descongelar se manda de golpe.
  if (syncFrozen && syncedOnce) {
    syncPending = true;
    return;
  }
  const now = performance.now();
  if (syncTimer === null) syncDeadline = now + SYNC_MAX_WAIT_MS;
  else clearTimeout(syncTimer);
  const wait = Math.max(0, Math.min(SYNC_DEBOUNCE_MS, syncDeadline - now));
  syncTimer = setTimeout(pushSnapshot, wait);
}

/**
 * Lleva al motor lo que haya cambiado sin esperar a la ventana: lo pide quien va
 * a hacer sonar justo eso. Congelado a propósito (ver setEngineSyncFrozen) no
 * hace nada: no puede ser la puerta trasera por la que se cuele lo que pediste
 * no oír.
 */
export function syncNow(): void {
  if (!syncFrozen || !syncedOnce) pushSnapshot();
}

/**
 * Camino LIGERO para las perillas de efecto (inserts y entrada): mover una
 * perilla no recompila el proyecto entero, manda el mensaje directo al kernel.
 * La decisión —con su lista de «en cualquier duda, snapshot»— vive en
 * `engine-fast-path.ts`; aquí solo se cablea.
 *
 * El store avisa primero a `subscribe` (sin comando) y justo después, en el
 * mismo `emit`, a `subscribeCommands` (con él) y con la misma `version`. Por
 * eso se decide en un microtask: para entonces ya se sabe qué comando fue, y si
 * en el mismo tick pasó algo más, la versión no cuadra y va por snapshot.
 */
let lastCommand: { cmd: Command; version: number } | null = null;
store.subscribeCommands((cmd) => {
  lastCommand = { cmd, version: store.version };
});

function settleChange(version: number): void {
  const decision = decideSync({
    version,
    currentVersion: store.version,
    lastCommand,
    project: store.project,
    syncedOnce,
    snapshotPending: syncTimer !== null,
    frozen: syncFrozen,
  });
  if (decision.kind === 'fast') {
    for (const msg of decision.messages) engine.send(msg);
    return;
  }
  queueSync();
}

store.subscribe(() => {
  const version = store.version;
  queueMicrotask(() => settleChange(version));
});

/**
 * Congela lo que SUENA sin tocar lo que se edita.
 *
 * Es lo que hay detrás de "Silenciar lo que toca el otro" del panel de
 * colaboración. Ojo con el concepto: el otro no reproduce nada en tu máquina —
 * lo que oyes es TU motor tocando el proyecto compartido. Así que congelar el
 * snapshot del kernel es exactamente "dejar de oír lo que él va metiendo":
 * sus comandos se siguen aplicando al modelo y la UI converge igual, pero el
 * audio se queda como estaba. Al descongelar, si algo cambió, se resincroniza
 * al instante.
 */
export function setEngineSyncFrozen(frozen: boolean): void {
  if (syncFrozen === frozen) return;
  syncFrozen = frozen;
  if (frozen) {
    // Lo ya encolado se descarta como envío: queda pendiente para el deshielo.
    if (syncTimer !== null) {
      clearTimeout(syncTimer);
      syncTimer = null;
      syncDeadline = 0;
      syncPending = true;
    }
    return;
  }
  if (syncPending) pushSnapshot();
}

/** ¿Está congelado el motor (no recibe cambios nuevos)? */
export function isEngineSyncFrozen(): boolean {
  return syncFrozen;
}

/** Congelado Y con cambios esperando: la UI lo dice ("hay cambios sin oír"). */
export function hasFrozenChanges(): boolean {
  return syncFrozen && syncPending;
}

/** Último frame del kernel (para interpolar la posición entre frames). */
let meterStamp = { beats: 0, at: 0, playing: false };

/**
 * Posición del playhead AHORA, no la del último frame: los medidores llegan
 * cada ~46 ms y eso, grabando movimientos de perilla, se nota como escalones.
 * Entre frames se extrapola con el tempo del proyecto.
 */
export function currentBeat(): number {
  return beatAt(performance.now());
}

/**
 * La posición que tenía (o tendrá) el playhead en un instante concreto de
 * `performance.now()`. Lo usa la grabación MIDI: un evento de teclado trae su
 * propio `timeStamp` en esa misma base, y colocar la nota en "el beat de
 * ahora" en vez de en "el beat de cuando la tocaste" reparte hasta 46 ms de
 * error según cuándo cayera respecto del último frame de medidores.
 */
export function beatAt(atMs: number): number {
  if (!meterStamp.playing) return meterStamp.beats;
  const dt = (atMs - meterStamp.at) / 1000;
  return meterStamp.beats + (dt * store.project.tempo) / 60;
}

// Medidores del kernel → estado UI (~20 fps)
engine.onMeters = (frame) => {
  const peak = audible(frame.peaks[0]);
  meterStamp = { beats: frame.positionBeats, at: performance.now(), playing: frame.playing };
  useUiStore.setState({
    playing: frame.playing,
    positionBeats: frame.positionBeats,
    masterPeakL: peak,
    masterRms: audible((frame.masterRms[0] + frame.masterRms[1]) / 2),
    // El clip queda enclavado: solo lo limpia el usuario clicando el LED.
    ...(peak >= 1 ? { clipped: true } : null),
    cpu: frame.cpu,
    trackPeaks: frame.peaks,
    trackRms: frame.rms,
    scopeFrame: frame.scope ?? null,
  });
  watchAudioCuts(engine.audioContext, peak, useRecorderStore.getState().phase === 'recording');
  // Medidor estéreo del master (L/R): su propio store, solo lo lee el Mixer.
  pushMasterSides(masterSides(frame));
  // Teclas que suenan de verdad (secuenciador incluido) para los teclados.
  setKernelNotes(frame.notes);
  setInputPeak(frame.inputPeak);
  // La toma de micro, en crudo, tal cual la vio el kernel.
  if (frame.inputCaptureL && frame.inputCaptureR) {
    pushInputChunk(frame.inputCaptureL, frame.inputCaptureR);
  }
  // Medidor de afinación del panel del Autotune (`MeterFrame.tune`): aquí y
  // solo aquí, para que los puntos no entren dos veces.
  ingestTuneFrame(frame);


  if (frame.captureL && frame.captureR) {
    pushCaptureChunk(frame.captureL, frame.captureR);
    // Y, si se está emitiendo el master a la sala, ese mismo trozo viaja.
    pushMasterStreamChunk(frame.captureL, frame.captureR);
  }
  // Lo último, con el estado ya puesto: los espectros y el LUFS en vivo.
  publishMeterFrame(frame);
};

/**
 * Patrón que debe sonar en modo PAT: el que está en uso. Mandarle al kernel el
 * id de uno borrado deja el modo PAT completamente mudo sin decir por qué. Con
 * cero patrones devuelve cadena vacía: no hay nada que tocar y el kernel lo
 * resuelve como silencio, que es la verdad, en vez de reventar con un `!`.
 */
function patternToPlay(): string {
  return patternInUse(store.project, useUiStore.getState().activePatternId) ?? '';
}

// La UI arranca en modo PAT (state/ui.ts) — el motor tiene que arrancar igual.
// Con 'song' de fábrica los dos quedaban desincronizados hasta el primer
// setPlayMode: pulsabas play con PAT encendido y sonaba la canción entera.
engine.playMode = { mode: 'pattern', patternId: patternToPlay() };

/**
 * Caret guardado de cada modo. PAT y SONG llevan playheads INDEPENDIENTES,
 * como en FL: el beat 200 de la canción no significa nada dentro de un patrón
 * de cuatro compases. Compartirlo tenía una consecuencia bastante peor que la
 * confusión — arrancar el patrón en el beat 200 dejaba el motor tocando fuera
 * de su región de loop, o sea MUDO hasta reiniciar la app. El kernel ya se
 * defiende de eso por su cuenta, pero el sitio donde nacía el disparate es
 * este.
 */
const modePos: Record<PlayModeName, number> = { pattern: 0, song: 0 };

/** Ajusta el modo de reproducción (PAT/SONG) y resincroniza el kernel. */
export function setPlayMode(mode: PlayModeName): void {
  const ui = useUiStore.getState();
  if (ui.playMode !== mode) {
    modePos[ui.playMode] = ui.positionBeats;
    const beat = modePos[mode];
    engine.seek(beat);
    useUiStore.setState({ positionBeats: beat });
  }
  engine.playMode =
    mode === 'pattern' ? { mode: 'pattern', patternId: patternToPlay() } : { mode: 'song' };
  useUiStore.setState({ playMode: mode });
  queueSync();
}

/** Cambia el patrón activo (afecta al modo PAT y a los editores). */
export function setActivePattern(patternId: string): void {
  useUiStore.setState({ activePatternId: patternId });
  if (useUiStore.getState().playMode === 'pattern') {
    // Por patternToPlay() y no directo: si ese patrón ya no existe, cae al
    // primero que sí, en vez de dejar el modo PAT mudo.
    engine.playMode = { mode: 'pattern', patternId: patternToPlay() };
    queueSync();
  }
}

let transportRevision = 0;
store.subscribeBeforeReplace(() => { transportRevision++; });

/**
 * Otro proyecto (nuevo, abierto, recuperado): lo que el escritorio recuerda
 * del anterior no le vale (H13 de la auditoría 2026-12-17). La región marcada
 * (compases 33–41 del tema de antes) seguía ofreciéndose en Exportar →
 * «Selección» y en el plan de grabación, y el cursor arrancaba donde iba la
 * canción anterior, quizá más allá del final de esta. El clip del Editor de
 * audio también era de aquel proyecto.
 */
export function resetTransportViewForNewProject(): void {
  modePos.pattern = 0;
  modePos.song = 0;
  const playing = useUiStore.getState().playing;
  useUiStore.setState({ loopRegion: null, positionBeats: 0, audioClipId: null });
  // Sonando, el cursor lo mueve quien para el transporte; parado, el kernel
  // tiene que volver a 0 o el próximo medidor devolvería el caret de antes.
  if (!playing) engine.seek(0);
}
store.subscribeBeforeReplace(resetTransportViewForNewProject);

/**
 * Y al entrar, el Play tiene que sonar. El modo venía del proyecto de antes: una
 * plantilla abierta en modo Canción, con la Playlist vacía, se quedaba muda, y
 * en modo Patrón el motor seguía apuntando a un patrón que ya no está. Volver a
 * sincronizar la sala o restaurar una versión es el mismo proyecto: el modo se
 * respeta.
 */
let entered = { id: store.project.id, epoch: store.historyEpoch };
store.subscribe(() => {
  if (store.historyEpoch === entered.epoch) return;
  const { id } = store.project;
  const mode = id === entered.id ? useUiStore.getState().playMode : soundingMode(store.project);
  entered = { id, epoch: store.historyEpoch };
  setPlayMode(mode);
});

/** Identidad de la última intención de transporte, incluso antes del primer medidor. */
export function playbackRequestVersion(): number { return transportRevision; }

/** Play desde el caret actual (0 tras stop; donde estaba tras pause/seek). */
export async function play(isCurrent: () => boolean = () => true): Promise<void> {
  const request = ++transportRevision;
  await engine.init();
  if (!isCurrent() || request !== transportRevision) return;
  syncNow();
  engine.play(useUiStore.getState().positionBeats);
}

export function stopPlayback(): void {
  // La toma se cierra ANTES de parar el motor: si el kernel deja de mandar
  // frames primero, la cola que queda en vuelo ya no se recoge y la toma
  // termina unos milisegundos antes de lo que el usuario oyó.
  stopRecordingForTransport();
  transportRevision++;
  engine.stop();
  // También se lleva el cursor del KERNEL a 0: si no, el siguiente frame de
  // medidores (que trae posBeats del kernel, aún en su sitio) devolvía el caret
  // a donde estaba ~46 ms después, y el play reanudaba ahí — stop se comportaba
  // como pausa.
  engine.seek(0);
  // Stop devuelve al principio el caret del modo en el que estás; el del otro
  // modo se queda donde lo dejaste, que es justo la gracia de tenerlos aparte.
  modePos[useUiStore.getState().playMode] = 0;
  useUiStore.setState({ playing: false, positionBeats: 0 });
}

/** Pausa: para el motor pero conserva el caret (play reanuda desde ahí). */
export function pausePlayback(): void {
  stopRecordingForTransport();
  transportRevision++;
  engine.stop();
  useUiStore.setState({ playing: false });
}

export async function togglePlay(): Promise<void> {
  // Espacio durante una toma es «parar», no «arrancar el transporte»: en la
  // cuenta atrás desde el compás 1 el transporte está parado y antes Space
  // llamaba a play() en vez de cancelar la espera.
  const phase = useRecorderStore.getState().phase;
  if (phase === 'recording' || phase === 'countin') {
    stopRecordingForTransport();
    if (useUiStore.getState().playing) stopPlayback();
    return;
  }
  if (useUiStore.getState().playing) stopPlayback();
  else await play();
}

/** Primer gesto del usuario → despierta el AudioContext (política de autoplay). */
export function ensureAudioReady(): Promise<void> {
  return engine.init().then(() => {
    if (!syncFrozen || !syncedOnce) pushSnapshot();
  });
}

// El barrido de disco del almacén de grabaciones, enganchado al único punto
// por el que pasan las puertas que sustituyen el proyecto (ver
// `sample-gc.ts`, que tiene el porqué del momento). El store se inyecta: ese
// módulo no depende de este.
installRecordingSweepHook(store);

// Ganchos de QA solo-dev: inspeccionar estado vivo desde CDP.
const env = (import.meta as { env?: { DEV?: boolean } }).env;
if (env?.DEV === true && typeof window !== 'undefined') {
  const w = window as unknown as Record<string, unknown>;
  w['__orbitStore'] = store;
  w['__orbitUi'] = useUiStore;
  w['__orbitEngine'] = engine;
  // Los contadores de la clase «alta sin baja» (ver la sección homónima de
  // `state/sample-gc.ts`): antes solo se alcanzaban importando el módulo desde
  // un test, así que la fuga que miden se podía deducir pero no VER desde la
  // consola del renderer. `all()` es el desglose de las tres cachés de audio
  // de la UI (render/picos/editor) de una vez; `render()` y `peaks()` quedan
  // aparte porque son la llamada textual que cada docblock promete. En
  // régimen: `pinnedSamples()` vacío y `peaksListeners()` en 0 o 1 (la
  // playlist); cualquiera que suba y no baje es una baja que falta.
  w['__orbitAudioCacheStats'] = {
    all: uiAudioCacheStats,
    render: renderSampleCacheStats,
    peaks: peaksCacheStats,
    pinnedSamples,
    peaksListeners: peaksListenerCount,
  };
}
