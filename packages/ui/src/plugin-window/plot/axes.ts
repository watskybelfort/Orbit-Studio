/** Las escalas de una gráfica: de un valor a su sitio, 0..1, y vuelta. Sin DOM. */

export interface Axis {
  min: number;
  max: number;
  /** Cada octava mide lo mismo: frecuencias y tiempos. */
  log?: boolean;
  /** Otra cuenta, si el valor no va recto con su sitio: el ratio, donde acaba la curva. */
  to?: (value: number) => number;
  from?: (t: number) => number;
  /** A qué se redondea al arrastrar; sin él, a una décima o a tres cifras. */
  step?: number;
}

/** Lo que se oye. */
export const FREQ_AXIS: Axis = { min: 20, max: 20000, log: true };

export function toUnit({ min, max, log, to }: Axis, value: number): number {
  if (to) return to(value);
  return log ? Math.log(Math.max(1e-9, value) / min) / Math.log(max / min) : (value - min) / (max - min);
}

export function fromUnit({ min, max, log, from }: Axis, t: number): number {
  if (from) return from(t);
  return log ? min * (max / min) ** t : min + t * (max - min);
}

/** Con tres cifras, o con una décima, basta: un arrastre deja «2,81 kHz» y no «2,8137 kHz». */
export function tidy({ log, step }: Axis, value: number, fine: boolean): number {
  if (step) return Number((Math.round(value / step) * step).toFixed(6));
  return log ? Number(value.toPrecision(fine ? 4 : 3)) : Number(value.toFixed(fine ? 2 : 1));
}

/** Las rayas de una gráfica de frecuencias. */
export const FREQ_MARKS: readonly { at: number; label?: string }[] = [
  [50, ''], [100, '100'], [200, ''], [500, ''], [1000, '1k'], [2000, ''], [5000, ''], [10000, '10k'],
].map(([f, label]) => ({ at: toUnit(FREQ_AXIS, f as number), ...(label ? { label: label as string } : null) }));

/** Una función como trazo de SVG, a un punto cada dos píxeles. `y` va en píxeles, hacia abajo. */
export function curvePath(w: number, y: (t: number) => number): string {
  const n = Math.max(2, Math.round(w / 2));
  let d = '';
  for (let i = 0; i <= n; i++) d += `${i ? 'L' : 'M'}${((i / n) * w).toFixed(1)} ${y(i / n).toFixed(2)}`;
  return d;
}
