/**
 * Monitor de entrada: oír el micro (o el instrumento) EN VIVO con la cadena
 * de su pista de mixer puesta, mientras se graba o antes de grabar.
 *
 * Hasta ahora la toma se oía después: grababas a ciegas, y el reverb y el
 * compresor que iba a llevar la voz no aparecían hasta el playback. El
 * kernel ya sabe meter su entrada antes de los inserts de una pista
 * (`setLiveInput`); esto es quién le abre el micro y le dice a qué pista.
 *
 * Hay dos estados y no uno:
 *
 * - **Escuchar** mide el nivel sin sacarlo por los altavoces. Es como se
 *   ajusta la ganancia de entrada sin montar un acople.
 * - **Monitorizar** además lo saca. Con altavoces eso ES un acople: el aviso
 *   de los cascos no es un adorno.
 */

import {
  MAX_INPUT_CHANNELS,
  MAX_INPUT_ROUTES,
  armedInputRoutes,
  createInputRoute,
  inputRouteLabel,
  inputRoutesSignature,
  projectInputRoutes,
  resolveInputRoutes,
  type Command,
  type Id,
  type InputRoute,
  type ResolvedInputRoute,
  tr,
} from '@orbit/core';
import { outputDeviceSupported } from '@orbit/engine';
import { create } from 'zustand';
import { engine, ensureAudioReady, store } from './app';
import { useLatencyCalibrationStore } from './latency-calibration';
import { abortRecordingForLostDevice, useRecorderStore } from './recorder';
import type { AutoTuneDecision, AutoTuneSkip } from '../monitor/auto-tune-model';
import { anyRouteHeard, listenPlan, micErrorText, primaryRoute } from '../monitor/monitor-model';
import { toast } from './toasts';

export interface InputDevice {
  id: string;
  label: string;
  /**
   * Entradas que declara el aparato. El navegador solo lo cuenta DESPUÉS de
   * dar permiso al micro, así que antes de abrirlo la primera vez esto no
   * está (ver `openStream`).
   */
  channels?: number;
}

interface InputMonitorState {
  /** Micro abierto y midiendo. */
  listening: boolean;
  /** Además saliendo por la pista (con su cadena puesta). */
  monitor: boolean;
  /** Se pidió escucharse y el micro aún se está abriendo (permiso, aparato). */
  opening: boolean;
  /** Pista de mixer por la que entra. */
  trackIndex: number;
  /** Ganancia de entrada (lineal). */
  gain: number;
  /** Dispositivo elegido ('' = el que diga el sistema). */
  deviceId: string;
  devices: InputDevice[];
  /** Pico de lo que entra, ANTES de la ganancia (lo manda el kernel). */
  peak: number;
  /**
   * Canales del aparato abierto ahora mismo (0 = no hay micro abierto). Es lo
   * que decide qué rutas de entrada se pueden usar de verdad.
   */
  channelCount: number;
  /**
   * Pico por ruta, en el orden de `resolveInputRoutes`. Con dos micros a la
   * vez es lo único que dice cuál de los dos está saturando.
   */
  routePeaks: number[];
  error: string | null;
  /** Salidas de audio que ve el sistema (altavoces, cascos, interfaz). */
  outputs: InputDevice[];
  /** Salida elegida ('' = la del sistema). */
  outputId: string;
  /** El runtime sabe cambiar la salida (`AudioContext.setSinkId`). */
  outputSupported: boolean;
  outputError: string | null;
  /** Por qué no se puso el Autotune al encender (para que el panel lo explique). */
  tuneSkip: AutoTuneSkip | null;
}

export const useInputMonitorStore = create<InputMonitorState>(() => ({
  listening: false,
  monitor: false,
  opening: false,
  trackIndex: 1,
  gain: 1,
  deviceId: '',
  devices: [],
  peak: 0,
  channelCount: 0,
  routePeaks: [],
  error: null,
  outputs: [],
  outputId: readSavedOutput(),
  outputSupported: outputDeviceSupported(),
  outputError: null,
  tuneSkip: null,
}));

/** Lo que se pide al Autotune de la voz (`monitor/auto-tune.ts`). */
export interface VoiceTuneRequest {
  route: ResolvedInputRoute | null;
  /** Hay una toma en curso: no se cambia nada. */
  recording: boolean;
  /**
   * El usuario lo PIDIÓ (el botón «Ponerme Autotune»): vale aunque la
   * preferencia esté apagada o lo hubiera quitado antes.
   */
  explicit?: boolean;
  /** La pista la eligió el usuario a mano: no se le muda la voz a otra. */
  fixedTrack?: boolean;
  /** Lo que va delante en el MISMO paso de deshacer (mover la entrada de pista). */
  before?: readonly Command[];
}

/**
 * Quien pone el Autotune al encender. Se INYECTA (lo registra
 * `monitor/auto-tune.ts`, que carga la app con el panel) en vez de importarlo:
 * decidir el estilo arrastra `@orbit/claude-bridge` entero, y este módulo lo
 * cargan el motor de la app y el grabador, que no lo necesitan para nada.
 */
export interface VoiceTuner {
  apply: (request: VoiceTuneRequest) => AutoTuneDecision;
  /** Hay un Autotune en esa pista: se recuerda, para saber si luego se quita. */
  note: (trackIndex: number) => void;
  /** El tema cambió de tonalidad mientras te escuchas. */
  keyChanged: (trackIndex: number) => void;
}
let voiceTuner: VoiceTuner | null = null;
export function setVoiceTuner(tuner: VoiceTuner | null): void {
  voiceTuner = tuner;
}

/** Dónde se recuerda la salida elegida (es del equipo, no del proyecto). */
const OUTPUT_KEY = 'orbit.outputDevice';

function readSavedOutput(): string {
  try {
    return globalThis.localStorage?.getItem(OUTPUT_KEY) ?? '';
  } catch {
    return '';
  }
}

