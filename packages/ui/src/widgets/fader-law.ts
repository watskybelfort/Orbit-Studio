/**
 * La ley del fader: a qué altura queda cada nivel. La comparten el pomo, las marcas y
 * todos los medidores de nivel, así que una marca vale para los tres y se ve cuánto se
 * pasa una pista de 0 dB. Pura.
 */

/** Cuánto recorrido se lleva la parte alta, que es la que se usa. */
export const FADER_CURVE = 1.8;
/** Ganancia arriba del todo: +6 dB. */
export const FADER_MAX_GAIN = 2;

/** Posición 0..1 → ganancia lineal. */
export function posToGain(pos: number): number {
  return Math.pow(pos, FADER_CURVE) * FADER_MAX_GAIN;
}

/** Ganancia o nivel lineal → posición 0..1. */
export function gainToPos(gain: number): number {
  return Math.pow(Math.min(FADER_MAX_GAIN, Math.max(0, gain)) / FADER_MAX_GAIN, 1 / FADER_CURVE);
}
