/**
 * Entrada en vivo: tocar el canal seleccionado con un controlador MIDI
 * (Web MIDI) o con el teclado del PC (fila Z = octava central, fila Q = la
 * de arriba, estilo FL), y grabación MIDI armada: mientras suena el
 * transporte, lo tocado se acumula y al parar (o desarmar) cae al patrón
 * activo con los inicios cuantizados a 1/16 — en un solo undo.
 *
 * Los controladores no se tratan como "una entrada MIDI genérica": cada
 * dispositivo se enciende y se apaga por su cuenta (el teclado maestro sí, la
 * superficie de mandos no), se elige qué canal se escucha, cuántas octavas se
 * transpone y con qué curva pega el teclado. El pedal de sostenido (CC 64) va
 * por dispositivo y canal MIDI, en `sustain.ts`. La lectura de los bytes vive en
 * `midi-message.ts`. Las dos piezas se prueban sin hardware.
 */

import {
  channelInUse,
  describeParamRef,
  newId,
  paramRefCommand,
  paramValueNorm,
  patternInUse,
  type Note,
  type ParamRef,
  tr,
} from '@orbit/core';
import { create } from 'zustand';
import { beatAt, engine, ensureAudioReady, store } from './app';

import { previewNote } from './active-notes';
import { touchParam } from './param-touch';
import {
  applyVelocityCurve,
  bendSemitones,
  channelMatches,
  isBendRange,
  isVelocityCurve,
  parseMidiMessage,
  transposeKey,
  BEND_RANGE_DEFAULT,
  type VelocityCurve,
} from './midi-message';
import {
  ccSource,
  handlesMidiSource,
  loadMidiMappings,
  onMidiControl,
  SOURCE_BEND,
} from './midi-learn';
import { loadMidiActions, noteSource, onMidiButton, SOURCE_SUSTAIN } from './midi-actions';
import { loadLatencySettings, persistSettings } from './latency-calibration';
import { SustainPedal } from './sustain';
import { isModalOpen } from '../hooks/shortcut-space';

import { toast } from './toasts';
import { useUiStore } from './ui';

const SIXTEENTH = 0.25; // 1/16 en beats

/**
 * Rejillas de cuantización de la grabación MIDI, en beats. `off` deja los
 * inicios donde cayeron: hay flows que viven de que NO estén cuadrados.
 */
export const MIDI_QUANTIZE: { id: string; label: string; beats: number }[] = [
  { id: 'off', label: tr('Sin cuantizar', 'No quantize'), beats: 0 },
  { id: '1/32', label: '1/32', beats: 0.125 },
  { id: '1/16', label: '1/16', beats: 0.25 },
  { id: '1/8', label: '1/8', beats: 0.5 },
  { id: '1/4', label: tr('1/4 (negra)', '1/4 (quarter)'), beats: 1 },
];

/** Rejilla activa en beats (0 = sin cuantizar). */
function grid(): number {
  const id = useLiveInputStore.getState().quantize;
  return MIDI_QUANTIZE.find((q) => q.id === id)?.beats ?? SIXTEENTH;
}

/** Un controlador conectado. */
export interface MidiDeviceInfo {
  id: string;
  name: string;
  /** Lo apaga el usuario en Ajustes (se recuerda entre sesiones). */
  enabled: boolean;
}

