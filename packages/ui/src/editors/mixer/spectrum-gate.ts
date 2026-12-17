/**
 * Cuándo trabaja de verdad un espectro del Mixer (el del Orbit EQ y el de la
 * pista seleccionada).
 *
 * Son vistas EN VIVO y su bucle de `requestAnimationFrame` sigue corriendo
 * mientras están montadas, pero antes cada fotograma lo hacía todo: leer los
 * colores con `getComputedStyle`, reasignar el búfer (con un dpr fraccionario
 * siempre, ver `editors/canvas/canvas-paint.ts`), pasar la FFT, recalcular la
 * curva del EQ píxel a píxel y repintar. Con el transporte parado y sin señal,
 * o con otra vista dueña del tap, eso era pintar lo mismo a 240 Hz.
 *
 * Lo que decide `SpectrumGate`:
 *
 * - **Alimentar la FFT** solo si llegó un bloque nuevo del tap (el kernel manda
 *   uno cada ~50 ms, cada uno un array nuevo) o si el espectro todavía se está
 *   moviendo hacia el último. Esto último ES la animación de caída: el
 *   suavizado exponencial de `SpectrumAnalyzer` acerca el espectro al bloque
 *   actual un poco en cada fotograma. Mientras se mueva más de
 *   `SPECTRUM_SETTLE_DB` en algún bin, se sigue alimentando como antes, en
 *   cada fotograma: la caída se ve exactamente igual. Cuando ya no se mueve,
 *   alimentar con el mismo bloque no cambiaría nada.
 * - **Pintar** solo si el espectro se movió o cambió algo de la escena: tamaño
 *   del búfer, tema, quién tiene el tap, si hay bloque, la frecuencia de
 *   muestreo o los parámetros del EQ (la perilla mueve la curva en el mismo
 *   fotograma, como antes).
 *
 * 0,01 dB es invisible: el espectro ocupa 90 dB del alto de la caja, así que
 * en una caja de 200 px son dos centésimas de píxel.
 */

/** Movimiento máximo (dB, en algún bin) por debajo del cual el espectro está quieto. */
export const SPECTRUM_SETTLE_DB = 0.01;

/** Mayor diferencia absoluta entre dos espectros del mismo tamaño. */
export function maxAbsDelta(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let max = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = Math.abs(a[i]! - b[i]!);
    if (d > max) max = d;
  }
  return max;
}

export class SpectrumGate {
  private frame: object | null = null;
  private settled = true;
  private shown: string | null = null;

  /** ¿Hay que pasar este bloque por la FFT en este fotograma? */
  shouldFeed(frame: object | null): boolean {
    if (frame === null) return false;
    return frame !== this.frame || !this.settled;
  }

  /** Tras pasarlo: cuánto se movió el espectro. Devuelve si el movimiento se ve. */
  fed(frame: object, delta: number): boolean {
    this.frame = frame;
    this.settled = delta < SPECTRUM_SETTLE_DB;
    return !this.settled;
  }

  /**
   * ¿Hay que pintar? `scene` es la firma de todo lo que no es el espectro;
   * `moved`, que el espectro se movió de forma visible en este fotograma.
   */
  shouldPaint(scene: string, moved: boolean): boolean {
    if (!moved && scene === this.shown) return false;
    this.shown = scene;
    return true;
  }
}

/** Los parámetros del Orbit EQ que mueven su curva (mismos defaults que `eqStages`). */
const EQ_KEYS: [string, number][] = [
  ['hpFreq', 20],
  ['lpFreq', 20000],
  ['lowFreq', 120],
  ['lowGain', 0],
  ['midFreq', 1000],
  ['midGain', 0],
  ['midQ', 1],
  ['highFreq', 6000],
  ['highGain', 0],
];

/**
 * Firma de la curva del EQ: los parámetros que la dibujan. Se lee del store
 * en cada fotograma (el store muta en sitio: no hay identidad que comparar),
 * y la curva solo se recalcula cuando esto cambia.
 */
export function eqCurveKey(params: Record<string, number>): string {
  let key = '';
  for (const [name, fallback] of EQ_KEYS) key += `${params[name] ?? fallback}|`;
  return key;
}