/** Stream abierto ahora mismo y su nodo en el grafo. */
let stream: MediaStream | null = null;
let source: MediaStreamAudioSourceNode | null = null;
/**
 * Arranque en vuelo (ver `startInputMonitor`): mientras exista, cualquier otra
 * llamada espera a ESTA promesa en vez de abrir otro micro.
 */
let starting: Promise<boolean> | null = null;
let openRequest = 0;

/**
 * Lo último que se pidió con «Escucharme». Encenderlo tarda lo que tarde el
 * permiso del micro: si mientras tanto se apagó, se cambió de aparato o se
 * volvió a pulsar, la petición vieja ya no manda y no enciende nada.
 */
let monitorIntent = 0;
/** Pista pedida mientras se abre el micro, y de qué proyecto era. */
let askedTrack: { projectId: Id; trackIndex: number } | null = null;
/** ¿La apertura en vuelo la empezó «Escucharme»? (si no, no es suya para cerrarla). */
let openedToHear = false;
/** Veces que «Escucharme» se quedó con un micro que ya estaba abierto. */
let claims = 0;

/**
 * Identidad del stream/apertura que puede cederse al grabador. Encender el
 * monitor también la cambia: el grabador que abrió el micro lo cerraba al
 * acabar la toma aunque ya te estuvieras escuchando por él.
 */
export function inputMonitorGeneration(): number { return openRequest + claims; }
export function isInputMonitorOpening(): boolean { return starting !== null; }

/** Lo llama el bucle de medidores del kernel. */
export function setInputPeak(peak: number): void {
  const st = useInputMonitorStore.getState();
  // Los picos por ruta salen del MISMO frame que acaba de llegar: el motor
  // guarda el frame en `lastMeters` justo antes de avisar, así que leerlo aquí
  // es leer el de ahora. Va por aquí y no por otro gancho para que el puente
  // de medidores siga siendo una sola llamada.
  const perRoute = engine.lastMeters?.inputPeaks;
  if (perRoute && perRoute.length > 0) {
    const next = Array.from(perRoute);
    const prev = st.routePeaks;
    const changed =
      prev.length !== next.length ||
      next.some((v, i) => Math.abs(v - (prev[i] ?? 0)) >= 0.002);
    if (changed) useInputMonitorStore.setState({ routePeaks: next });
  } else if (st.routePeaks.length > 0 && !st.listening) {
    useInputMonitorStore.setState({ routePeaks: [] });
  }
  // Solo se escribe si cambia de verdad: esto entra ~20 veces por segundo y
  // repintar toda la UI por un cero constante no tiene sentido.
  if (!st.listening && st.peak === 0) return;
  if (Math.abs(st.peak - peak) < 0.002) return;
  useInputMonitorStore.setState({ peak });
}

/**
 * Las rutas de entrada efectivas AHORA: las del proyecto resueltas contra el
 * aparato abierto. Sin rutas declaradas sale la implícita —el par 1-2 con los
 * ajustes de esta pantalla—, que es el comportamiento de siempre.
 *
 * Es la fuente única para la UI, el motor y el grabador: si cada uno
 * resolviera por su cuenta, el índice de una ruta podría no significar lo
 * mismo en los tres, y ese índice es justo lo que enlaza una toma con su pista.
 */
export function currentInputRoutes(): ResolvedInputRoute[] {
  const st = useInputMonitorStore.getState();
  return resolveInputRoutes(store.project, {
    ...(st.channelCount > 0 ? { channelCount: st.channelCount } : null),
    fallback: { mixerTrack: st.trackIndex, gain: st.gain, monitor: st.monitor },
  });
}

/** Última firma enviada al kernel (para no repetir el mismo enrutado). */
let lastRoutesSent: string | null = null;

/**
 * Manda al kernel el enrutado de entrada. Se llama en cada cambio del
 * proyecto, así que se compara la firma antes: renombrar una entrada no es un
 * mensaje al motor.
 */
function pushRoutes(): void {
  const routes = currentInputRoutes();
  const signature = inputRoutesSignature(routes);
  if (signature === lastRoutesSent) return;
  lastRoutesSent = signature;
  engine.setInputRoutes(
    routes.map((r) => ({
      srcL: r.srcL,
      srcR: r.srcR,
      mixerTrack: r.mixerTrack,
      gain: r.gain,
      monitor: r.monitor,
    })),
  );
}

/**
 * El enrutado vive en el PROYECTO, así que cambia por el bus de comandos
 * —también desde la sala o desde un undo— y no solo desde esta pantalla. La
 * suscripción se engancha al abrir el micro y no al cargar el módulo: `store`
 * viene de `./app`, que a su vez importa esto, y usarlo en la evaluación del
 * módulo sería usarlo a medio construir.
 */
let unsubscribeProject: (() => void) | null = null;

/** El proyecto y la tonalidad que se vieron la última vez (para notar el cambio). */
let watched: { projectId: Id; key: string } | null = null;

const keySignature = (): string => JSON.stringify([store.project.key?.root, store.project.key?.scale]);

function watchProject(): void {
  watched = { projectId: store.project.id, key: keySignature() };
  if (unsubscribeProject) return;
  useRecorderStore.subscribe((now, was) => {
    if (now.phase === 'idle' && was.phase !== 'idle') followTakeEnd();
  });
  unsubscribeProject = store.subscribe(() => {
    pushRoutes();
    followProject();
  });
}

/**
 * Lo que hay que atender en cada cambio del proyecto mientras el micro está
 * abierto: que se abrió OTRO (la voz entra ya por sus pistas, no por las del
 * anterior) y que el tema cambió de tonalidad.
 */
function followProject(): void {
  const before = watched;
  watched = { projectId: store.project.id, key: keySignature() };
  if (before && before.projectId !== watched.projectId) {
    // La pista del interruptor era un índice del mixer de antes.
    useInputMonitorStore.setState({ trackIndex: 1, tuneSkip: null });
    if (!useInputMonitorStore.getState().monitor) return;
    // Fuera de este aviso: el store aún está repartiendo el proyecto nuevo.
    const id = watched.projectId;
    queueMicrotask(() => {
      if (store.project.id === id && useInputMonitorStore.getState().monitor) hearWithAutotune();
    });
    return;
  }
  if (!useInputMonitorStore.getState().monitor) return;
  const trackIndex = monitorTrackIndex();
  voiceTuner?.note(trackIndex);
  if (before && before.key !== watched.key) voiceTuner?.keyChanged(trackIndex);
}