export const useLiveInputStore = create<{
  /** Dispositivos MIDI de entrada ACTIVOS (los que están escuchando). */
  midiInputs: number;
  /** Todos los conectados, encendidos o no. */
  devices: MidiDeviceInfo[];
  /** Grabación MIDI armada. */
  armed: boolean;
  /** Las letras del teclado del PC tocan notas (Ctrl+T). */
  pcPiano: boolean;
  /** Notas sonando ahora mismo (indicador). */
  heldKeys: number;
  /** Notas que solo siguen sonando porque el pedal está pisado. */
  sustainedKeys: number;

  /** `performance.now()` del último mensaje que entró (LED de actividad). */
  lastMessageAt: number;
  /** Canal que se escucha: 0 = todos. */
  channel: number;
  /** Octavas de transposición de lo que entra (teclado del PC incluido). */
  octave: number;
  velocityCurve: VelocityCurve;
  /** Rejilla a la que se cuadran los inicios grabados (id de MIDI_QUANTIZE). */
  quantize: string;
  /** Semitonos que dobla la rueda de tono arriba del todo. */
  bendRange: number;
  /** Lo que dobla la rueda AHORA MISMO (indicador de Ajustes). */
  bendSemitones: number;
}>(() => ({

  midiInputs: 0,
  devices: [],
  armed: false,
  pcPiano: true,
  heldKeys: 0,
  sustainedKeys: 0,
  lastMessageAt: 0,

  channel: 0,
  octave: 0,
  velocityCurve: 'linear',
  quantize: '1/16',
  bendRange: BEND_RANGE_DEFAULT,
  bendSemitones: 0,
}));

/**
 * Nota MIDI por tecla del PC (fila Z = C4=60, fila Q = C5=72), por `e.code`:
 * la POSICIÓN física de la tecla, no el carácter que escribe. Con `e.key`,
 * Mayús cambiaba el carácter entre el keydown y el keyup («2» → «"») y la
 * nota se quedaba colgada (04-H7); y en AZERTY o QWERTZ el piano salía con
 * las teclas cambiadas de sitio.
 */
export const CODE_TO_NOTE: Readonly<Record<string, number>> = {
  KeyZ: 60, KeyS: 61, KeyX: 62, KeyD: 63, KeyC: 64, KeyV: 65, KeyG: 66, KeyB: 67, KeyH: 68, KeyN: 69, KeyJ: 70, KeyM: 71, Comma: 72,
  KeyQ: 72, Digit2: 73, KeyW: 74, Digit3: 75, KeyE: 76, KeyR: 77, Digit5: 78, KeyT: 79, Digit6: 80, KeyY: 81, Digit7: 82, KeyU: 83, KeyI: 84,
};

/** Lo que el piano del PC mira de un evento de teclado. */
export interface PcKeyEvent {
  code: string;
  repeat: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
}

/**
 * La nota (sin transponer) que debe sonar con este keydown, o null.
 *
 * - Escribiendo en un campo, con Ctrl/Alt/Cmd o con la tecla repetida, nada.
 * - **Si un editor ya usó la tecla** (`defaultPrevented`: la S de dividir y la
 *   M de silenciar de la Playlist, la B y la C del Piano Roll…), nada: antes
 *   sonaba un Do#4 al dividir un clip y, con el MIDI armado, entraba en el
 *   patrón (04-H6). Los editores registran su `keydown` antes que este, así
 *   que su `preventDefault` ya se ve aquí.
 * - **Con un diálogo modal delante** (`¿Guardar los cambios?`, Acerca de…),
 *   nada (04-H10): las letras no tocan el proyecto de detrás.
 */
export function pcKeyNote(e: PcKeyEvent, ctx: { typing: boolean; modal: boolean }): number | null {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return null;
  if (ctx.typing || ctx.modal) return null;
  return CODE_TO_NOTE[e.code] ?? null;
}

/** El id de la nota de una tecla: el mismo en keydown y keyup (por `code`). */
export function pcKeyId(code: string): string {
  return 'pc:' + code;
}

/**
 * ¿Hay un `<dialog>` modal abierto? La MISMA regla que los atajos globales
 * (`isModalOpen` de `hooks/shortcut-space.ts`): un piano y unos atajos que
 * discreparan sobre qué es «un modal delante» dejarían letras sonando detrás.
 */
export function modalOpen(doc: { querySelector?: (sel: string) => unknown } | undefined): boolean {
  const qs = doc?.querySelector;
  if (!qs) return false;
  return isModalOpen({ querySelector: (sel: string) => qs.call(doc, sel) });
}

interface HeldNote {
  key: number;
  velocity: number;
  startBeat: number;
  channelIndex: number;
}

const held = new Map<string, HeldNote>();
/** Pedal de sostenido (CC 64), por dispositivo y canal MIDI. */
const pedal = new SustainPedal();

