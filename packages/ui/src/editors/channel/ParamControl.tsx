/**
 * Un parámetro de un sonido o de un efecto, pintado según su spec: perilla para
 * lo continuo y lista para lo discreto.
 *
 * Un parámetro con `options` NO es una rampa: pintar "Normal / Invertida" como
 * perilla obliga a adivinar dónde acaba una y empieza la otra. Lo comparten la
 * pestaña de sonido y los efectos (también los del Mixer), así que trae su
 * propia hoja de estilos.
 */

import { formatParamValue, paramLabel, paramOptionLabel, paramTooltip, type ParamRef, type ParamSpec } from '@orbit/core';
import { Knob } from '../../widgets/Knob';
import './param-control.css';

export interface ParamControlProps {
  spec: ParamSpec;
  value: number;
  onChange: (v: number) => void;
  /** Destino automatizable; los parámetros sin spec en el registro van sin él. */
  paramRef?: ParamRef;
  /** Diámetro de la perilla. */
  size?: number;
}

export function ParamControl({ spec, value, onChange, paramRef, size = 34 }: ParamControlProps) {
  if (spec.options) {
    const index = Math.min(spec.options.length - 1, Math.max(0, Math.round(value)));
    return (
      <label className="chan-opt" title={paramTooltip(spec.label)}>
        <select
          className="chan-select"
          value={index}
          onChange={(e) => onChange(Number(e.target.value))}
        >
          {spec.options.map((opt, i) => (
            <option key={opt} value={i}>
              {paramOptionLabel(opt)}
            </option>
          ))}
        </select>
        <span className="knob-label">{paramLabel(spec.label)}</span>
      </label>
    );
  }
  return (
    <Knob
      value={value}
      min={spec.min}
      max={spec.max}
      defaultValue={spec.default}
      curve={spec.curve}
      label={paramLabel(spec.label)}
      size={size}
      format={(v) => formatParamValue(spec, v)}
      onChange={onChange}
      paramRef={paramRef}
    />
  );
}
