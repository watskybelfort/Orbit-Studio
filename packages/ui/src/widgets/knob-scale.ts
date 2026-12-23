/** De valor a posición 0..1 y al revés, con la curva de la perilla. */

export type KnobCurve = 'lin' | 'exp';

export function toPosition(v: number, min: number, max: number, curve: KnobCurve): number {
  if (curve === 'exp' && min > 0) return Math.log(v / min) / Math.log(max / min);
  return (v - min) / (max - min);
}

export function fromPosition(t: number, min: number, max: number, curve: KnobCurve): number {
  const c = Math.min(1, Math.max(0, t));
  // Los topes, exactos: `max * 1.0000000000000002` ya no es el máximo.
  if (c === 0) return min;
  if (c === 1) return max;
  if (curve === 'exp' && min > 0) return min * Math.pow(max / min, c);
  return min + (max - min) * c;
}