let recorded: { key: number; velocity: number; start: number; duration: number }[] = [];
let recordChannelId: string | null = null;

function targetChannel(): { id: string; index: number } | null {
  const order = store.project.channelOrder;
  // El canal abierto puede haberse borrado o deshecho: con el id de más, el
  // teclado se quedaba mudo hasta elegir otro canal.
  const id = channelInUse(store.project, useUiStore.getState().pianoRollChannelId, order[order.length - 1]);
  if (!id) return null;
  const index = order.indexOf(id);
  return index >= 0 ? { id, index } : null;
}

/**
 * `atMs` es el sello del evento del navegador (`MIDIMessageEvent.timeStamp`,
 * la misma base que `performance.now()`). Con él la nota cae en el beat de
 * CUANDO la tocaste y no en el del último frame de medidores, que reparte
 * hasta 46 ms de error según dónde cayera el mensaje.
 */
function noteOn(source: string, key: number, velocity: number, atMs = performance.now()): void {
  if (held.has(source)) return;
  const ch = targetChannel();
  if (!ch) return;
  ensureAudioReady();
  // El motor identifica la voz de preview por canal Orbit + altura. Dos
  // entradas físicas pueden compartirla: registrar ambas no debe permitir que
  // el primer note-off corte la que todavía está pulsada.
  if (!hasHeldVoice(ch.index, key)) previewNote(ch.index, key, true);
  held.set(source, {
    key,
    velocity,
    startBeat: beatAt(atMs),
    channelIndex: ch.index,
  });
  useLiveInputStore.setState({ heldKeys: held.size });
  const st = useLiveInputStore.getState();
  if (st.armed && useUiStore.getState().playing) recordChannelId = ch.id;
}

function noteOff(source: string, atMs = performance.now()): void {
  const h = held.get(source);
  if (!h) return;
  held.delete(source);
  useLiveInputStore.setState({ heldKeys: held.size });
  if (!hasHeldVoice(h.channelIndex, h.key)) previewNote(h.channelIndex, h.key, false);

  if (useLiveInputStore.getState().armed && useUiStore.getState().playing) {
    push(h, beatAt(atMs));
  }
}

function hasHeldVoice(channelIndex: number, key: number): boolean {
  for (const h of held.values()) {
    if (h.channelIndex === channelIndex && h.key === key) return true;
  }
  return false;
}

/** Apunta una nota tocada, cerrada en `endBeat`. */
function push(h: HeldNote, endBeat: number): void {
  // Si el patrón dio la vuelta mientras sonaba, la duración sale negativa: se
  // recorta a la rejilla (o a una semicorchea sin ella) en vez de perder la
  // nota.
  const min = grid() || SIXTEENTH;
  const raw = endBeat - h.startBeat;
  recorded.push({
    key: h.key,
    velocity: h.velocity,
    start: h.startBeat,
    duration: raw > 0 ? Math.max(min, raw) : min,
  });
}

/**
 * Canal que tiene la rueda doblada ahora mismo, si hay alguno.
 *
 * Hace falta acordarse: al cambiar de canal con la rueda sujeta —o al soltar
 * todo— hay que RECENTRAR el que se deja atrás. Si no, ese canal se queda
 * desafinado a la espera, y la próxima vez que se toque sonará movido sin que
 * nada en pantalla lo explique.
 */
let bentChannel: number | null = null;
/** Id del canal doblado (el índice no basta para nombrar un destino). */
let bentChannelId: string | null = null;

// ── Volcado de la rueda al proyecto ─────────────────────────────────────────
//
// La rueda va por DOS caminos a la vez, y no es duplicar por gusto:
//
// - Al motor, directo y en cada mensaje. Es un gesto: entre mover la rueda y
//   oír el doblez no puede haber un frame, ni un despacho, ni un re-render.
// - Al proyecto, una vez por frame. Es lo que convierte el gesto en algo que
//   queda: la grabación de perillas lo recoge como un carril más y al parar
//   cae como curva. Antes de esto, grabar tocando guardaba las notas y no la
//   rueda.
//
// Sesenta despachos por segundo son sesenta pasos de undo si se dejan sueltos,
// así que van con `mergeKey`: un barrido entero de la rueda es UN paso.