/** «Escucharme» se encendió con una toma en curso: falta terminar de ponerlo. */
let pendingAfterTake = false;

/**
 * La toma acabó. Si «Escucharme» se encendió mientras corría, lo que entonces no
 * se podía tocar se hace ahora: la primera toma estrena la entrada «Voz», que
 * nace con el monitor que había al EMPEZAR (apagado), así que el panel decía «Te
 * escuchas» y no salía nada; y el Autotune se quedó esperando a que parases.
 */
function followTakeEnd(): void {
  const pending = pendingAfterTake;
  pendingAfterTake = false;
  if (useInputMonitorStore.getState().tuneSkip === 'recording') useInputMonitorStore.setState({ tuneSkip: null });
  if (!pending) return;
  // Fuera de este aviso: el grabador aún está cerrando la sesión.
  queueMicrotask(() => {
    if (!useInputMonitorStore.getState().monitor) return;
    if (inputGuardReason() !== null) {
      pendingAfterTake = true;
      return;
    }
    hearWithAutotune();
    push();
  });
}

/** Manda al kernel el estado actual. */
function push(): void {
  const { listening, monitor, trackIndex, gain } = useInputMonitorStore.getState();
  engine.setLiveInput(listening, monitor, trackIndex, gain);
  pushRoutes();
}

/**
 * Fuente del micro; inyectable para QA igual que en el grabador (fuente
 * sintética, sin micro real).
 *
 * `channels` pide las entradas REALES del aparato en vez del estéreo de
 * siempre. Va como `ideal` y no como `exact` a propósito: un aparato que no
 * las tenga tiene que abrirse igual con las que tenga, no fallar.
 */
