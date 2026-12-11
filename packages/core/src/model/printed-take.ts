/**
 * Efectos de entrada y tomas impresas (v3.20): las reglas del MODELO.
 *
 * Contrato en `docs/AUTOTUNE.md` §3.1. Lo que va en `MixerTrack.inputSlots` se
 * aplica a la voz ANTES de grabarla (la toma sale «impresa», como se oyó en el
 * monitor); lo que va en `slots` (los inserts) se aplica al reproducir. Cada toma
 * grabada así guarda la cruda en `Project.printedTakes`, por id de clip.
 *
 * Aquí está lo que comparten todos los que leen el proyecto sin hacer sonido:
 *
 * - recorrer TODOS los efectos de una pista, inserts y entrada (`trackEffects`),
 *   para que quien busca «el Autotune de la pista» no se deje la mitad;
 * - leer y sanear el pool de tomas impresas, con la misma poda que `vocalTunes`;
 * - qué samples nombra una toma (`printedTakeSampleIds`), para el recuento de
 *   samples del motor y la recolección de memoria.
 *
 * Módulo puro: sin DOM, sin motor, sin mutar lo que recibe (salvo el saneo).
 */

import { entityProblem } from './entity-schema';
import { nullPool } from './entity-id';
import { INPUT_SLOTS, type Clip, type EffectSlot, type Id, type MixerTrack, type PrintedTake, type Project } from './types';

/** Dónde vive un efecto dentro de una pista: inserts (`slots`) o entrada (`inputSlots`). */
export type EffectChain = 'insert' | 'input';

/** Un efecto de una pista con su sitio. */
export interface TrackEffect {
  chain: EffectChain;
  slotIndex: number;
  slot: EffectSlot;
}

/**
 * Todos los efectos de una pista, primero los inserts y después la entrada, con
 * su sitio. Es lo que debe usar quien busca un efecto «en la pista» (seguir la
 * tonalidad, ¿hay un Autotune?, ¿la pista está en uso?): recorrer solo `slots`
 * se deja fuera el Autotune que se movió a la entrada para grabar con él.
 */
export function trackEffects(track: Pick<MixerTrack, 'slots' | 'inputSlots'>): TrackEffect[] {
  const out: TrackEffect[] = [];
  track.slots.forEach((slot, slotIndex) => {
    if (slot) out.push({ chain: 'insert', slotIndex, slot });
  });
  (track.inputSlots ?? []).forEach((slot, slotIndex) => {
    if (slot) out.push({ chain: 'input', slotIndex, slot });
  });
  return out;
}

/** ¿Tiene la pista algún efecto de entrada (encendido o no)? */
export function hasInputEffects(track: Pick<MixerTrack, 'inputSlots'>): boolean {
  return (track.inputSlots ?? []).some((slot) => slot !== null);
}

/**
 * ¿La entrada de la pista IMPRIME algo? Solo cuentan los efectos encendidos: con
 * todos apagados la toma impresa sería igual a la cruda, y el motor no la manda.
 * Es lo que la UI usa para la insignia «IMPRESO».
 */
export function printsInput(track: Pick<MixerTrack, 'inputSlots'>): boolean {
  return (track.inputSlots ?? []).some((slot) => slot !== null && slot.enabled);
}

/** Primer hueco libre de una cadena, o -1. */
export function firstFreeSlot(slots: readonly (EffectSlot | null)[] | undefined, length: number): number {
  for (let i = 0; i < length; i++) {
    if ((slots?.[i] ?? null) === null) return i;
  }
  return -1;
}

/** Los slots de entrada de longitud fija, rellenando lo que falte con huecos. */
export function normalizeInputSlots(slots: readonly (EffectSlot | null)[]): (EffectSlot | null)[] {
  return Array.from({ length: INPUT_SLOTS }, (_, i) => slots[i] ?? null);
}

/** La toma impresa de un clip, si la tiene. Lectura PROPIA del pool. */
export function printedTakeOf(project: Pick<Project, 'printedTakes'>, clipId: Id): PrintedTake | undefined {
  const pool = project.printedTakes;
  if (!pool || !Object.prototype.hasOwnProperty.call(pool, clipId)) return undefined;
  return pool[clipId];
}

/**
 * Qué toma suena en un clip con toma impresa: `printed`, `raw`, o `other` si el
 * clip ya suena otro sample (se afinó, se normalizó…) y ninguna de las dos es la
 * que se oye.
 */
export function printedTakeState(take: PrintedTake, clip: Pick<Clip, 'sampleId'>): 'raw' | 'printed' | 'other' {
  if (clip.sampleId === take.printedSampleId) return 'printed';
  if (clip.sampleId === take.rawSampleId) return 'raw';
  return 'other';
}

/**
 * Los samples que nombra el pool de tomas impresas: las dos de cada toma. Lo
 * usa el recuento de samples (`countSampleRefs` del motor) para que la toma que
 * NO suena —la cruda mientras suena la impresa, o al revés— no se suelte de
 * memoria ni se desregistre: volver a ella es un clic.
 */
export function printedTakeSampleIds(project: Pick<Project, 'printedTakes'>): Id[] {
  const ids: Id[] = [];
  for (const take of Object.values(project.printedTakes ?? {})) {
    if (!take) continue;
    if (take.rawSampleId) ids.push(take.rawSampleId);
    if (take.printedSampleId && take.printedSampleId !== take.rawSampleId) ids.push(take.printedSampleId);
  }
  return ids;
}

/**
 * Saneo al abrir un `.orbit` (lo llama `parseProject`), con las mismas reglas que
 * `normalizeProjectVocalTune`:
 *
 * - Una toma mal formada se cae ella sola; una cuyo clip ya no existe se poda, y
 *   también una a la que le falta cualquiera de sus dos samples (sin la cruda no
 *   hay a qué volver; sin la impresa, la toma ya no es impresa). La clave del pool
 *   manda sobre `clipId`.
 * - Un pool vacío se quita: ausente = nunca se grabó impreso.
 * - `inputSlots` de una pista con otra longitud (un archivo tocado a mano o de una
 *   versión futura) se recorta o se rellena a `INPUT_SLOTS`: el motor y los
 *   comandos indexan por posición.
 *
 * Va DESPUÉS de adoptar los pools y de rellenar `clips`/`samples`.
 */
export function normalizeProjectPrintedTakes(project: Partial<Project>): void {
  for (const track of project.mixer ?? []) {
    if (track.inputSlots !== undefined && track.inputSlots.length !== INPUT_SLOTS) {
      track.inputSlots = normalizeInputSlots(track.inputSlots);
    }
  }
  const raw = project.printedTakes as Record<string, unknown> | undefined;
  if (raw === undefined) return;
  const clean = nullPool<PrintedTake>();
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    for (const [clipId, value] of Object.entries(raw)) {
      if (entityProblem(value, 'printedTake', `printedTakes.${clipId}`) !== null) continue;
      if (project.clips?.[clipId] === undefined) continue;
      const take = value as PrintedTake;
      if (project.samples?.[take.rawSampleId] === undefined) continue;
      if (project.samples?.[take.printedSampleId] === undefined) continue;
      if (take.clipId !== clipId) take.clipId = clipId;
      clean[clipId] = take;
    }
  }
  if (Object.keys(clean).length > 0) project.printedTakes = clean;
  else delete project.printedTakes;
}