let bendFlushHandle: number | null = null;
let bendPendiente: { channelId: string; semitones: number } | null = null;

function flushBend(): void {
  bendFlushHandle = null;
  const pendiente = bendPendiente;
  bendPendiente = null;
  if (!pendiente) return;
  const ref: ParamRef = { kind: 'channelMix', channelId: pendiente.channelId, param: 'bend' };
  const norm = paramValueNorm(pendiente.semitones, ref, store.project);
  const command = paramRefCommand(ref, norm, store.project);
  // null = el canal ya no existe (borrado con la rueda sujeta). El gesto se
  // queda sin destino; lo que no puede es reventar.
  if (!command) return;
  store.dispatch(command, {
    label: describeParamRef(ref, store.project),
    mergeKey: `bend:${pendiente.channelId}`,
  });
  // Después del despacho: el valor ya está en el proyecto y quien escuche
  // —la grabación de perillas— lo lee de ahí.
  touchParam(ref);
}

function scheduleBendFlush(): void {
  if (bendFlushHandle !== null) return;
  bendFlushHandle =
    typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(flushBend)
      : (setTimeout(flushBend, 16) as unknown as number);
}

/** Apunta la rueda para el próximo frame. */
function dumpBend(channelId: string, semitones: number): void {
  bendPendiente = { channelId, semitones };
  scheduleBendFlush();
}

/** Devuelve al centro el canal que estuviera doblado. */
function recenterBend(): void {
  if (bentChannel === null) return;
  engine.pitchBend(bentChannel, 0);
  // Soltar la rueda también se graba: sin esto, la curva quedaría colgada
  // arriba y la nota siguiente nacería doblada al reproducir.
  if (bentChannelId !== null) dumpBend(bentChannelId, 0);
  bentChannel = null;
  bentChannelId = null;
  useLiveInputStore.setState({ bendSemitones: 0 });
}

/** La rueda de tono se movió: dobla el canal que se está tocando. */
function applyPitchBend(value: number): void {
  const ch = targetChannel();
  const semitones = bendSemitones(value, useLiveInputStore.getState().bendRange);
  if (bentChannel !== null && bentChannel !== ch?.index) recenterBend();
  if (!ch) return;
  if (semitones === 0 && bentChannel === null) return;
  ensureAudioReady();
  engine.pitchBend(ch.index, semitones);
  dumpBend(ch.id, semitones);
  bentChannel = semitones === 0 ? null : ch.index;
  bentChannelId = semitones === 0 ? null : ch.id;
  useLiveInputStore.setState({ bendSemitones: semitones });
}

/** Suelta lo que esté pulsado (todo, o solo lo de un prefijo de fuente). */
function releaseAll(prefix = ''): void {
  // Un panic recentra también la rueda: soltarlo todo y dejar el canal
  // desafinado no es soltarlo todo.
  if (prefix === '') recenterBend();
  // El pedal se olvida ANTES: si no, sus notas retenidas se saltarían el
  // note-off de abajo y se quedarían sonando sin nadie que las suelte.
  if (prefix === '') pedal.clear();
  for (const source of [...held.keys()]) {
    if (prefix === '' || source.startsWith(prefix)) noteOff(source);
  }
  useLiveInputStore.setState({ sustainedKeys: pedal.holding });
}

/** Vuelca lo grabado al patrón activo, cuadrando los inicios a la rejilla. */

