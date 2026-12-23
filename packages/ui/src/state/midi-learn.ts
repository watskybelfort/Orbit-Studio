/**
 * MIDI learn: atar un mando físico a CUALQUIER parámetro del proyecto.
 *
 * Clic derecho en la perilla → "Aprender MIDI" → mueves el mando del
 * controlador y quedan casados. A partir de ahí ese mando escribe el destino
 * por el bus de comandos (`paramRefCommand`), así que tiene undo y viaja a la
 * sala como cualquier otro cambio.
 *
 * **El mapa va por mando, no por dispositivo.** La clave es `cc:74`, no
 * "cc 74 del teclado tal": desenchufar el controlador y volver a enchufarlo en
 * otro puerto USB le cambia el id, y perder todos los mapeos por eso sería
 * absurdo. Qué dispositivos entran ya lo decide `live-input.ts` (se apagan uno
 * a uno) y qué canal se escucha también.
 *
 * Los mensajes de un mando llegan a ~1 kHz. Despachar un comando por mensaje
 * ahogaría al motor recompilando el proyecto, así que se guarda el ÚLTIMO
 * valor de cada origen y se vuelca una vez por frame.
 */

import {
  describeParamRef,
  liveRef,
  paramRefCommand,
  paramRefKey,
  paramSpecOf,
  tr,
  type Id,
  type ParamRef,
  type Project,
} from '@orbit/core';

import { create } from 'zustand';
import { store } from './app';
import { touchParam } from './param-touch';

/** Un mando atado a un destino. */
export interface MidiMapping {
  /** Origen: `cc:<0..127>` o `bend`. */
  source: string;
  ref: ParamRef;
  /** El proyecto del que es `ref.slotId`: en él, el mando es de ESE efecto (ver `midiTarget`). */
  projectId?: Id;
}

export const SOURCE_BEND = 'bend';

/** Clave de origen de un control continuo. */
export function ccSource(controller: number): string {
  return 'cc:' + Math.round(controller);
}

/** Nombre legible de un origen ("CC 74", "Rueda de modulación"…). */
export function midiSourceLabel(source: string): string {
  if (source === SOURCE_BEND) return tr('Rueda de tono', 'Pitch wheel');
  if (source === 'cc:1') return tr('Rueda de modulación', 'Mod wheel');
  if (source === 'cc:11') return tr('Pedal de expresión', 'Expression pedal');
  const cc = source.startsWith('cc:') ? source.slice(3) : null;
  return cc === null ? source : 'CC ' + cc;
}

/** ¿Esto que salió de settings.json es un ParamRef de verdad? */
function isParamRef(value: unknown): value is ParamRef {
  if (typeof value !== 'object' || value === null) return false;
  const ref = value as Record<string, unknown>;
  if (ref['slotId'] !== undefined && typeof ref['slotId'] !== 'string') return false;
  switch (ref['kind']) {
    case 'channel':
    case 'channelMix':
      return typeof ref['channelId'] === 'string' && typeof ref['param'] === 'string';
    case 'mixer':
      return typeof ref['trackIndex'] === 'number' && typeof ref['param'] === 'string';
    case 'effect':
      return (
        typeof ref['trackIndex'] === 'number' &&
        typeof ref['slotIndex'] === 'number' &&
        typeof ref['param'] === 'string'
      );
    case 'channelFx':
      return (
        typeof ref['channelId'] === 'string' &&
        typeof ref['slotIndex'] === 'number' &&
        typeof ref['param'] === 'string'
      );
    case 'transport':
      return ref['param'] === 'tempo' || ref['param'] === 'swing';
    default:
      return false;
  }
}

/**
 * Lee la tabla de mapeos de settings.json descartando lo que no cuadre. El
 * archivo lo puede haber tocado cualquiera y un mapeo roto no puede impedir
 * que carguen los demás.
 */
