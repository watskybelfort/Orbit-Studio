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

/** Un valor con sus topes, su paso y su sitio en el recorrido. */
export interface StepScale {
  min: number;
  max: number;
  /** De cuánto en cuánto va, si no es continuo. */
  step?: number;
  toPosition(value: number): number;
  fromPosition(position: number): number;
}

/** Dentro de sus topes y, si va a saltos, en uno de ellos. */
export function snapValue(value: number, scale: Pick<StepScale, 'min' | 'max' | 'step'>): number {
  const v = scale.step ? Math.round(value / scale.step) * scale.step : value;
  return Math.min(scale.max, Math.max(scale.min, v));
}

/**
 * Un paso de rueda o de flecha: `amount` del recorrido o, si el valor va a
 * saltos, uno de los suyos como poco. Tres por ciento de ±2 octavas no llega a
 * media: redondeando sin más, la flecha no movería nada.
 */
export function stepValue(value: number, amount: number, scale: StepScale): number {
  const at = Math.min(1, Math.max(0, scale.toPosition(value) + amount));
  const next = snapValue(scale.fromPosition(at), scale);
  if (!scale.step || next !== snapValue(value, scale)) return next;
  return snapValue(next + Math.sign(amount) * scale.step, scale);
}