function commitRecording(): void {
  const notes = recorded;
  const channelId = recordChannelId;
  recorded = [];
  // El canal NO se olvida al volcar por vuelta: la pasada sigue viva y las
  // teclas que estén pulsadas tienen que caer en el mismo canal.
  if (held.size === 0) recordChannelId = null;
  if (notes.length === 0 || !channelId) return;

  // Con el id de un patrón borrado, el addNotes de abajo tiraría por el `must`
  // de core y la toma se perdería con una excepción.
  const patternId = patternInUse(store.project, useUiStore.getState().activePatternId);
  if (patternId === undefined || !store.project.channels[channelId]) return;
  const q = grid();
  const out: Note[] = notes.map((n) => ({
    id: newId(),
    key: n.key,
    start: Math.max(0, q > 0 ? Math.round(n.start / q) * q : n.start),
    duration: n.duration,
    velocity: n.velocity,
    pan: 0,
    slide: false,
  }));

  store.dispatch(
    { type: 'addNotes', patternId, channelId, notes: out },
    { label: tr(`Grabación MIDI (${out.length} notas)`, `MIDI recording (${out.length} notes)`) },
  );
}

/** Arma/desarma la grabación MIDI; al desarmar vuelca lo pendiente. */
export function toggleMidiArmed(): void {
  const next = !useLiveInputStore.getState().armed;
  useLiveInputStore.setState({ armed: next });
  if (!next) commitRecording();
}

// ── Ajustes de entrada (persistidos en settings.json) ───────────────────────

const SETTINGS_CHANNEL = 'midiInputChannel';
const SETTINGS_OCTAVE = 'midiInputOctave';
const SETTINGS_CURVE = 'midiInputVelocityCurve';
const SETTINGS_DISABLED = 'midiInputDisabled';
const SETTINGS_QUANTIZE = 'midiRecordQuantize';
const SETTINGS_BEND_RANGE = 'midiBendRange';
const SETTINGS_PC_PIANO = 'pcPiano';

/** Ids de dispositivo que el usuario apagó (se recuerdan entre sesiones). */
let disabledIds = new Set<string>();

/** Canal MIDI que se escucha (0 = todos). */
export function setMidiChannel(channel: number): void {
  const value = Math.min(16, Math.max(0, Math.round(channel)));
  // Lo que ya está pulsado se suelta ANTES de cambiar el filtro: su note-off
  // llega con el canal viejo y, con el nuevo puesto, `channelMatches` lo
  // descartaría — la nota se quedaría sonando sin nadie que la suelte. Mismo
  // motivo que en `setMidiOctave`.
  releaseAll();
  useLiveInputStore.setState({ channel: value });
  persistSettings({ [SETTINGS_CHANNEL]: value });
}

/** Transposición en octavas de lo que entra. */
export function setMidiOctave(octave: number): void {
  const value = Math.min(4, Math.max(-4, Math.round(octave)));
  // Lo que ya está pulsado se suelta: si no, su note-off llegaría con la
  // transposición NUEVA y la nota vieja se quedaría sonando sola.
  releaseAll();
  useLiveInputStore.setState({ octave: value });
  persistSettings({ [SETTINGS_OCTAVE]: value });
}

export function setMidiVelocityCurve(curve: VelocityCurve): void {
  useLiveInputStore.setState({ velocityCurve: curve });
  persistSettings({ [SETTINGS_CURVE]: curve });
}

/** Que las letras del teclado del PC toquen notas, o que se queden para los atajos. */
export function setPcPiano(on: boolean): void {
  if (!on) releaseAll('pc:');
  useLiveInputStore.setState({ pcPiano: on });
  persistSettings({ [SETTINGS_PC_PIANO]: on });
}

/** El interruptor con aviso: nada más en pantalla dice que las letras han cambiado de papel. */
export function togglePcPiano(): void {
  const on = !useLiveInputStore.getState().pcPiano;
  setPcPiano(on);
  toast({
    text: on
      ? tr('El teclado del PC vuelve a tocar notas: filas Z y Q (Ctrl+T)', 'The computer keyboard plays notes again: Z and Q rows (Ctrl+T)')
      : tr('El teclado del PC ya no toca notas (Ctrl+T)', 'The computer keyboard no longer plays notes (Ctrl+T)'),
    dedupeKey: 'pc-piano',
  });
}

