/**
 * En qué escala arranca el Piano Roll.
 *
 * Antes arrancaba SIEMPRE en Fa menor (`useState(5)`): con un tema en Re menor
 * el teclado resaltaba otra escala y el bloqueo llevaba las notas a la que no
 * era. Ahora arranca en la tonalidad del tema (`project.key`, la que deja el
 * compositor, «Afinar al tema» o el usuario) y la sigue cuando cambia; Fa menor
 * queda solo para un tema sin tonalidad. Elegir otra escala en el Piano Roll es
 * una prueba local: no cambia la del tema.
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

/** Firma estable de la tonalidad del tema, para saber cuándo cambió de verdad. */
export function projectKeySignature(key: ProjectKey | undefined | null): string {
  return key ? `${key.root}:${key.scale}` : '';
}
