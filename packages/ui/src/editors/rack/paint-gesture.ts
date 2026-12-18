/**
 * Pintar (y borrar) pasos arrastrando por el Channel Rack, como UN gesto.
 *
 * Antes cada celda que cruzaba el arrastre despachaba su propio `addNotes` o
 * `removeNotes`: pintar 16 pasos dejaba 16 pasos de undo (auditoría 03-H2). Un
 * `mergeKey` no sirve aquí: el store conserva el inverso del PRIMERO y el
 * comando del ÚLTIMO, así que con comandos no acumulativos el undo quitaría una
 * sola nota. Lo que hacen la Playlist y el pincel del Piano Roll es acumular
 * durante el gesto y despachar al soltar; esto es lo mismo para el rack.
 *
 * El gesto es inmutable (cada toque devuelve uno nuevo, o el MISMO si no
 * cambió nada) para poder vivir en un `useState` y que cada fila reciba sus
 * celdas pendientes con una referencia estable mientras no la toquen.
 *
 * Puro y sin React: se prueba en Node.
 */

import { newId, tr, type Command, type Id, type Note } from '@orbit/core';
import { DEFAULT_VELOCITY, STEP } from './steps';

export interface PaintGesture {
  patternId: Id;
  /** Pasos vacíos que se van a pintar, por canal (en orden de toque). */
  adds: Readonly<Record<Id, readonly number[]>>;
  /** Pasos ocupados que se van a borrar, por canal. */
  removes: Readonly<Record<Id, readonly number[]>>;
  /** Notas que se borran, por canal (las de las celdas de `removes`). */
  removeIds: Readonly<Record<Id, readonly string[]>>;
}

export function startPaintGesture(patternId: Id): PaintGesture {
  return { patternId, adds: {}, removes: {}, removeIds: {} };
}

/**
 * Pinta el paso `step` de un canal (si estaba vacío). Devuelve el mismo gesto
 * si ya estaba pendiente, o si estaba pendiente de borrar (ese toque manda).
 */
export function touchPaint(g: PaintGesture, channelId: Id, step: number): PaintGesture {
  const list = g.adds[channelId] ?? [];
  if (list.includes(step) || g.removes[channelId]?.includes(step)) return g;
  return { ...g, adds: { ...g.adds, [channelId]: [...list, step] } };
}

/** Borra el paso `step` de un canal con las notas que tenía en esa celda. */
export function touchErase(g: PaintGesture, channelId: Id, step: number, noteIds: readonly string[]): PaintGesture {
  const list = g.removes[channelId] ?? [];
  if (noteIds.length === 0 || list.includes(step) || g.adds[channelId]?.includes(step)) return g;
  return {
    ...g,
    removes: { ...g.removes, [channelId]: [...list, step] },
    removeIds: { ...g.removeIds, [channelId]: [...(g.removeIds[channelId] ?? []), ...noteIds] },
  };
}

/** ¿El gesto no hizo nada todavía? */
export function isEmptyGesture(g: PaintGesture): boolean {
  return Object.keys(g.adds).length === 0 && Object.keys(g.removes).length === 0;
}

/**
 * El comando del gesto entero: un `addNotes`/`removeNotes` por canal tocado,
 * metidos en un `batch` si hay más de uno — UN paso de undo en cualquier caso.
 * `keyOf` da la altura de un paso nuevo en ese canal (`defaultKey`), o null si
 * el canal ya no existe (se salta).
 */
export function paintGestureCommand(
  g: PaintGesture,
  keyOf: (channelId: Id) => number | null,
  nameOf: (channelId: Id) => string,
  makeId: () => string = newId,
): { command: Command; label: string } | null {
  const commands: Command[] = [];
  let added = 0;
  let removed = 0;
  const channels = new Set<Id>();
  for (const [channelId, ids] of Object.entries(g.removeIds)) {
    if (ids.length === 0 || keyOf(channelId) === null) continue;
    commands.push({ type: 'removeNotes', patternId: g.patternId, channelId, noteIds: [...ids] });
    removed += g.removes[channelId]?.length ?? 0;
    channels.add(channelId);
  }
  for (const [channelId, steps] of Object.entries(g.adds)) {
    const key = keyOf(channelId);
    if (steps.length === 0 || key === null) continue;
    const notes: Note[] = steps.map((step) => ({
      id: makeId(),
      start: step * STEP,
      duration: STEP,
      key,
      velocity: DEFAULT_VELOCITY,
      pan: 0,
      slide: false,
    }));
    commands.push({ type: 'addNotes', patternId: g.patternId, channelId, notes });
    added += steps.length;
    channels.add(channelId);
  }
  if (commands.length === 0) return null;
  const only = channels.size === 1 ? nameOf([...channels][0]!) : null;
  const label =
    removed === 0
      ? only
        ? added === 1
          ? tr(`Paso en ${only}`, `Step on ${only}`)
          : tr(`Pintar ${added} pasos en ${only}`, `Paint ${added} steps on ${only}`)
        : tr(`Pintar ${added} pasos`, `Paint ${added} steps`)
      : added === 0
        ? only
          ? removed === 1
            ? tr(`Borrar paso en ${only}`, `Delete step on ${only}`)
            : tr(`Borrar ${removed} pasos en ${only}`, `Delete ${removed} steps on ${only}`)
          : tr(`Borrar ${removed} pasos`, `Delete ${removed} steps`)
        : tr('Editar pasos', 'Edit steps');
  const command: Command = commands.length === 1 ? commands[0]! : { type: 'batch', label, commands };
  return { command, label };
}
