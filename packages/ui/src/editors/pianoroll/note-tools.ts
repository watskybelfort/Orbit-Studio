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
