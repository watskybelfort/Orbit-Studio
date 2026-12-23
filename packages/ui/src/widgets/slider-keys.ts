/**
 * Teclado de los deslizadores de Orbit (Knob, Fader, NumberScrubber), sin DOM.
 *
 * Auditoría 2026-12-17, 03-H13 y C-21: ninguno de los tres se podía enfocar
 * ni manejar con teclado, y un lector de pantalla no los veía. La regla es la
 * de un `role="slider"` de WAI-ARIA, con los pasos que ya tenía cada uno con
 * la rueda:
 *
 * - ↑ / → suben un paso, ↓ / ← lo bajan; con Mayús (o Ctrl), el paso fino.
 *   Significa lo mismo en los tres, y lo mismo que al arrastrar (IOS-01): en
 *   el número, Mayús dividía por diez el arrastre y multiplicaba por diez la
 *   rueda y las flechas.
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
  /** Paso fino: con Mayús o Ctrl. */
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

/**
 * Pasos del número. El normal es lo que vale un píxel de arrastre (el tempo va
 * de BPM en BPM); el fino, su `step`, que es lo más fino que guarda; y con
 * RePág/AvPág, diez de los normales.
 */
export function scrubberSteps(step: number, dragStep: number = step): SliderSteps {
  const coarse = Math.max(step, dragStep);
  return { step: coarse, alt: step, page: coarse * 10 };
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
 *
 * Con Mayús pulsada, Chromium convierte la rueda en desplazamiento horizontal:
 * el giro llega en `deltaX` y `deltaY` vale 0. Mirando solo `deltaY`, «Mayús +
 * rueda = fino» no hacía nada con un ratón de verdad.
 */
export function wheelSteps(e: { deltaX: number; deltaY: number; shiftKey: boolean }): number {
  const delta = e.deltaY !== 0 ? e.deltaY : e.shiftKey ? e.deltaX : 0;
  return delta < 0 ? 1 : delta > 0 ? -1 : 0;
}
