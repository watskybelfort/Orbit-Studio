/** Lo que quita Orbit De-esser (`dsp/deesser.ts`): una estantería aguda que baja, o la voz entera. */

/** La estantería empieza por debajo de donde se busca la ese. */
const SHELF = 0.7;

/** Cuánto baja a esa frecuencia cuando la reducción es `cut` dB. */
export function deessDb(freq: number, cut: number, whole: boolean, hz: number, sr: number): number {
  if (whole) return -cut;
  const warp = (f: number): number => Math.tan((Math.PI * Math.min(f, sr * 0.49)) / sr);
  const w = (warp(hz) / warp(freq * SHELF)) ** 2;
  const h = 10 ** (-cut / 20);
  return 10 * Math.log10(((1 - h * w) ** 2 + 2 * h * w) / (1 + w * w));
}
