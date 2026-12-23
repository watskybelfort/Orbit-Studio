/**
 * El valor copiado de una perilla o un fader. Es de Orbit y no del portapapeles
 * del sistema: ahí puede haber otra cosa que no toca pisar, y leerlo no se puede.
 */

import { parseValue, type ValueScale } from './value-parse';

let copied: { value: number; text: string } | null = null;

export function copyValue(value: number, text: string): void {
  copied = { value, text };
}

/** Lo copiado, en este control; `null` si no hay nada o aquí no significa nada. */
export function pastedValue(scale: ValueScale): number | null {
  if (!copied) return null;
  const { value, text } = copied;
  // Si aquí se lee igual, el número de verdad: «33 %» era un tercio.
  if (value >= scale.min && value <= scale.max && scale.format(value) === text) return value;
  return parseValue(text, scale);
}