let streamFactory: (deviceId: string, channels?: number) => Promise<MediaStream> = (
  deviceId,
  channels,
) =>
  navigator.mediaDevices.getUserMedia({
    audio: {
      ...(deviceId ? { deviceId: { exact: deviceId } } : null),
      ...(channels && channels > 1 ? { channelCount: { ideal: channels } } : null),
      // Nada de procesado del navegador: la cadena la pone Orbit. El
      // cancelador de eco además se come el beat que suena por los altavoces
      // y hace cosas raras con la voz cantada.
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });

export function setInputStreamFactory(
  f: (deviceId: string, channels?: number) => Promise<MediaStream>,
): void {
  streamFactory = f;
}

/** Canales que trae un stream ya abierto (1 si el navegador no lo dice). */
function streamChannels(media: MediaStream): number {
  const settings = media.getAudioTracks()[0]?.getSettings();
  const count = settings?.channelCount;
  return typeof count === 'number' && Number.isFinite(count) && count > 0
    ? Math.min(MAX_INPUT_CHANNELS, Math.round(count))
    : 1;
}

/** El deviceId REAL del stream abierto (el elegido, o el que puso el sistema). */
function streamDeviceId(media: MediaStream, chosen: string): string {
  if (chosen) return chosen;
  const id = media.getAudioTracks()[0]?.getSettings().deviceId;
  return typeof id === 'string' ? id : '';
}

/** Entradas que declara un aparato de la lista (undefined = todavía no se sabe). */
function knownChannels(deviceId: string): number | undefined {
  if (!deviceId) return undefined;
  return useInputMonitorStore.getState().devices.find((d) => d.id === deviceId)?.channels;
}

/**
 * Abre el micro con TODAS sus entradas.
 *
 * El navegador no cuenta las entradas de un aparato hasta que se le ha dado
 * permiso: la primera vez que se abre no hay forma de pedir las ocho de una
 * interfaz porque todavía no se sabe que son ocho. Así que se abre a lo que
 * dé, se relee la lista —que ahora ya trae las capacidades— y si resulta que
 * el aparato tiene más de las que se abrieron, se reabre UNA vez pidiéndolas.
 *
 * Reabrir es barato (el permiso ya está dado) y es lo único que evita que en
 * el primer arranque con una interfaz de verdad se queden seis entradas fuera
 * sin que nada lo explique.
 */
async function openStream(deviceId: string, isCurrent: () => boolean): Promise<{ media: MediaStream; channels: number }> {
  let media = await streamFactory(deviceId, knownChannels(deviceId));
  let channels = streamChannels(media);
  if (!isCurrent()) return { media, channels };
  await refreshInputDevices();
  if (!isCurrent()) return { media, channels };
  const max = knownChannels(streamDeviceId(media, deviceId));
  if (max !== undefined && max > channels) {
    media.getTracks().forEach((t) => t.stop());
    media = await streamFactory(deviceId, max);
    channels = streamChannels(media);
  }
  return { media, channels };
}

// ── Guarda: no tocar el micro ni el dispositivo con una toma en curso ──────
//
// Cambiar de dispositivo o cerrar el micro cierra el stream (`stopInputMonitor`,
// abajo) y la captura del grabador —anidada dentro de `if (inputListening…)`
// en el kernel— deja de acumular muestras SIN excepción ni aviso: la toma
// sale corta y desincronizada, y nadie se entera hasta escucharla (ver
// `recorder.ts`: ni `pushInputChunk` ni `stopRecording` se enteran de que el
// micro se cerró a medio camino).
//
// La regla vive AQUÍ —en `toggleInputListening` y `setInputDevice`, las
// funciones que de verdad cierran el stream— y no en el componente: un atajo
// de teclado, la paleta de comandos o una acción de MCP que las llamara
// directo se saltaría un bloqueo puesto solo en el JSX. `InputSection.tsx` no
// repite la condición ni el texto: llama a `useInputGuardReason()` (más abajo)
// y pinta lo que le devuelve.

/**
 * Por qué no se puede tocar el micro ni el dispositivo ahora mismo, o `null`
 * si sí se puede. ÚNICA fuente de la regla — la aplican las funciones de
 * abajo y la lee la UI, nunca al revés.
 */
export function inputGuardReason(): string | null {
  if (useRecorderStore.getState().phase === 'idle') return null;
  return tr(
    'Hay una toma en curso: cambiar el micro o el dispositivo la cortaría en silencio. Para de grabar antes.',
    'A take is in progress: changing the mic or the device would cut it silently. Stop recording first.',
  );
}

/**
 * Versión reactiva de `inputGuardReason()` para componentes: se suscribe a
 * `useRecorderStore` (la fase de grabación es de lo único que depende la
 * regla) y la vuelve a evaluar en cada cambio, así `InputSection.tsx` se
 * repinta solo sin tener que importar `useRecorderStore` ni conocer la
 * condición — la lee, no la repite.
 */
export function useInputGuardReason(): string | null {
  return useRecorderStore(inputGuardReason);
}

// ── Hot-unplug y cambio de dispositivo del sistema ──────────────────────────
//
// Lo de arriba bloquea que ALGUIEN cierre el stream a propósito en pleno REC.
// Esto es distinto: el hardware se va SOLO —se desconecta la interfaz, o el
// sistema operativo cambia de dispositivo por defecto y el que estaba sonando
// deja de estar disponible— y eso no se puede bloquear, el cable ya se fue.
// La única respuesta honesta es parar y avisar CLARO de que la toma se cortó
// ahí, para que quien cantó sepa que tiene que repetirla, en vez de
// descubrirlo al escuchar un clip corto sin ninguna pista de por qué.

/**
 * El stream se fue por una causa ajena a `stopInputMonitor` explícito. Cierra
 * lo que quede (idempotente si ya se había cerrado) y, si había una toma en
 * curso, la para también con un motivo que lo dice claro.
 */
function handleStreamLost(cause: string): void {
  if (!stream) return; // ya se cerró por otro camino (o por este mismo evento, dos veces)
  // `countin` también es una toma en curso: el micro ya está abierto y la
  // captura entra al cerrar la cuenta. Sin el stream, esa toma arrancaría
  // vacía y saldría un clip mudo sin que nadie lo explique.
  const phase = useRecorderStore.getState().phase;
  const takeInProgress = phase === 'recording' || phase === 'countin';
  const hearing = useInputMonitorStore.getState().monitor;
  stopInputMonitor();
  const reason = takeInProgress ? tr(`${cause} La toma se cortó ahí: repítela.`, `${cause} The take was cut there: record it again.`) : cause;
  useInputMonitorStore.setState({ error: reason });
  if (takeInProgress) void abortRecordingForLostDevice(reason);
  // Con el panel cerrado, dejar de oírse a media frase parecía un fallo de la
  // app: se dice por qué. (Con una toma en curso ya lo cuenta el grabador.)
  else if (hearing) toast({ text: tr(`${cause} Dejaste de escucharte.`, `${cause} You are no longer monitoring.`), kind: 'warning', dedupeKey: 'mic-lost' });
}

/**
 * El cambio de dispositivo por defecto del sistema no tiene un evento propio
 * en la Web Audio API: `ondevicechange` es lo más cerca que hay, y dispara
 * para CUALQUIER cambio en la lista de dispositivos, no solo el nuestro. Por
 * eso se relee la lista y solo se actúa si el dispositivo que está sonando
 * AHORA MISMO ya no aparece en ella — así enchufar un segundo micro sin
 * tocar el que está grabando no hace nada, y quedarse sin el que sí está
 * grabando sí.
 */
async function handleDeviceChange(): Promise<void> {
  await refreshInputDevices();
  if (!stream) return;
  const activeId = streamDeviceId(stream, useInputMonitorStore.getState().deviceId);
  const stillThere = useInputMonitorStore.getState().devices.some((d) => d.id === activeId);
  if (!stillThere) {
    handleStreamLost(
      tr(
        'El dispositivo de entrada dejó de estar disponible (cambió el dispositivo del sistema).',
        'The input device is no longer available (the system device changed).',
      ),
    );
  }
}

/** Se engancha una sola vez, igual que `watchProject`. */
let deviceChangeWired = false;
function watchDeviceChanges(): void {
  if (deviceChangeWired || !navigator.mediaDevices) return;
  deviceChangeWired = true;
  navigator.mediaDevices.ondevicechange = () => void handleDeviceChange();
}

/** Cierra el micro y lo desengancha del kernel. */
export function stopInputMonitor(): void {
  openRequest++;
  starting = null;
  monitorIntent++;
  askedTrack = null;
  openedToHear = false;
  source?.disconnect();
  source = null;
  stream?.getTracks().forEach((t) => {
    // Se limpia ANTES de parar: un `stop()` explícito no dispara `onended`
    // por spec, pero si algún runtime se desviara de eso, cerrar el micro a
    // propósito no puede disparar el aviso de "se fue solo".
    t.onended = null;
    t.stop();
  });
  stream = null;
  useInputMonitorStore.setState({
    listening: false,
    monitor: false,
    opening: false,
    peak: 0,
    // Con el micro cerrado no se sabe cuántas entradas hay: dejar el número
    // puesto marcaría como disponibles rutas que ahora mismo no lo están.
    channelCount: 0,
    routePeaks: [],
  });
  push();
}

/**
 * Abre el micro (sin sacarlo todavía por los altavoces).
 *
 * Un arranque EN VUELO se comparte: `stream` solo se asigna cuando
 * `getUserMedia` resuelve, así que sin esta promesa dos llamadas seguidas
 * (dos efectos de React, un atajo mientras el permiso viaja…) entraban las dos,
 * abrían DOS capturas del mismo aparato —los tracks de la primera no los
 * paraba nadie— y conectaban dos fuentes al kernel (nivel duplicado). La
 * segunda espera a la primera y recibe su mismo resultado.
 *
 * `purpose`: para qué se abre. El grabador lo abre para una TOMA, y entonces la
 * voz queda con su Autotune antes de que él copie la cadena de entrada (ver
 * `tuneForTake`); medir el nivel o escucharse no pasan por ahí.
 */
export async function startInputMonitor(purpose: 'take' | 'meter' = 'take'): Promise<boolean> {
  const projectId = store.project.id;
  const opened = await openShared();
  // Si se abrió otro proyecto mientras viajaba el permiso, esa toma ya no existe.
  if (opened && purpose === 'take' && store.project.id === projectId) tuneForTake();
  return opened;
}

async function openShared(): Promise<boolean> {
  if (stream) return true;
  if (starting) return starting;
  const operation = openInputMonitor(++openRequest);
  starting = operation;
  try {
    return await operation;
  } finally {
    if (starting === operation) starting = null;
  }
}

/**
 * Grabar también es «poner el micro»: con la preferencia encendida, la voz se
 * graba con su Autotune (y la cruda aparte) aunque no se haya pulsado
 * «Escucharme». Mismas reglas y mismo aviso con «Deshacer» que al escucharse.
 *
 * Se llama ANTES de la toma y con el micro abierto: el grabador copia la cadena
 * de entrada al empezar, y ponerla después no entraría en ella. No mira si te
 * estás oyendo: con el monitor puesto ya se decidió al encenderlo.
 */
export function tuneForTake(): void {
  if (!voiceTuner || !stream || useInputMonitorStore.getState().monitor) return;
  // La calibración abre el micro para medir un pitido, no una voz.
  if (inputGuardReason() !== null || useLatencyCalibrationStore.getState().status === 'measuring') return;
  const route = armedInputRoutes(currentInputRoutes())[0]?.route ?? null;
  if (!route) return;
  try {
    useInputMonitorStore.setState({ tuneSkip: voiceTuner.apply({ route, recording: false }).skip });
  } catch (err) {
    // Que no se pueda poner no puede costar la toma.
    console.warn('[orbit] no se pudo poner el Orbit Tune al grabar:', err);
  }
}

async function openInputMonitor(request: number): Promise<boolean> {
  try {
    await ensureAudioReady();
    if (request !== openRequest) return false;
    const { deviceId } = useInputMonitorStore.getState();
    const opened = await openStream(deviceId, () => request === openRequest);
    if (request !== openRequest) {
      opened.media.getTracks().forEach((track) => track.stop());
      return false;
    }
    stream = opened.media;
    // Un aparato que se fue MIENTRAS se abría entrega un track ya muerto, y su
    // `onended` no va a saltar: sin esto quedaba «abierto» y en silencio.
    const tracks = stream.getAudioTracks();
    if (tracks.length > 0 && tracks.every((t) => t.readyState === 'ended')) {
      throw new Error(tr('El micro se desconectó.', 'The mic was disconnected.'));
    }
    // Hot-unplug: si el hardware se va a mitad de una toma, la captura se
    // queda muda sin que nada lo explique (ver `handleStreamLost` arriba).
    // `onended` es el aviso de verdad — un `stop()` nuestro no lo dispara (se
    // limpia en `stopInputMonitor`), así que esto solo salta cuando el stream
    // se va SOLO.
    stream.getAudioTracks().forEach((t) => {
      t.onended = () => handleStreamLost(tr('El micro se desconectó.', 'The mic was disconnected.'));
    });
    // El nodo del kernel se ensancha a las entradas del aparato: sin esto el
    // grafo mezclaría la interfaz de ocho a dos canales y los otros seis se
    // perderían antes de que nadie pudiera elegirlos.
    source = engine.connectInput(stream, opened.channels);
    if (!source) throw new Error(tr('El audio no ha arrancado', 'Audio has not started'));
    useInputMonitorStore.setState({
      listening: true,
      error: null,
      channelCount: opened.channels,
    });
    // La cuenta de canales cambia qué rutas están disponibles, así que el
    // enrutado se remanda entero (su firma es otra).
    push();
    watchProject();
    watchDeviceChanges();
    return true;
  } catch (err) {
    if (request !== openRequest) return false;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    source = null;
    useInputMonitorStore.setState({
      listening: false,
      monitor: false,
      channelCount: 0,
      routePeaks: [],
      error: micErrorText(err),
    });
    return false;
  }
}

/** Enciende/apaga el monitor (abriendo el micro si hacía falta). */
export async function toggleInputMonitor(): Promise<void> {
  if (useInputMonitorStore.getState().monitor) stopListening();
  else await turnMonitorOn();
}

/**
 * El ÚNICO sitio que enciende «Escucharme», lo pida quien lo pida (panel,
 * ajustes, menú de grabar, paleta o el panel del Autotune). Primero abre el
 * micro y solo si se abrió toca el proyecto: con el permiso denegado no queda
 * ni una ruta movida ni un efecto puesto.
 *
 * `trackIndex` = por qué pista oírse; sin él, por la de la entrada principal.
 */
async function turnMonitorOn(trackIndex?: number): Promise<boolean> {
  const intent = ++monitorIntent;
  if (trackIndex !== undefined) askedTrack = { projectId: store.project.id, trackIndex };
  if (!useInputMonitorStore.getState().listening) {
    if (!starting) openedToHear = true;
    useInputMonitorStore.setState({ opening: true, error: null });
    const opened = await startInputMonitor('meter');
    // Otra petición más nueva (otro clic, apagar, cambiar de micro) ya manda.
    if (intent !== monitorIntent) return useInputMonitorStore.getState().monitor;
    openedToHear = false;
    useInputMonitorStore.setState({ opening: false });
    if (!opened) {
      askedTrack = null;
      return false;
    }
  }
  // La pista pedida era de OTRO proyecto si se abrió uno mientras tanto.
  const asked = askedTrack?.projectId === store.project.id ? askedTrack.trackIndex : undefined;
  askedTrack = null;

  const turningOn = !useInputMonitorStore.getState().monitor;
  if (turningOn) claims++;
  if (inputGuardReason() !== null) pendingAfterTake = true;
  useInputMonitorStore.setState({ monitor: true });

  hearWithAutotune({ asked, tune: turningOn });
  push();
  return true;
}

/**
 * Deja la entrada principal sonando por su pista y, si toca, con su Autotune,
 * todo en UN paso de deshacer. Con el micro ya abierto.
 */
function hearWithAutotune(opts: { asked?: number; tune?: boolean } = {}): void {
  const { asked, tune = true } = opts;
  const routes = currentInputRoutes();
  let route = primaryRoute(routes);
  let patch: { routeId: Id; patch: Partial<Omit<InputRoute, 'id'>> } | null = null;
  if (asked !== undefined || !anyRouteHeard(routes)) {
    const plan = listenPlan(routes, asked ?? monitorTrackIndex());
    if (plan.kind === 'implicit') {
      setInputTrack(plan.trackIndex);
      route = primaryRoute(currentInputRoutes());
    } else if (plan.kind === 'route') {
      patch = { routeId: plan.routeId, patch: plan.patch };
      if (route) route = { ...route, ...plan.patch };
    }
  }
  if (tune && voiceTuner) {
    try {
      const decision = voiceTuner.apply({
        route,
        recording: inputGuardReason() !== null,
        fixedTrack: asked !== undefined,
        before: patch ? [{ type: 'patchInputRoute', ...patch }] : [],
      });
      useInputMonitorStore.setState({ tuneSkip: decision.skip });
      if (decision.command) return;
    } catch (err) {
      // Que no se pueda poner (proyecto raro, sala de solo lectura) no puede
      // dejar sin oírse a quien ya tiene el micro abierto.
      console.warn('[orbit] no se pudo poner el Orbit Tune al escucharse:', err);
    }
  }
  if (patch) patchInputRoute(patch.routeId, patch.patch, tr('Escucharme por esta pista', 'Monitor through this track'));
}

/**
 * «Ponerme Autotune»: el botón. Lo pide el usuario, así que vale aunque lo
 * hubiera quitado antes o tenga apagado lo de ponerlo solo.
 */
export function addVoiceAutotune(): void {
  if (!voiceTuner) return;
  const decision = voiceTuner.apply({
    route: primaryRoute(currentInputRoutes()),
    recording: inputGuardReason() !== null,
    explicit: true,
  });
  useInputMonitorStore.setState({ tuneSkip: decision.skip });
  push();
}

/**
 * Enciende/apaga solo la escucha (medir sin oírse).
 *
 * Rechaza con `false` (dejando el motivo en `error`) si hay una toma en
 * curso — mismo patrón que `startInputMonitor`, que ya rechaza así cuando
 * `getUserMedia` falla: nunca una excepción, así que quien llama no necesita
 * un try/catch para un rechazo esperable.
 */
export async function toggleInputListening(): Promise<boolean> {
  const reason = inputGuardReason();
  if (reason) {
    useInputMonitorStore.setState({ error: reason });
    return false;
  }
  if (useInputMonitorStore.getState().listening) {
    stopInputMonitor();
    return true;
  }
  return startInputMonitor('meter');
}

export function setInputTrack(trackIndex: number): void {
  useInputMonitorStore.setState({ trackIndex: Math.max(0, Math.round(trackIndex)) });
  push();
}

/**
 * La ganancia de la entrada principal. Con entradas declaradas la que oye el
 * motor es la de SU ruta, no la de este store: el deslizador del panel se movía
 * y no cambiaba nada en cuanto existía la pista «Voz».
 */
export function setInputGain(gain: number): void {
  const next = Math.max(0, gain);
  const route = primaryRoute(currentInputRoutes());
  if (route?.routeId) {
    patchInputRoute(route.routeId, { gain: next });
    return;
  }
  useInputMonitorStore.setState({ gain: next });
  push();
}

/** La ganancia que se oye AHORA (la de la entrada principal). */
export function monitorGain(): number {
  return primaryRoute(currentInputRoutes())?.gain ?? useInputMonitorStore.getState().gain;
}

/**
 * Por qué pista entra la voz, sin encender nada (el selector de Ajustes). Con
 * entradas declaradas mueve la principal; sin ellas, la del interruptor.
 */
export function setMonitorTrack(trackIndex: number): void {
  const route = primaryRoute(currentInputRoutes());
  if (route?.routeId) patchInputRoute(route.routeId, { mixerTrack: Math.max(0, Math.round(trackIndex)) });
  else setInputTrack(trackIndex);
}

/**
 * Cambia de dispositivo; si el micro estaba abierto, se reabre con el nuevo.
 *
 * Rechaza con `false` si hay una toma en curso, mismo patrón que
 * `toggleInputListening`. (En la práctica esto solo importa con el micro ya
 * abierto: mientras se graba, `listening` siempre es `true` — lo abre
 * `startRecording` antes de que la fase deje de ser `idle` — así que elegir
 * dispositivo con el micro cerrado nunca compite con una toma.)
 */
export async function setInputDevice(deviceId: string): Promise<boolean> {
  const reason = inputGuardReason();
  if (reason) {
    useInputMonitorStore.setState({ error: reason });
    return false;
  }
  const was = useInputMonitorStore.getState();
  // «Escuchándose» es también estar en camino: dos cambios seguidos, o cambiar
  // mientras el permiso viaja, no pueden perder el monitor ni dejar abierto el
  // aparato que ya no es el elegido.
  const hearing = was.monitor || was.opening;
  const open = was.listening || starting !== null;
  useInputMonitorStore.setState({ deviceId });
  if (!open && !hearing) return true;
  stopInputMonitor();
  if (hearing) await turnMonitorOn();
  else await startInputMonitor('meter');
  return true;
}

// ── Enrutado de entrada: acciones ───────────────────────────────────────────
//
// Todas pasan por `store.dispatch`, nunca escriben el proyecto a mano: el
// enrutado es parte del proyecto, así que tiene undo, viaja a la sala y se
// guarda en el `.orbit` como cualquier otra cosa. Escribirlo desde aquí sería
// romper las dos.

/** El primer canal físico que no esté ya cogido por otra ruta. */
function firstFreeChannel(routes: readonly InputRoute[], total: number): number {
  const used = new Set<number>();
  for (const r of routes) {
    used.add(r.channel);
    if (r.channelRight !== undefined) used.add(r.channelRight);
  }
  for (let c = 0; c < total; c++) if (!used.has(c)) return c;
  return 0;
}

/**
 * Añade una entrada. Si el proyecto todavía no declaraba ninguna, primero se
 * hace EXPLÍCITA la de siempre (el par 1-2 con los ajustes de esta pantalla) y
 * después se añade la nueva, todo en un paso de undo.
 *
 * Ese primer paso no es ceremonia: en cuanto hay una ruta declarada, la
 * implícita deja de existir. Sin materializarla, pulsar "añadir" movería el
 * micro que ya estaba sonando a otra entrada sin que nadie lo hubiera pedido.
 */
export function addInputRoute(): void {
  const declared = projectInputRoutes(store.project);
  if (declared.length >= MAX_INPUT_ROUTES) return;
  const st = useInputMonitorStore.getState();
  const total = Math.max(2, st.channelCount || 2);
  const commands: Command[] = [];
  const routes: InputRoute[] = [...declared];

  if (declared.length === 0) {
    const base = createInputRoute(0, 1, inputRouteLabel(0, 1));
    base.mixerTrack = st.trackIndex;
    base.gain = st.gain;
    base.monitor = st.monitor;
    commands.push({ type: 'addInputRoute', route: base });
    routes.push(base);
  }
  if (routes.length < MAX_INPUT_ROUTES) {
    const channel = firstFreeChannel(routes, Math.max(total, routes.length * 2 + 2));
    // Mono de fábrica: una entrada nueva es un micro hasta que se diga lo
    // contrario, y un micro en estéreo es medio canal de silencio.
    const route = createInputRoute(channel);
    route.mixerTrack = Math.max(1, st.trackIndex);
    commands.push({ type: 'addInputRoute', route });
  }

  const label = commands.length > 1 ? tr('Configurar entradas', 'Set up inputs') : tr('Añadir entrada', 'Add input');
  store.dispatch({ type: 'batch', label, commands }, { label });
}

export function removeInputRoute(routeId: Id): void {
  store.dispatch({ type: 'removeInputRoute', routeId });
}

/**
 * Etiqueta legible por campo, para el historial de `patchInputRoute`. Un
 * patch que toca varios campos a la vez (o un campo que se agregue a
 * `InputRoute` sin actualizar este mapa) cae en el genérico de abajo.
 */
const INPUT_ROUTE_FIELD_LABELS: Partial<Record<keyof Omit<InputRoute, 'id'>, string>> = {
  name: tr('Nombre de la entrada', 'Input name'),
  channel: tr('Canal de la entrada', 'Input channel'),
  channelRight: tr('Canal de la entrada', 'Input channel'),
  mixerTrack: tr('Pista de la entrada', 'Input track'),
  playlistTrackId: tr('Pista de grabación de la entrada', 'Input recording track'),
  armed: tr('Armar entrada', 'Arm input'),
  monitor: tr('Oír entrada', 'Monitor input'),
  gain: tr('Ganancia de la entrada', 'Input gain'),
};

/**
 * Cambia campos de una ruta declarada. Por aquí pasan un campo de texto (una
 * entrada por pulsación, `MidiSection.tsx`), un `<input type=number>`
 * (NumberScrubber, ráfaga al arrastrar) y el deslizador de ganancia
 * (`<input type=range>`, hasta 80 eventos por un solo gesto) — sin
 * `mergeKey` cada evento de la ráfaga sería su propio paso de undo (ver
 * `Store.dispatch`).
 *
 * La clave lleva el id de la ruta Y el campo tocado, como hace
 * `AudioEditor` con `ae:gain:${clip.id}` (mismo gesto, mismo concepto: la
 * ganancia de un clip). El id solo no alcanza: dos campos de la MISMA ruta
 * cambiados en la misma ráfaga (un arrastre de ganancia que termina justo
 * cuando se está tipeando el nombre) no deben fundirse entre sí, o un solo
 * deshacer se llevaría por delante un cambio de nombre sin avisar. Se
 * arregla acá, en el envoltorio, y no en cada sitio de llamada: así el
 * próximo campo que se le agregue a `InputRoute` no reabre este mismo bug.
 *
 * `overrideLabel` es la salida para un llamante que toca varios campos como
 * UN solo gesto del usuario (ver `setInputRouteChannels`, más abajo): el
 * genérico "Ajustar entrada" que sale de mezclar dos o tres claves es
 * correcto pero menos legible que el nombre propio del gesto. La `mergeKey`
 * no se toca —se sigue derivando del patch— porque es la que decide qué se
 * funde con qué, y ahí sí importa que sea automática y no algo que cada
 * llamante tenga que acertar a mano.
 */
export function patchInputRoute(
  routeId: Id,
  patch: Partial<Omit<InputRoute, 'id'>>,
  overrideLabel?: string,
): void {
  const fields = Object.keys(patch).sort() as (keyof Omit<InputRoute, 'id'>)[];
  const label =
    overrideLabel ??
    (fields.length === 1
      ? (INPUT_ROUTE_FIELD_LABELS[fields[0]!] ?? tr('Ajustar entrada', 'Adjust input'))
      : tr('Ajustar entrada', 'Adjust input'));
  store.dispatch(
    { type: 'patchInputRoute', routeId, patch },
    { label, mergeKey: `route:${routeId}:${fields.join('+') || 'patch'}` },
  );
}

/**
 * Cambia los canales físicos de una entrada. `right === null` la vuelve MONO,
 * que es lo que quiere un micro: su canal a los dos lados.
 *
 * Pasa por `patchInputRoute` como el resto de los campos de `InputRoute`
 * —antes despachaba `patchInputRoute` directo, con `label` pero sin
 * `mergeKey`— para que herede la misma fusión de ráfaga. Hoy sus dos
 * llamantes son un `<select>` (evento discreto, sin ráfaga), así que no hay
 * bug visible; pero es el mismo hueco que costó 80 undos en el deslizador de
 * ganancia, y el día que este control sea arrastrable (un scrubber de
 * canales, por ejemplo) el arreglo ya está puesto en vez de tener que
 * recordarlo. El patch toca 2-3 campos (`channel`, `channelRight` y a veces
 * `name`) a la vez como un solo gesto, así que se le pasa `overrideLabel`
 * para conservar el nombre propio en el historial en vez del genérico que
 * sale de mezclar varias claves.
 */
export function setInputRouteChannels(routeId: Id, left: number, right: number | null): void {
  const route = store.project.inputRoutes[routeId];
  if (!route) return;
  const patch: Partial<Omit<InputRoute, 'id'>> = { channel: left };
  // `undefined` se pierde al serializar el comando (y por la sala no llegaría
  // a quitar nada), así que el mono se pide con el mismo canal a los dos
  // lados y `normalizeInputRoute`/el resolutor lo entienden igual.
  patch.channelRight = right === null ? left : right;
  // Nombre por defecto: si el usuario no lo tocó, sigue el par.
  if (route.name === inputRouteLabel(route.channel, route.channelRight)) {
    patch.name = inputRouteLabel(left, right === null ? undefined : right);
  }
  patchInputRoute(routeId, patch, tr('Canales de la entrada', 'Input channels'));
}

/**
 * Relee la lista de entradas. Los nombres solo los da el navegador DESPUÉS de
 * conceder permiso, así que antes de abrir el micro la lista sale sin
 * etiquetas — de ahí el nombre de repuesto.
 */
export async function refreshInputDevices(): Promise<void> {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    const devices = all
      .filter((d) => d.kind === 'audioinput')
      .map((d, i) => {
        // `getCapabilities` solo existe en Chromium y solo dice la verdad con
        // el permiso ya dado; sin él la entrada se queda sin cuenta de canales
        // y se abre a lo que el sistema dé, como siempre.
        const caps = (
          d as MediaDeviceInfo & {
            getCapabilities?: () => { channelCount?: { max?: number } };
          }
        ).getCapabilities?.();
        const max = caps?.channelCount?.max;
        return {
          id: d.deviceId,
          label: d.label || tr(`Entrada ${i + 1}`, `Input ${i + 1}`),
          ...(typeof max === 'number' && Number.isFinite(max) && max > 0
            ? { channels: Math.min(MAX_INPUT_CHANNELS, Math.round(max)) }
            : null),
        };
      });
    const outputs = all
      .filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications')
      .map((d, i) => ({ id: d.deviceId, label: d.label || tr(`Salida ${i + 1}`, `Output ${i + 1}`) }));
    useInputMonitorStore.setState({ devices, outputs });
  } catch {
    // Sin permiso todavía: la lista se queda como esté.
  }
}

