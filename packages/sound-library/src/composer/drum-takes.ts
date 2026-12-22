/**
 * Tomas del mismo golpe: lo que separa un hat tocado de un hat copiado.
 *
 * Algunos sonidos de fábrica traen varias grabaciones del mismo plato, o la
 * misma caja tocada flojo. Un canal sampler toca un sonido por tecla, así que
 * las tomas de más van en teclas propias por encima del kit y las notas se
 * reparten entre ellas. Es determinista: el reparto depende de la posición.
 */

import type { PlanNote } from './compose';

export interface Take {
  id: string;
  /** Volumen de la toma respecto a la principal (graban a distinta fuerza). */
  gain: number;
}

/** Tomas que se alternan en los golpes seguidos. */
export const ALTERNATE_TAKES: Readonly<Record<string, readonly Take[]>> = {
  'drums/trap/hat-04': [{ id: 'drums/trap/hat-04-b', gain: 1.2 }, { id: 'drums/trap/hat-04-c', gain: 1.2 }],
  'drums/boombap/hat-04': [{ id: 'drums/boombap/hat-04-b', gain: 1.1 }],
};

/** La toma floja, para las notas fantasma: otro timbre, no la misma caja a menos volumen. */
export const SOFT_TAKES: Readonly<Record<string, Take>> = {
  'drums/boombap/snare-04': { id: 'drums/boombap/snare-04-suave', gain: 1 },
};

/** Por debajo de esta fuerza un golpe es fantasma. */
export const GHOST_VELOCITY = 0.55;

/** Dónde van las tomas de más de la pieza `key`: cuatro y cinco octavas por encima, donde no hay ninguna pieza del kit. */
export const takeKey = (key: number, index: number): number => key + 48 + index * 12;

/** Todas las tomas de más de un sonido, en el orden de `takeKey`. */
export function takesOf(id: string): readonly Take[] {
  return SOFT_TAKES[id] ? [SOFT_TAKES[id]] : (ALTERNATE_TAKES[id] ?? []);
}

/** Reparte los golpes de cada pieza entre sus tomas. */
export function spreadTakes(notes: readonly PlanNote[], samples: Readonly<Record<number, string>>): PlanNote[] {
  return notes.map((n) => {
    const id = samples[n.key];
    if (!id) return n;
    if (SOFT_TAKES[id]) return n.velocity < GHOST_VELOCITY ? { ...n, key: takeKey(n.key, 0) } : n;
    const takes = ALTERNATE_TAKES[id];
    if (!takes) return n;
    // La principal, en los tiempos; entre medias se van turnando las otras.
    const step = Math.round(n.start * 4);
    return step % 4 === 0 ? n : { ...n, key: takeKey(n.key, step % takes.length) };
  });
}

/** La pieza a la que pertenece una toma: para un canal que no la tiene. */
export function pieceOfTake(key: number, has: (key: number) => boolean): number {
  if (has(key)) return key;
  for (const d of [48, 60]) if (key - d > 0 && has(key - d)) return key - d;
  return key;
}
