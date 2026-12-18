/**
 * Teclado de los deslizadores de Orbit (Knob, Fader, NumberScrubber), sin DOM.
 *
 * Auditoría 2026-12-17, 03-H13 y C-21: ninguno de los tres se podía enfocar
 * ni manejar con teclado, y un lector de pantalla no los veía. La regla es la
 * de un `role="slider"` de WAI-ARIA, con los pasos que ya tenía cada uno con
 * la rueda:
 *
 * - ↑ / → suben un paso, ↓ / ← lo bajan; con Mayús, el paso alternativo
 *   (fino en la perilla y el fader, grueso en el número, donde el valor se
 *   redondea a su `step` y un paso fino no existe).
 * - RePág / AvPág, un salto grande.
 * - Inicio vuelve al valor por defecto (como el doble clic); Fin, al máximo.
 *
 * Cada widget traduce la acción a su espacio (0..1 de la perilla, posición del
 * fader, unidades del número).
 */

export type SliderKeyAction =
  | { kind: 'delta'; amount: number }
  | { kind: 'home' }
  | { kind: 'end' };

export interface SliderSteps {
  /** Paso normal. */
  step: number;
  /** Paso con Mayús. */
  alt: number;
  /** Salto de RePág/AvPág. */
  page: number;
}

/** Qué hace una tecla sobre un deslizador, o `null` si no es suya. */
export function sliderKeyAction(key: string, shift: boolean, steps: SliderSteps): SliderKeyAction | null {
  const unit = shift ? steps.alt : steps.step;
  switch (key) {
    case 'ArrowUp':
    case 'ArrowRight':
      return { kind: 'delta', amount: unit };
    case 'ArrowDown':
    case 'ArrowLeft':
      return { kind: 'delta', amount: -unit };
    case 'PageUp':
      return { kind: 'delta', amount: steps.page };
    case 'PageDown':
      return { kind: 'delta', amount: -steps.page };
    case 'Home':
      return { kind: 'home' };
    case 'End':
      return { kind: 'end' };
    default:
      return null;
  }
}

/** Pasos de la perilla, en su recorrido normalizado 0..1 (los de su rueda). */
export const KNOB_STEPS: SliderSteps = { step: 0.03, alt: 0.005, page: 0.1 };

/** Pasos del fader, en su posición 0..1. */
export const FADER_STEPS: SliderSteps = { step: 0.02, alt: 0.005, page: 0.1 };

/** Pasos del número: su `step`, ×10 con Mayús y con RePág/AvPág. */
export function scrubberSteps(step: number): SliderSteps {
  return { step, alt: step * 10, page: step * 10 };
}

/**
 * El número tras una tecla o un clic de rueda: sumado, redondeado a su paso y
 * dentro de sus límites. `home` es el valor por defecto si lo hay (si no, el
 * mínimo).
 */
export function applySliderAction(
  action: SliderKeyAction,
  value: number,
  min: number,
  max: number,
  defaultValue?: number,
): number {
  const raw =
    action.kind === 'home' ? defaultValue ?? min
      : action.kind === 'end' ? max
        : value + action.amount;
  return Math.min(max, Math.max(min, raw));
}

/**
 * Pasos de rueda de un evento (uno por clic, con el signo del gesto: rueda
 * hacia arriba = subir). Un trackpad manda deltas pequeños: cada uno cuenta
 * como un paso, como hacía la perilla.
 */
export function wheelSteps(deltaY: number): number {
  return deltaY < 0 ? 1 : deltaY > 0 ? -1 : 0;
}
