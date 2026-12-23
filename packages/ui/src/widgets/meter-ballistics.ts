/**
 * Cómo se mueve un medidor.
 *
 * El motor manda un cuadro cada 46 ms con el pico y el RMS de cada pista. Entre uno y
 * otro, la barra la mueve la interfaz:
 *
 * - Sube en el acto: un golpe se ve en el cuadro en que suena.
 * - Baja 24 dB por segundo, y nunca por debajo de lo que está sonando.
 * - La marca del pico aguanta 1,2 s donde llegó y luego baja igual.
 * - Por debajo de −100 dB es silencio, y silencio es cero. Tras parar, a los filtros les
 *   queda un residuo de 10⁻¹⁷ que mantenía despiertos los medidores para siempre (REN-08).
 *
 * Puro, sin DOM y sin reservar memoria al avanzar: se prueba en Node.
 */

/** Lo que baja una barra, en dB por segundo. */
export const METER_FALL_DB = 24;
/** Lo que aguanta la marca del pico antes de bajar, en milisegundos. */
export const PEAK_HOLD_MS = 1200;
/** El silencio, en dB. */
export const SILENCE_DB = -100;

const SILENCE = 10 ** (SILENCE_DB / 20);

/** Un nivel lineal tal cual, o 0 si no llega a −100 dB o no es un número. */
export function audible(level: number | undefined): number {
  return level !== undefined && level > SILENCE && level < Infinity ? level : 0;
}
