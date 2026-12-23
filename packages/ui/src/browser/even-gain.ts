/**
 * A qué volumen suena un archivo tuyo para quedar a la altura del pack de fábrica
 * (PRO-06): en el Navegador y al soltarlo, que usan el mismo número.
 *
 * El pack está igualado por el pico (medido: la mediana de cada categoría cae
 * entre −2 y −4,6 dBFS). Con solo el pico, un golpe ya aplastado sonaría mucho más
 * fuerte que uno con pegada, así que también se mira su tramo más fuerte.
 */

/** Pico al que se lleva: la mediana del pack. */
const PEAK_DB = -3;
/** Tope del tramo más fuerte: donde están los 808 y los bombos del pack. */
const BODY_DB = -6;
const BODY_SEC = 0.1;
/** Un archivo casi mudo no se sube sin límite: subiría su ruido. */
const MAX_DB = 12;
const SILENCE = 1e-3;

/** Ganancia lineal, o undefined si el archivo está en silencio. */
export function evenGain(mono: Float32Array, sampleRate: number): number | undefined {
  const win = Math.max(1, Math.round(BODY_SEC * sampleRate));
  let peak = 0;
  let sum = 0;
  let loudest = 0;
  for (let i = 0; i < mono.length; i++) {
    const v = mono[i]!;
    peak = Math.max(peak, Math.abs(v));
    sum += v * v;
    if (i >= win) sum -= mono[i - win]! * mono[i - win]!;
    if (sum > loudest) loudest = sum;
  }
  if (peak < SILENCE) return undefined;
  const wanted = Math.min(PEAK_DB - 20 * Math.log10(peak), BODY_DB - 10 * Math.log10(loudest / win));
  const db = Math.max(-MAX_DB, Math.min(MAX_DB, wanted));
  return Math.round(Math.pow(10, db / 20) * 1000) / 1000;
}
