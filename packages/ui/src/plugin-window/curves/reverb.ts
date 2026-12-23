/** Cuánto dura la cola de Orbit Reverb, sacado de sus peines (`dsp/reverb.ts`): lo que tarda en bajar 60 dB. */

/** El retardo medio de los ocho peines, en segundos: el mismo a cualquier frecuencia de muestreo. */
const LOOP_S = 1378 / 44100;
/** «Los agudos» de la gráfica. */
export const TREBLE_HZ = 5000;

const feedback = (size: number): number => 0.7 + size * 0.28;
const decay = (loop: number): number => (3 * LOOP_S) / -Math.log10(loop);

export const reverbTail = (size: number): number => decay(feedback(size));
export const sizeForTail = (seconds: number): number => (10 ** ((-3 * LOOP_S) / Math.max(0.01, seconds)) - 0.7) / 0.28;

/** La de los agudos: en cada vuelta, el filtro del peine se come una parte. */
export function trebleTail(size: number, damp: number, sr: number): number {
  const d = damp * 0.8;
  const loss = (1 - d) / Math.sqrt(1 - 2 * d * Math.cos((2 * Math.PI * TREBLE_HZ) / sr) + d * d);
  return decay(feedback(size) * loss);
}

/** Con cuánta amortiguación duran eso los agudos: más amortiguación, menos cola. */
export function dampForTail(size: number, seconds: number, sr: number): number {
  let low = 0;
  let high = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (low + high) / 2;
    if (trebleTail(size, mid, sr) > seconds) low = mid;
    else high = mid;
  }
  return high;
}