/** Rejilla de la grabación MIDI (un id de `MIDI_QUANTIZE`). */
export function setMidiQuantize(id: string): void {
  if (!MIDI_QUANTIZE.some((q) => q.id === id)) return;
  useLiveInputStore.setState({ quantize: id });
  persistSettings({ [SETTINGS_QUANTIZE]: id });
}

/** Semitonos que dobla la rueda de tono arriba del todo. */
export function setMidiBendRange(semitones: number): void {
  if (!isBendRange(semitones)) return;
  // Cambiar el rango con la rueda sujeta dejaría el canal doblado la cantidad
  // vieja hasta el mensaje siguiente: se recentra y que la rueda lo diga otra
  // vez con el rango nuevo.
  recenterBend();
  useLiveInputStore.setState({ bendRange: semitones });
  persistSettings({ [SETTINGS_BEND_RANGE]: semitones });
}

/** Prefijo de fuente de un dispositivo (para soltar solo lo suyo). */
function sourcePrefix(deviceId: string): string {
  // La longitud hace inequívoco el límite aunque el id contenga ':' o números.
  return `midi:${deviceId.length}:${deviceId}:`;
}

function midiChannelPrefix(deviceId: string, channel: number): string {
  return `${sourcePrefix(deviceId)}${channel}:`;
}

/** Desconectar/apagar el aparato olvida los 16 pedales, incluso sin notas. */
function releaseMidiDevice(deviceId: string): void {
  for (let channel = 1; channel <= 16; channel++) {
    for (const source of pedal.forgetDevice(midiChannelPrefix(deviceId, channel))) noteOff(source);
  }
  releaseAll(sourcePrefix(deviceId));
}

/** Enciende o apaga un controlador concreto. */
export function setMidiDeviceEnabled(id: string, enabled: boolean): void {
  if (enabled) disabledIds.delete(id);
  else disabledIds.add(id);
  persistSettings({ [SETTINGS_DISABLED]: [...disabledIds] });
  // Apagar un teclado con el pedal pisado dejaba sus notas sonando: nadie iba
  // a mandar ya el CC 64 con valor 0.
  releaseMidiDevice(id);
  reattach?.();

}

async function loadSettings(): Promise<void> {
  const raw = (await window.orbit?.settings.get().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (!raw) return;
  const patch: Partial<{
    channel: number;
    octave: number;
    velocityCurve: VelocityCurve;
    quantize: string;
    bendRange: number;
    pcPiano: boolean;
  }> = {};

  const channel = raw[SETTINGS_CHANNEL];
  if (typeof channel === 'number') patch.channel = Math.min(16, Math.max(0, Math.round(channel)));
  const octave = raw[SETTINGS_OCTAVE];
  if (typeof octave === 'number') patch.octave = Math.min(4, Math.max(-4, Math.round(octave)));
  const curve = raw[SETTINGS_CURVE];
  if (isVelocityCurve(curve)) patch.velocityCurve = curve;
  const quantize = raw[SETTINGS_QUANTIZE];
  if (typeof quantize === 'string' && MIDI_QUANTIZE.some((q) => q.id === quantize)) {
    patch.quantize = quantize;
  }

  const bendRange = raw[SETTINGS_BEND_RANGE];
  if (isBendRange(bendRange)) patch.bendRange = bendRange;
  if (raw[SETTINGS_PC_PIANO] === false) patch.pcPiano = false;

  const disabled = raw[SETTINGS_DISABLED];
  if (Array.isArray(disabled)) {
    disabledIds = new Set(disabled.filter((v): v is string => typeof v === 'string'));
  }
  if (Object.keys(patch).length > 0) useLiveInputStore.setState(patch);
  // Los ajustes llegan por IPC, o sea DESPUÉS de haberse repartido los
  // manejadores: hay que repartirlos otra vez con la lista de apagados puesta.
  reattach?.();
}

// Gancho de QA solo-dev: inspeccionar el estado de entrada en vivo desde CDP.
const env = (import.meta as { env?: { DEV?: boolean } }).env;
if (env?.DEV === true && typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>)['__orbitLive'] = useLiveInputStore;
  (window as unknown as Record<string, unknown>)['__orbitLiveDebug'] = () => ({
    held: held.size,
    recorded: recorded.length,
    recordChannelId,
  });
}

