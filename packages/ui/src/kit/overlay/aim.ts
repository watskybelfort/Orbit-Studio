/**
 * Triángulo de seguridad de los submenús: ¿el puntero va hacia el que está
 * abierto? Se alarga su dirección hasta el borde del submenú y se mira a qué
 * altura lo cruzaría. Un retardo fijo no basta: el camino en diagonal dura unos
 * 200 ms y pasa por encima de otras filas.
 */

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Aim {
  x: number;
  y: number;
  misses: number;
}

/** Holgura por encima y por debajo del borde del submenú, en px CSS. */
export const AIM_PAD = 24;
/** Por debajo de esto no hay dirección fiable: es el temblor de la mano. */
export const AIM_MIN_STEP = 3;
/** Dos movimientos seguidos que no apuntan: se fue a otra fila. */
export const AIM_MISSES = 2;
/** Quieto este tiempo sobre otra fila: esa fila manda. */
export const AIM_REST_MS = 120;
/** Lo que tarda en abrirse un submenú al posarse en su fila. */
export const SUB_OPEN_MS = 90;

/** `hold`: sigue yendo hacia el submenú, así que se queda abierto. */
export function aim(prev: Aim, x: number, y: number, target: Box): { next: Aim; hold: boolean } {
  const dx = x - prev.x;
  const dy = y - prev.y;
  if (Math.abs(dx) + Math.abs(dy) < AIM_MIN_STEP) return { next: prev, hold: prev.misses < AIM_MISSES };
  const edge = target.left >= prev.x ? target.left : target.right;
  const run = edge - prev.x;
  let on = false;
  if (run !== 0 && Math.sign(dx) === Math.sign(run)) {
    const at = prev.y + (dy / dx) * run;
    on = at >= target.top - AIM_PAD && at <= target.bottom + AIM_PAD;
  }
  const misses = on ? 0 : prev.misses + 1;
  return { next: { x, y, misses }, hold: misses < AIM_MISSES };
}
