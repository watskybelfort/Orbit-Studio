/**
 * Los números que se leen en pantalla, escritos de una sola manera.
 *
 * Había setenta `toFixed` sueltos en treinta archivos, y de ahí salían «-240.0»,
 * «141.0» y «3,2» en la misma pantalla. Las reglas:
 *
 *  - coma en español y punto en inglés;
 *  - el signo menos es «−» (U+2212), que mide lo mismo que el «+»; el guion, no;
 *  - espacio duro antes de la unidad: «−6,0 dB» no se parte al final del renglón;
 *  - el silencio es «—»;
 *  - lo que se redondea a cero no lleva signo.
 *
 * Es solo para LEER. Lo que se guarda, se exporta o se calcula sigue con su
 * número de verdad: aquí nada redondea un dato.
 *
 * Vive en core por lo mismo que `tr()`: lo usan la interfaz, el puente de Claude
 * y las etiquetas de este paquete.
 */

import { getLocale } from './i18n';
import { gainToDb } from './model/notes';

const MINUS = '\u2212';
const NBSP = '\u00a0';
/** Lo que se escribe cuando no hay número: silencio, sin medir, sin límite. */
const NOTHING = '—';
/** Por debajo no se oye nada: es el suelo de `gainToDb`. */
const SILENCE_DB = -96;

export interface NumberOptions {
  /** Con «+» si es positivo: para cambios y para lo que va a los dos lados del cero. */
  signed?: boolean;
  /** Sin ceros de relleno: «3» y «3,5», no «3,00» y «3,50». */
  trim?: boolean;
}

export function formatNumber(value: number, decimals = 0, { signed = false, trim = false }: NumberOptions = {}): string {
  if (!Number.isFinite(value)) return NOTHING;
  let digits = Math.abs(value).toFixed(decimals);
  if (trim && decimals > 0) digits = digits.replace(/\.?0+$/, '');
  const sign = Number(digits) === 0 ? '' : value < 0 ? MINUS : signed ? '+' : '';
  return sign + (getLocale() === 'en' ? digits : digits.replace('.', ','));
}

/** Un número con su unidad: «+3 st», «12 ct», «141,0 BPM». */
export function formatUnit(value: number, unit: string, decimals = 0, options?: NumberOptions): string {
  const n = formatNumber(value, decimals, options);
  return n === NOTHING || unit === '' ? n : `${n}${NBSP}${unit}`;
}

/** Una cantidad que se cuenta, con sus miles: «48.000» / «48,000». */
export function formatCount(n: number): string {
  return Number.isFinite(n) ? Math.round(n).toLocaleString(getLocale() === 'en' ? 'en-US' : 'es-ES') : NOTHING;
}

/** Decibelios. `unit` cambia el nombre («dBFS», «LUFS») o, vacío, lo quita. */
export function formatDb(db: number, { unit = 'dB', decimals = 1, ...options }: NumberOptions & { unit?: string; decimals?: number } = {}): string {
  return db > SILENCE_DB ? formatUnit(db, unit, decimals, options) : NOTHING;
}

/** Una ganancia lineal (volumen, salida), que se piensa en decibelios. */
export function formatGain(gain: number, options?: Parameters<typeof formatDb>[1]): string {
  return formatDb(gainToDb(gain), { signed: true, ...options });
}

/** Una fracción como porcentaje: 0,35 → «35 %» en español, «35%» en inglés. */
export function formatPercent(ratio: number, { decimals = 0, ...options }: NumberOptions & { decimals?: number } = {}): string {
  const n = formatNumber(ratio * 100, decimals, options);
  return n === NOTHING ? n : getLocale() === 'en' ? `${n}%` : `${n}${NBSP}%`;
}

/** Un tiempo corto, en segundos: «0,5 ms», «350 ms», «1,25 s», «12,5 s». */
export function formatSeconds(seconds: number): string {
  const ms = seconds * 1000;
  // Los cortes van medio paso antes: 9,96 ms es «10 ms» y no «10,0 ms».
  if (Math.abs(ms) < 999.5) return formatUnit(ms, 'ms', ms !== 0 && Math.abs(ms) < 9.95 ? 1 : 0);
  return formatUnit(seconds, 's', Math.abs(seconds) < 9.995 ? 2 : 1);
}

/** Una frecuencia: «0,35 Hz», «440 Hz», «1,25 kHz», «12,5 kHz». */
export function formatHz(hz: number): string {
  if (hz < 9.995) return formatUnit(hz, 'Hz', 2);
  if (hz < 999.5) return formatUnit(hz, 'Hz');
  return formatUnit(hz / 1000, 'kHz', hz < 9995 ? 2 : 1);
}

/** La proporción de un compresor: «3,2:1». */
export function formatRatio(ratio: number): string {
  const n = formatNumber(ratio, 1, { trim: true });
  return n === NOTHING ? n : `${n}:1`;
}

/** Cuántas veces: «×1,20». */
export function formatTimes(factor: number): string {
  const n = formatNumber(factor, 2);
  return n === NOTHING ? n : `×${n}`;
}

/** Panorama de −1 a 1: «40L», «C», «65R». */
export function formatPan(pan: number): string {
  const side = Math.round(pan * 100);
  return side === 0 ? 'C' : `${Math.abs(side)}${side < 0 ? 'L' : 'R'}`;
}
