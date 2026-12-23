/**
 * Lógica pura de las herramientas de la toolbar del Piano Roll que NO vienen
 * ya hechas de `@orbit/core` (arpegiar, strum, humanizar y chop sí: viven en
 * `note-tools.ts` de core, con sus propios tests — esto es lo que queda).
 *
 * Lo usa `PianoRoll.tsx`: allí queda el cableado (leer el estado, despachar) y
 * la regla vive aquí, probada sin canvas ni React delante — que es la
 * convención de tests de `packages/ui` escrita en CLAUDE.md.
 */

import type { Note, NotePatch } from '@orbit/core';

/**
 * A qué notas afecta un botón de herramienta: la selección viva, o TODAS si
 * no hay selección (o si la que hay ya no corresponde a ninguna nota).
 *
 * La poda contra notas vivas importa: tras deshacer una herramienta, `selection`
 * puede seguir llena de ids que ya no existen. Sin ella, "Cuantizar" con esa
 * selección fantasma sería un botón que no hace nada y no lo dice — parece que
 * Orbit no respondió, no que la selección estaba vacía de verdad.
 */
export function affectedNoteIds(
  notes: readonly Note[],
  selection: ReadonlySet<string>,
): string[] {
  if (selection.size > 0) {
    const alive = notes.filter((n) => selection.has(n.id)).map((n) => n.id);
    if (alive.length > 0) return alive;
  }
  return notes.map((n) => n.id);
}

/**
 * A qué notas afecta un gesto sobre una: a las elegidas si es de ellas y, si no,
 * solo a esa.
 */
export function grabbedNotes(notes: readonly Note[], selection: ReadonlySet<string>, hit: Note): Note[] {
  return selection.has(hit.id) ? notes.filter((n) => selection.has(n.id)) : [hit];
}

/** Los parches de "Cuantizar": cada inicio afectado, redondeado a la rejilla. */
export function quantizePatches(
  notes: readonly Note[],
  ids: ReadonlySet<string>,
  snapStep: number,
): NotePatch[] {
  return notes
    .filter((n) => ids.has(n.id))
    .map((n) => ({ id: n.id, start: Math.round(n.start / snapStep) * snapStep }));
}

/**
 * Los parches de "Transponer": cada altura afectada, movida `semis` semitonos
 * y recortada al rango MIDI de la rejilla (nunca se sale por arriba o abajo).
 */
export function transposePatches(
  notes: readonly Note[],
  ids: ReadonlySet<string>,
  semis: number,
  maxKey: number,
): NotePatch[] {
  return notes
    .filter((n) => ids.has(n.id))
    .map((n) => ({ id: n.id, key: Math.min(maxKey, Math.max(0, n.key + semis)) }));
}

/**
 * Las notas de un canal en un patrón, como un array NUEVO en cada llamada.
 *
 * Por qué una copia y no `pattern.notes[channelId]` tal cual: el núcleo muta
 * ese array EN SITIO (`addNotes` hace push, `patchNotes` y el undo hacen
 * `Object.assign` sobre cada nota), así que tras un comando hecho por otro —el
 * Channel Rack, Ctrl+Z, Claude por MCP, un colaborador— la referencia es la
 * misma de antes. El Piano Roll la usaba de dependencia de `draw` y
 * `drawMini`: React veía la misma identidad, no volvía a dibujar, y en
 * pantalla quedaba lo de antes mientras el hit-test ya tocaba lo nuevo.
 *
 * Copiar es O(n) por versión del proyecto (un patrón tiene decenas o cientos
 * de notas), y hace que «cambió el proyecto» llegue a todo lo que depende de
 * `notes` sin listar `project` a mano en cada hook.
 */
export function channelNotesSnapshot(
  patternNotes: Readonly<Record<string, readonly Note[]>> | undefined,
  channelId: string | null,
): Note[] {
  if (!patternNotes || !channelId) return [];
  const list = patternNotes[channelId];
  return list ? list.slice() : [];
}

/**
 * Estirar varias notas a la vez: todas reciben el MISMO delta de duración que
 * la nota agarrada (como en FL), no «acabar donde está el cursor».
 *
 * `grabbedEnd` es el fin original de la nota agarrada y `newEnd` el fin que el
 * cursor (ya con snap) le pide. Ninguna baja de `minDuration`.
 */
export function resizeDurations(
  orig: ReadonlyMap<string, Note>,
  grabbedEnd: number,
  newEnd: number,
  minDuration: number,
): Map<string, number> {
  const delta = newEnd - grabbedEnd;
  const out = new Map<string, number>();
  for (const [id, n] of orig) out.set(id, Math.max(minDuration, n.duration + delta));
  return out;
}

