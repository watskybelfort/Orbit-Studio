/** La respuesta de Orbit Filter, la del SVF del motor (`dsp/filters.ts`), y hasta dónde la mueven. */

/** El tipo, en el orden de su opción. */
const HIGH = 1;
const BAND = 2;

const q = (resonance: number): number => 0.5 + resonance * 9.5;

/** En el corte la ganancia es justo Q, en los tres tipos: ahí va el nodo. */
export const resonanceDb = (resonance: number): number => 20 * Math.log10(q(resonance));
export const resonanceAt = (db: number): number => (10 ** (db / 20) - 0.5) / 9.5;

export function filterDb(type: number, cutoff: number, resonance: number, freq: number, sr: number): number {
  const warp = (f: number): number => Math.tan((Math.PI * Math.min(f, sr * 0.49)) / sr);
  const w = warp(freq) / warp(cutoff);
  const top = Math.round(type) === HIGH ? w * w : Math.round(type) === BAND ? w : 1;
  return 20 * Math.log10(top / Math.hypot(1 - w * w, w / q(resonance)));
}

/** Octavas que mueve el LFO a cada lado, y la envolvente hacia arriba. */
export const LFO_OCTAVES = 2;
export const ENV_OCTAVES = 3;

/** Entre qué frecuencias se pasea el corte. */
export function filterSweep(p: Readonly<Record<string, number>>): readonly [number, number] {
  const cutoff = p['cutoff'] ?? 1200;
  const lfo = (p['lfoAmount'] ?? 0) * LFO_OCTAVES;
  return [cutoff * 2 ** -lfo, cutoff * 2 ** (lfo + (p['envAmount'] ?? 0) * ENV_OCTAVES)];
}