let wired = false;
/** Vuelve a repartir los manejadores (al cambiar qué está encendido). */
let reattach: (() => void) | null = null;
/**
 * Dispositivos que tenían manejador repartido en el reparto ANTERIOR. Sirve
 * para detectar los que desaparecieron entre dos repartos (ver `attach`).
 */
let attachedIds = new Set<string>();

export function initLiveInput(): void {
  if (wired || typeof window === 'undefined') return;
  wired = true;

  useUiStore.subscribe((s, prev) => {
    if (!useLiveInputStore.getState().armed) return;
    // Al parar el transporte, se vuelca lo tocado. Y las teclas que sigan
    // pulsadas se cierran EN el beat donde paró, como en el cruce de vuelta:
    // sin eso, su note-off llegaría con la grabación ya volcada y la nota se
    // perdería (la dejas apretada, das Stop, y esa nota no existe).
    if (prev.playing && !s.playing) {
      for (const h of held.values()) {
        push(h, prev.positionBeats);
        h.startBeat = s.positionBeats;
      }
      commitRecording();
      return;
    }
    /*
     * Y al CERRAR LA VUELTA también, sin parar: grabando sobre un patrón en
     * loop, lo tocado en la pasada tiene que aparecer ya para la siguiente
     * (overdub). Antes había que parar para ver una sola nota.
     *
     * Las teclas que sigan pulsadas se cierran EN el final de la vuelta y
     * vuelven a abrirse en el principio de la siguiente: si no, su note-off
     * llegaría con un inicio de la vuelta anterior y la nota caería en un
     * sitio absurdo (o con duración negativa).
     */
    if (s.playing && prev.playing && s.positionBeats < prev.positionBeats - 1e-6) {
      for (const h of held.values()) {
        push(h, prev.positionBeats);
        h.startBeat = s.positionBeats;
      }
      commitRecording();
    }
  });

  // ── Teclado del PC ──
  const typing = (): boolean => {
    const el = document.activeElement;
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el as HTMLElement).isContentEditable;
  };
  window.addEventListener('keydown', (e) => {
    if (CODE_TO_NOTE[e.code] === undefined || !useLiveInputStore.getState().pcPiano) return;
    const base = pcKeyNote(e, { typing: typing(), modal: modalOpen(document) });
    if (base === null) return;
    const note = transposeKey(base, useLiveInputStore.getState().octave);
    if (note === null) return;
    noteOn(pcKeyId(e.code), note, 0.8, e.timeStamp);
  });
  // Soltar no mira nada más: una nota que sonó tiene que callarse siempre.
  window.addEventListener('keyup', (e) => {
    if (CODE_TO_NOTE[e.code] === undefined) return;
    noteOff(pcKeyId(e.code), e.timeStamp);
  });

  window.addEventListener('blur', () => releaseAll());

  void loadSettings();
  void loadMidiMappings();
  void loadMidiActions();
  // El retardo calibrado vive con el resto de ajustes de entrada, pero en su
  // propio módulo (`latency-calibration.ts`) para que la correlación siga
  // siendo puro y testeable sin arrastrar MIDI.
  void loadLatencySettings();

  // ── Web MIDI ──
  const nav = navigator as Navigator & {
    requestMIDIAccess?: (opts?: { sysex?: boolean }) => Promise<MIDIAccess>;
  };
  if (!nav.requestMIDIAccess) return;
  void nav
    .requestMIDIAccess()
    .then((access) => {
      const attach = () => {
        const devices: MidiDeviceInfo[] = [];
        const present = new Set<string>();
        for (const input of access.inputs.values()) {
          const id = input.id;
          present.add(id);
          const enabled = !disabledIds.has(id);
          devices.push({ id, name: input.name ?? tr('Controlador MIDI', 'MIDI controller'), enabled });
          // Apagado = sin manejador. No basta con filtrar dentro: apagar un
          // controlador tiene que dejarlo mudo del todo, LED de actividad
          // incluido.
          input.onmidimessage = enabled ? (e: MIDIMessageEvent) => handleMidi(id, e) : null;
        }
        // Los que estaban y ya no: el cable se fue (o el sistema los quitó).
        // Sus notas no las va a soltar nadie más —ya no hay note-off posible—
        // así que se liberan aquí, con su pedal incluido, igual que hace
        // `setMidiDeviceEnabled` al apagar uno a mano.
        for (const id of attachedIds) {
          if (present.has(id)) continue;
          releaseMidiDevice(id);
        }
        attachedIds = present;
        useLiveInputStore.setState({
          devices,
          midiInputs: devices.filter((d) => d.enabled).length,
        });
      };
      reattach = attach;
      attach();
      access.onstatechange = attach;
    })
    .catch(() => {
      // sin permiso o sin soporte: el teclado del PC sigue funcionando
    });
}