/** El stream abierto, para que el grabador no abra un SEGUNDO micro. */
export function currentInputStream(): MediaStream | null {
  return stream;
}

// ── Salida de audio ─────────────────────────────────────────────────────────
//
// Por dónde sale TODO el audio de Orbit (beat y monitor). Es del equipo, no
// del proyecto: se recuerda en localStorage, no en el `.orbit`. Hasta ahora no
// había forma de elegirla y el monitor salía por lo que dijera Windows —con
// los cascos enchufados a la interfaz y Windows apuntando a los altavoces del
// monitor, «escucharme» no se oía por ningún lado que el usuario mirara.

/** Elige la salida ('' = la del sistema). Resuelve false si no se pudo. */
export async function setOutputDevice(deviceId: string): Promise<boolean> {
  try {
    const ok = await engine.setOutputDevice(deviceId);
    if (!ok) {
      useInputMonitorStore.setState({
        outputError: tr('Este sistema no deja elegir la salida desde Orbit.', 'This system does not let Orbit choose the output.'),
      });
      return false;
    }
    useInputMonitorStore.setState({ outputId: deviceId, outputError: null });
    try {
      globalThis.localStorage?.setItem(OUTPUT_KEY, deviceId);
    } catch {
      // Sin almacenamiento: vale para esta sesión.
    }
    return true;
  } catch (err) {
    useInputMonitorStore.setState({
      outputError: tr(
        `No se pudo abrir esa salida (${err instanceof Error ? err.message : String(err)}).`,
        `Could not open that output (${err instanceof Error ? err.message : String(err)}).`,
      ),
    });
    return false;
  }
}