/**
 * Mover la selección con las flechas (← →): un paso de rejilla en el tiempo.
 * El grupo se frena en bloque contra el beat 0, igual que al arrastrar: si
 * alguna nota no cabe, no se mueve ninguna (las posiciones relativas mandan).
 */
export function nudgeStartPatches(
  notes: readonly Note[],
  ids: ReadonlySet<string>,
  deltaBeats: number,
): NotePatch[] {
  const sel = notes.filter((n) => ids.has(n.id));
  if (sel.length === 0 || deltaBeats === 0) return [];
  const minStart = Math.min(...sel.map((n) => n.start));
  const d = Math.max(-minStart, deltaBeats);
  if (d === 0) return [];
  return sel.map((n) => ({ id: n.id, start: n.start + d }));
}

/**
 * Transponer con las flechas (↑ ↓): como `transposePatches`, pero el grupo se
 * frena en bloque en los bordes del teclado en vez de aplastar las notas
 * extremas contra el borde (un acorde llevado arriba del todo seguiría siendo
 * el mismo acorde, solo que no sube más).
 */
export function shiftKeyPatches(
  notes: readonly Note[],
  ids: ReadonlySet<string>,
  semis: number,
  maxKey: number,
): NotePatch[] {
  const sel = notes.filter((n) => ids.has(n.id));
  if (sel.length === 0 || semis === 0) return [];
  const lo = Math.min(...sel.map((n) => n.key));
  const hi = Math.max(...sel.map((n) => n.key));
  const d = Math.min(maxKey - hi, Math.max(-lo, semis));
  if (d === 0) return [];
  return sel.map((n) => ({ id: n.id, key: n.key + d }));
}

/**
 * De qué nota sale el slide de `slide` (C-13: dibujar la rampa como FL).
 *
 * Es la misma regla que el motor (`kernel-core.ts`, `triggerRange`): el slide
 * reusa la ÚLTIMA voz del canal que sigue sonando cuando él empieza. En el
 * lienzo eso es la nota que empezó antes y aún no acabó (la más reciente; en
 * empate, la última del array, que es la última voz que nació). Sin ninguna
 * sonando, el motor dispara una voz nueva y no hay glide: `null`. `ring` son
 * los beats que suena una nota aunque sea corta (`ringBeats`).
 */
export function slideSource(notes: readonly Note[], slide: Note, ring = 0): Note | null {
  let best: Note | null = null;
  for (const n of notes) {
    if (n.id === slide.id) continue;
    if (n.start >= slide.start - 1e-9) continue;
    if (n.start + Math.max(n.duration, ring) <= slide.start + 1e-9) continue;
    if (!best || n.start >= best.start) best = n;
  }
  return best;
}

/**
 * Cuánto dura a la vista el glide, en beats: el portamento del 808 es
 * exponencial con constante `glideSec` (`voices.ts`), así que a 3 constantes
 * ya recorrió el 95 % del salto. Acotado a la nota: el glide no sigue después.
 */
export function slideRampBeats(glideSec: number, tempo: number, noteDuration: number): number {
  const beats = (3 * Math.max(0.001, glideSec) * Math.max(1, tempo)) / 60;
  return Math.min(noteDuration, beats);
}

/** Una nota tocada un pelo antes del compás es de ese compás. */
const EARLY = 0.05;

/**
 * Cuánto se corre la copia de Ctrl+B, en beats: compases enteros, para que el
 * dibujo caiga igual en el siguiente compás libre. Con el ancho justo de las
 * notas, un ritmo que acaba antes del compás se repetía descuadrado. Una cola de
 * hasta un octavo de compás no pide otro compás.
 */
export function duplicateShift(notes: readonly Pick<Note, 'start' | 'duration'>[], bar: number): number {
  const first = Math.floor((Math.min(...notes.map((n) => n.start)) + EARLY) / bar) * bar;
  const end = Math.max(...notes.map((n) => n.start + n.duration));
  return Math.max(1, Math.ceil((end - first) / bar - 1 / 8)) * bar;
}

/** El largo del patrón, en compases enteros, para que quepan esas notas; `null` si ya caben. */
export function lengthToFit(notes: readonly Pick<Note, 'start'>[], length: number, bar: number): number | null {
  const last = Math.max(...notes.map((n) => n.start));
  return last < length - 1e-6 ? null : (Math.floor(last / bar) + 1) * bar;
}