/** Un mensaje de un controlador encendido. */
function handleMidi(deviceId: string, e: MIDIMessageEvent): void {
  const data = e.data;
  if (!data) return;
  const msg = parseMidiMessage(data);
  if (!msg) return;
  const st = useLiveInputStore.getState();
  if (!channelMatches(msg.channel, st.channel)) return;
  useLiveInputStore.setState({ lastMessageAt: performance.now() });

  // La fuente lleva dispositivo, canal MIDI y tecla SIN transponer: el note-off
  // encuentra su nota aunque la octava haya cambiado con la tecla pulsada, y
  // encuentra su nota también al escuchar todos los canales del mismo teclado.
  const channelSource = midiChannelPrefix(deviceId, msg.channel);
  switch (msg.kind) {
    case 'noteOn': {
      if (onMidiButton(noteSource(msg.key), true)) break;
      const key = transposeKey(msg.key, st.octave);
      if (key === null) return;
      const source = channelSource + msg.key;
      // Repicar una tecla que el pedal retiene: hay que soltarla antes, o el
      // note-on se ignora (esa fuente ya suena) y la nota nueva no ataca.
      if (pedal.takeRetrigger(source)) noteOff(source, e.timeStamp);
      noteOn(source, key, applyVelocityCurve(msg.velocity, st.velocityCurve), e.timeStamp);
      useLiveInputStore.setState({ sustainedKeys: pedal.holding });
      break;
    }
    case 'noteOff': {
      const source = channelSource + msg.key;
      onMidiButton(noteSource(msg.key), false);
      if (held.has(source) && pedal.holdNoteOff(channelSource, source)) {
        useLiveInputStore.setState({ sustainedKeys: pedal.holding });
      } else {
        noteOff(source, e.timeStamp);
      }
      break;
    }

    case 'sustain':
      if (onMidiButton(SOURCE_SUSTAIN, msg.down)) break;
      if (msg.down) {
        pedal.press(channelSource);
      } else {
        for (const source of pedal.release(channelSource)) noteOff(source, e.timeStamp);
      }
      useLiveInputStore.setState({ sustainedKeys: pedal.holding });
      break;
    case 'allNotesOff':
      // CC120/123 pertenece a SU canal; los otros canales siguen tocando.
      for (const source of pedal.forgetDevice(channelSource)) noteOff(source, e.timeStamp);
      releaseAll(channelSource);
      break;
    case 'cc':
      if (!onMidiButton(ccSource(msg.controller), msg.value >= 0.5)) onMidiControl(ccSource(msg.controller), msg.value);
      break;
    case 'pitchBend':
      // La rueda dobla el TONO del canal que se está tocando. Salvo que
      // alguien la haya atado a un destino con MIDI learn: entonces manda el
      // destino, porque atarla ahí fue una decisión. Hacer las dos cosas sería
      // un mando que mueve algo y además desafina.
      if (handlesMidiSource(SOURCE_BEND)) onMidiControl(SOURCE_BEND, (msg.value + 1) / 2);
      else applyPitchBend(msg.value);
      break;
    default:
      break;
  }
}