/**
 * La salida recordada, aplicada al motor. Se llama una vez al arrancar: si el
 * audio todavía no ha arrancado, el motor la guarda y la aplica al crear el
 * contexto.
 */
export function restoreOutputDevice(): void {
  const saved = useInputMonitorStore.getState().outputId;
  if (saved) void engine.setOutputDevice(saved).catch(() => undefined);
}

// ── «Escucharme por esta pista» ─────────────────────────────────────────────

/** La pista del mixer por la que te oyes AHORA (la de la entrada principal). */
export function monitorTrackIndex(): number {
  return primaryRoute(currentInputRoutes())?.mixerTrack ?? useInputMonitorStore.getState().trackIndex;
}

/**
 * Te deja oyéndote por `trackIndex`: mueve ahí la entrada principal (sin rutas
 * declaradas, la pista del interruptor; con rutas, la armada, con su monitor
 * encendido) y enciende el monitor, abriendo el micro si hacía falta.
 * Resuelve si quedó sonando.
 */
export async function listenThroughTrack(trackIndex: number): Promise<boolean> {
  return turnMonitorOn(trackIndex);
}

/** Deja de oírse (el micro sigue abierto, midiendo). */
export function stopListening(): void {
  const st = useInputMonitorStore.getState();
  if (st.opening) {
    // Aún se estaba abriendo: la petición se anula, y el micro se cierra si
    // solo lo había pedido «Escucharme».
    if (openedToHear) stopInputMonitor();
    else {
      monitorIntent++;
      askedTrack = null;
      useInputMonitorStore.setState({ opening: false });
    }
    return;
  }
  if (!st.monitor) return;
  useInputMonitorStore.setState({ monitor: false });
  push();
}