export function parseMidiMappings(raw: unknown): MidiMapping[] {
  if (!Array.isArray(raw)) return [];
  const out: MidiMapping[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const m = item as Record<string, unknown>;
    const source = m['source'];
    if (typeof source !== 'string' || source === '') continue;
    if (!(source === SOURCE_BEND || /^cc:(?:\d|[1-9]\d|1[01]\d|12[0-7])$/.test(source))) continue;
    if (!isParamRef(m['ref'])) continue;
    // Un origen, un destino: si el archivo trae dos, manda el último escrito.
    if (seen.has(source)) {
      const at = out.findIndex((x) => x.source === source);
      if (at >= 0) out.splice(at, 1);
    }
    seen.add(source);
    const projectId = m['projectId'];
    out.push({ source, ref: m['ref'], ...(typeof projectId === 'string' ? { projectId } : null) });
  }
  return out;
}

/**
 * A qué mueve este mando en `project`, o null si a nada.
 *
 * Los mandos viven en los ajustes y valen en todos los proyectos. En aquel en el
 * que se aprendió, el mando es del efecto: lo sigue si se mueve, y sin él no mueve
 * nada. En los demás ese efecto no existe y vale el hueco: «el primer efecto del
 * Master», sea cual sea.
 */
export function midiTarget({ ref, projectId }: MidiMapping, project: Project): ParamRef | null {
  const live = liveRef(ref, project);
  if (live !== null || projectId === project.id || !('slotId' in ref)) return live;
  return liveRef({ ...ref, slotId: undefined }, project);
}

/**
 * El mando con el efecto que tiene ahora en `project`. Los aprendidos antes de la
 * v4 solo saben el hueco: se quedan con el efecto del primer proyecto que tenga
 * ahí uno con ese parámetro. El que ya lo sabe, o no lo encuentra, vuelve igual.
 */
function anchored(mapping: MidiMapping, project: Project): MidiMapping {
  if (mapping.projectId !== undefined) return mapping;
  const ref = midiTarget(mapping, project);
  if (!ref || !('slotId' in ref) || !paramSpecOf(ref, project)) return mapping;
  return { source: mapping.source, ref, projectId: project.id };
}

interface MidiLearnState {
  /** Mapeos por origen. */
  mappings: Record<string, MidiMapping>;
  /** Destino esperando a que muevas un mando (null = no estamos aprendiendo). */
  learning: ParamRef | null;
  /** Último origen que se movió: el rótulo del panel y del aviso de aprender. */
  lastSource: string | null;
}

export const useMidiLearnStore = create<MidiLearnState>(() => ({
  mappings: {},
  learning: null,
  lastSource: null,
}));

const SETTINGS_KEY = 'midiMappings';

function persistMappings(): void {
  const list = Object.values(useMidiLearnStore.getState().mappings);
  void window.orbit?.settings.set({ [SETTINGS_KEY]: list }).catch(() => {
    // Sin puente de escritorio los mapeos valen para esta sesión.
  });
}

/** Pone a cada mando su efecto en el proyecto abierto, y lo guarda si cambió alguno. */
function anchorMappings(): void {
  const { mappings } = useMidiLearnStore.getState();
  const next = Object.fromEntries(Object.entries(mappings).map(([source, m]) => [source, anchored(m, store.project)]));
  if (Object.keys(mappings).every((source) => next[source] === mappings[source])) return;
  useMidiLearnStore.setState({ mappings: next });
  persistMappings();
}

let seenEpoch = store.historyEpoch;
store.subscribe(() => {
  if (store.historyEpoch === seenEpoch) return;
  seenEpoch = store.historyEpoch;
  anchorMappings();
});

