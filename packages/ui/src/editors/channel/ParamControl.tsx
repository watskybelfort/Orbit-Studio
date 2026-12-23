/**
 * Un parámetro de un sonido o de un efecto, pintado según su spec: perilla para
 * lo continuo y lista para lo discreto.
 *
 * Un parámetro con `options` NO es una rampa: pintar "Normal / Invertida" como
 * perilla obliga a adivinar dónde acaba una y empieza la otra. Lo comparten la
 * pestaña de sonido y los efectos (también los del Mixer), así que trae su
 * propia hoja de estilos.
 */

import { paramLabel, paramOptionLabel, paramShortLabel, paramTooltip, type ParamRef, type ParamSpec } from '@orbit/core';
import { PopupButton } from '../../kit';
import { Knob } from '../../widgets/Knob';
import { paramKnob } from '../../widgets/param-knob';
import './param-control.css';

export interface ParamControlProps {
  spec: ParamSpec;
  value: number;
  onChange: (v: number) => void;
  /** Destino automatizable; los parámetros sin spec en el registro van sin él. */
  paramRef?: ParamRef;
  /** Diámetro de la perilla. */
  size?: number;
  /** El valor, siempre a la vista. Sin decirlo, según el acabado y el tamaño. */
  showValue?: boolean;
}

export function ParamControl({ spec, value, onChange, paramRef, size = 34, showValue }: ParamControlProps) {
  if (spec.options) {
    const index = Math.min(spec.options.length - 1, Math.max(0, Math.round(value)));
    return (
      <label className="chan-opt" title={paramTooltip(spec.label)}>
        <PopupButton
          label={paramLabel(spec.label)}
          size="sm"
          classic="chan-select"
          value={index}
          options={spec.options.map((opt, i) => ({ value: i, label: paramOptionLabel(opt) }))}
          onChange={onChange}
        />
        <span className="knob-label">{paramShortLabel(spec.label)}</span>
      </label>
    );
  }
  return <Knob {...paramKnob(spec)} value={value} size={size} showValue={showValue} onChange={onChange} paramRef={paramRef} />;
}
