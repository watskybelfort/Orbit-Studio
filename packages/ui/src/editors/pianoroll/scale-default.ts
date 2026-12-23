/**
 * La escala del Piano Roll es la tonalidad del tema.
 *
 * Antes arrancaba SIEMPRE en Fa menor (`useState(5)`): con un tema en Re menor
 * el teclado resaltaba otra escala y el bloqueo llevaba las notas a la que no
 * era. Después la seguía, pero elegir otra aquí no cambiaba la del tema, y la barra
 * y el Piano Roll decían dos tonalidades distintas. Ahora hay una sola: elegirla aquí
 * es elegir la del tema. Sin tonalidad no se resalta ninguna escala; Fa menor queda
 * para las herramientas que necesitan alguna (la máquina de riffs).
 *
 * Módulo puro (lo prueba `test/pianoroll-scale-default.test.ts`).
 */

import { SCALES, type ProjectKey } from '@orbit/core';

/** Fa menor: lo de siempre cuando el tema no dice nada. */
export const FALLBACK_SCALE = { root: 5, scaleName: 'Menor natural' } as const;

export interface PianoRollScale {
  root: number;
  scaleName: string;
}

/** La escala del Piano Roll para una tonalidad del tema (o la de reserva). */
export function scaleFromProjectKey(key: ProjectKey | undefined | null): PianoRollScale {
  if (!key || !Object.hasOwn(SCALES, key.scale)) return { ...FALLBACK_SCALE };
  return { root: ((Math.round(key.root) % 12) + 12) % 12, scaleName: key.scale };
}

/** Lo que enseña el selector sin tonalidad, y elegirlo la quita. */
export const NO_KEY = '';

/** La tonalidad del tema tras elegir aquí una tónica o una escala; `null` la quita. */
export function pickKey(key: ProjectKey | undefined | null, pick: { root: number | typeof NO_KEY } | { scale: string }): ProjectKey | null {
  if ('root' in pick) return pick.root === NO_KEY ? null : { root: pick.root, scale: key?.scale ?? FALLBACK_SCALE.scaleName, source: 'manual' };
  return pick.scale === NO_KEY ? null : { root: key?.root ?? 0, scale: pick.scale, source: 'manual' };
}