/** Carga los mapeos guardados (lo llama `initLiveInput`). */
export async function loadMidiMappings(): Promise<void> {
  const raw = (await window.orbit?.settings.get().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (!raw) return;
  const list = parseMidiMappings(raw[SETTINGS_KEY]);
  if (list.length === 0) return;
  const mappings: Record<string, MidiMapping> = {};
  for (const m of list) mappings[m.source] = m;
  useMidiLearnStore.setState({ mappings });
  anchorMappings();
}

/** Empieza a aprender: el siguiente mando que se mueva se queda con `ref`. */
export function startMidiLearn(ref: ParamRef): void {
  useMidiLearnStore.setState({ learning: liveRef(ref, store.project) ?? ref });
}

/** ¿Es ESTE destino el que está esperando a que muevas un mando? */
export function isLearning(ref: ParamRef, learning: ParamRef | null, project: Project): boolean {
  return learning !== null && paramRefKey(learning, project) === paramRefKey(ref, project);
}

/**
 * ¿Se va a comer `onMidiControl` los mensajes de este mando?
 *
 * Lo pregunta la rueda de tono, que tiene dos vidas: de fábrica dobla el tono
 * del canal, pero si alguien la ATÓ a un destino con MIDI learn manda el
 * destino — atarla ahí fue una decisión, y hacer las dos cosas a la vez sería
 * un mando que mueve algo y además desafina.
 */
export function handlesMidiSource(source: string): boolean {
  const { learning, mappings } = useMidiLearnStore.getState();
  return learning !== null || mappings[source] !== undefined;
}


export function cancelMidiLearn(): void {
  useMidiLearnStore.setState({ learning: null });
}

/** Quita el mapeo de un origen. */
export function removeMidiMapping(source: string): void {
  const mappings = { ...useMidiLearnStore.getState().mappings };
  delete mappings[source];
  useMidiLearnStore.setState({ mappings });
  persistMappings();
}

/** Mapeo que apunta a este destino, si lo hay (para el menú de la perilla). */
export function midiMappingFor(
  ref: ParamRef,
  mappings: Record<string, MidiMapping>,
  project: Project,
): MidiMapping | null {
  const key = paramRefKey(ref, project);
  for (const m of Object.values(mappings)) {
    const target = midiTarget(m, project);
    if (target && paramRefKey(target, project) === key) return m;
  }
  return null;
}

// ── Volcado por frame ───────────────────────────────────────────────────────

/** El destino y la sesión pertenecen al mensaje, no al próximo frame. */
const pending = new Map<string, { value: number; mapping: MidiMapping; epoch: number }>();
const mappingIds = new WeakMap<MidiMapping, number>();
let nextMappingId = 0;
let flushHandle: number | null = null;

function mappingMergeKey(mapping: MidiMapping): string {
  let id = mappingIds.get(mapping);
  if (id === undefined) { id = ++nextMappingId; mappingIds.set(mapping, id); }
  // Reaprender incluso el mismo destino empieza otro gesto de undo.
  return `midi:${mapping.source}:${paramRefKey(mapping.ref)}:${id}`;
}

function flush(): void {
  flushHandle = null;
  const frame = [...pending];
  pending.clear();
  for (const [source, { value, mapping, epoch }] of frame) {
    // Reasignar, quitar o cargar mapeos invalida los mensajes anteriores.
    // El epoch cubre sustituir un proyecto incluso conservando su mismo id.
    if (epoch !== store.historyEpoch || useMidiLearnStore.getState().mappings[source] !== mapping) continue;
    const target = midiTarget(mapping, store.project);
    const command = target && paramRefCommand(target, value, store.project);
    // null = el destino ya no existe (efecto quitado, canal borrado). El mapeo
    // se queda por si vuelve; lo que no puede es reventar aquí.
    if (!command) continue;
    store.dispatch(command, {
      label: describeParamRef(target, store.project),
      // Un barrido del mando entero es UN paso de undo, no doscientos.
      mergeKey: mappingMergeKey(mapping),
    });
    // La captura lee el valor ya aplicado, igual que una perilla de la UI.
    touchParam(target);
  }
}

function scheduleFlush(): void {
  if (flushHandle !== null) return;
  flushHandle =
    typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(flush)
      : (setTimeout(flush, 16) as unknown as number);
}

/**
 * Un mando continuo se movió. Si estamos aprendiendo, se casa con el destino
 * en vuelo; si no, escribe el suyo (una vez por frame).
 */
export function onMidiControl(source: string, value: number): void {
  useMidiLearnStore.setState({ lastSource: source });
  const { learning, mappings } = useMidiLearnStore.getState();
  if (learning) {
    const next = { ...mappings, [source]: anchored({ source, ref: learning }, store.project) };
    useMidiLearnStore.setState({ mappings: next, learning: null });
    persistMappings();
    return;
  }
  const mapping = mappings[source];
  if (!mapping) return;
  pending.set(source, { value: Math.min(1, Math.max(0, value)), mapping, epoch: store.historyEpoch });
  scheduleFlush();
}
