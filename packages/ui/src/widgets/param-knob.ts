/**
 * Lo que una perilla necesita saber de un parámetro: sale entero de su spec, así
 * que el mismo parámetro se comporta y se lee igual en cualquier panel.
 */

import {
  formatParamValue,
  paramLabel,
  paramNeutral,
  paramShortLabel,
  paramStep,
  paramTooltip,
  type ParamSpec,
} from '@orbit/core';
import type { KnobProps } from './Knob';

/** `label`: el nombre a la vista, si el panel tiene uno mejor o más sitio para él. */
export function paramKnob(
  spec: ParamSpec,
  label = paramShortLabel(spec.label),
): Pick<KnobProps, 'min' | 'max' | 'defaultValue' | 'curve' | 'step' | 'neutral' | 'label' | 'name' | 'tip' | 'format'> {
  const name = paramLabel(spec.label);
  return {
    min: spec.min,
    max: spec.max,
    defaultValue: spec.default,
    curve: spec.curve,
    step: paramStep(spec),
    neutral: paramNeutral(spec),
    label,
    name,
    tip: paramTooltip(spec.label) ?? (label === name ? undefined : name),
    format: (v) => formatParamValue(spec, v),
  };
}
