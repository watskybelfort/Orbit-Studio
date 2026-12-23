/** La cuenta de un deslizador horizontal, sin DOM: dónde está el pomo y qué hace pulsar. */

import { THUMB_SLOP } from '../widgets/drag-value';

/** Ancho del pomo. No se sale de la pista: en los topes queda a ras (`kit.css` hace la misma cuenta). */
export const THUMB_WIDTH = 24;

/** Lo que recorre el pomo en una pista de `width` px. */
export const sliderTravel = (width: number): number => Math.max(1, width - THUMB_WIDTH);

/**
 * Pulsar a `x` px del borde izquierdo: agarrar el pomo lo deja donde está; la
 * pista lo lleva a ese punto. Lo mismo que en el fader (IOS-02).
 */
export function sliderPress(x: number, position: number, width: number): number {
  const travel = sliderTravel(width);
  const half = THUMB_WIDTH / 2;
  if (Math.abs(x - (half + position * travel)) <= half + THUMB_SLOP) return position;
  return Math.min(1, Math.max(0, (x - half) / travel));
}

/** El tramo pintado: desde el valor neutro hasta donde está. Sin neutro, desde el principio. */
export function sliderFill(position: number, origin: number | null): { from: number; to: number } {
  if (origin === null) return { from: 0, to: position };
  return { from: Math.min(position, origin), to: Math.max(position, origin) };
}
