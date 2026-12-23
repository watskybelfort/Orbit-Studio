/** Repetir el compás 1 del patrón en los demás: lo que se hace al pasar de 16 a 32 pasos. */

import { newId, type Command, type Pattern } from '@orbit/core';
import { STEP, STEP_TOL } from './steps';

/** Un paso humanizado puede caer un pelo antes de su compás: sigue siendo de él. */
const EARLY = STEP * STEP_TOL;

/** ¿Hay más de un compás, y algo en el primero que repetir? */
export function canRepeatBar(pattern: Pattern, bar: number): boolean {
  return pattern.length > bar + EARLY && Object.values(pattern.notes).some((notes) => notes.some((n) => n.start < bar - EARLY));
}

/**
 * Cada canal con notas en el compás 1 las repite en los demás y pierde lo que
 * tuviera allí; el que no tiene nada en el 1 se queda como está. Lo que no quepa
 * al final del patrón se acorta o no entra. `null` si no hay nada que repetir.
 */
export function repeatBarCommand(pattern: Pattern, bar: number, label: string): Command | null {
  if (!canRepeatBar(pattern, bar)) return null;
  const commands: Command[] = [];
  for (const [channelId, notes] of Object.entries(pattern.notes)) {
    const first = notes.filter((n) => n.start < bar - EARLY);
    if (first.length === 0) continue;
    const rest = notes.filter((n) => n.start >= bar - EARLY);
    if (rest.length > 0) commands.push({ type: 'removeNotes', patternId: pattern.id, channelId, noteIds: rest.map((n) => n.id) });
    const copies = [];
    for (let at = bar; at < pattern.length - EARLY; at += bar) {
      for (const n of first) {
        const start = n.start + at;
        if (start < pattern.length - EARLY) copies.push({ ...n, id: newId(), start, duration: Math.min(n.duration, pattern.length - start) });
      }
    }
    commands.push({ type: 'addNotes', patternId: pattern.id, channelId, notes: copies });
  }
  return { type: 'batch', label, commands };
}
