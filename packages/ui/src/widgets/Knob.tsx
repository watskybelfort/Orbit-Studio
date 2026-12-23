/**
 * Perilla estándar de Orbit Studio. Aquí va el dibujo; cómo responde —arrastre,
 * rueda, teclas, valor de fábrica, escribir el número, menú— está en
 * `value-control.ts` y es lo mismo que en el fader.
 *
 * - El arco nace en el valor NEUTRO: el centro del pan, los 0 dB de una ganancia
 *   (`neutral`). Con todo en su sitio, un mezclador no enseña ni un arco.
 * - Cuatro medidas: 22, 28, 36 y 44. Desde 36 lleva la cifra debajo; en las
 *   pequeñas sale en la burbuja, al pasar por encima y al arrastrar.
 * - Curva exponencial para frecuencias y tiempos.
 *
 * El acabado clásico conserva su dibujo de siempre: el de abajo del todo.
 */

import { useRef } from 'react';
import { formatUnit, type ParamRef } from '@orbit/core';
import '../kit/dial.css';
import { useUiStyle } from '../kit/use-ui-style';
import { KNOB_TRAVEL } from './drag-value';
import { arcPath, dialGeometry, dialPoint, dialSize, dialTrack, knobAngle, knobSpan, neutralValue } from './knob-arc';
import { fromPosition, toPosition, type KnobCurve } from './knob-scale';
import { KNOB_STEPS } from './slider-keys';
import { useValueControl } from './use-value-control';
import './widgets.css';

export interface KnobProps {
  value: number;
  min: number;
  max: number;
  defaultValue?: number;
  curve?: KnobCurve;
  /** De cuánto en cuánto va, si no es continuo: semitonos, voces. */
  step?: number;
  /**
   * Valor en el que no hace nada: ahí nace el arco y ahí tira el imán. Si el
   * recorrido va a los dos lados del cero, es el cero sin decirlo.
   */
  neutral?: number;
  /** Valor que solo atrae, sin mover el arco: los 0 dB de un volumen. */
  magnet?: number;
  label?: string;
  /** Cómo se llama cuando no lleva etiqueta a la vista (perillas pequeñas). */
  name?: string;
  /** El nombre original, si la etiqueta es otra: lo dice el globo. */
  tip?: string;
  unit?: string;
  size?: number;
  /** Con la cifra debajo. Por defecto, si lleva etiqueta y mide 36 o más. */
  showValue?: boolean;
  format?: (v: number) => string;
  onChange: (v: number) => void;
  /**
   * Se llama al soltar. El paso de Deshacer ya lo cierra el gesto; esto es
   * para lo que el llamador quiera hacer al final.
   */
  onCommit?: () => void;
  /** Destino automatizable que mueve esta perilla: su clip, su LFO y su mando MIDI. */
  paramRef?: ParamRef;
}

export function Knob({
  value,
  min,
  max,
  defaultValue,
  curve = 'lin',
  step,
  neutral,
  magnet,
  label,
  name = label,
  tip,
  unit,
  size = 36,
  showValue,
  format,
  onChange,
  onCommit,
  paramRef,
}: KnobProps) {
  const soft = useUiStyle() === 'soft';
  const dial = soft ? dialSize(size) : size;
  const withValue = showValue ?? (soft && dial >= 36 && label !== undefined);
  const labelEl = useRef<HTMLSpanElement>(null);
  const valueEl = useRef<HTMLSpanElement>(null);

  const to = (v: number) => toPosition(Math.min(max, Math.max(min, v)), min, max, curve);
  const still = neutralValue(min, max, neutral);
  const origin = still === undefined ? undefined : to(still);

  const control = useValueControl(
    {
      value,
      min,
      max,
      step,
      factory: defaultValue,
      toPosition: to,
      fromPosition: (t) => fromPosition(t, min, max, curve),
      format: format ?? ((v) => formatUnit(v, unit ?? '', 3, { trim: true })),
      name: name ?? '',
      tip,
      shows: { name: label !== undefined, value: withValue },
      rule: () => ({ travel: KNOB_TRAVEL }),
      magnet: magnet ?? still,
      steps: KNOB_STEPS,
      onChange,
      onCommit,
      paramRef,
    },
    { name: labelEl, value: valueEl },
  );

  return (
    <div className="knob" style={{ width: withValue && soft ? Math.max(56, dial + 8) : dial + 8 }}>
      <svg
        width={dial}
        height={dial}
        role="slider"
        tabIndex={0}
        aria-label={name}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={control.text}
        className="knob-svg"
        {...control.props}
      >
        {soft ? <Dial size={dial} position={control.position} neutral={origin} /> : <ClassicDial size={dial} position={control.position} />}
      </svg>
      {label !== undefined && (
        <span className="knob-label" ref={labelEl}>
          {label}
        </span>
      )}
      {withValue && (
        <span className="knob-value" ref={valueEl} onClick={control.edit}>
          {control.text}
        </span>
      )}
      {control.menu}
    </div>
  );
}

/** Pista entera, arco desde el neutro, cuerpo y aguja. */
function Dial({ size, position, neutral }: { size: number; position: number; neutral: number | undefined }) {
  const c = size / 2;
  const g = dialGeometry(size);
  const span = knobSpan(position, neutral);
  const angle = knobAngle(position);
  const from = dialPoint(c, g.needleFrom, angle);
  const tip = dialPoint(c, g.needleTo, angle);
  // En el neutro no hay arco, pero sí una marca: está en su sitio, no apagada.
  const rest = !span && neutral !== undefined ? dialPoint(c, g.arc, knobAngle(neutral)) : null;
  return (
    <>
      <path className="dial__track" d={dialTrack(c, g.arc)} strokeWidth={g.stroke} />
      {span && <path className="dial__arc" d={arcPath(c, g.arc, span.from, span.to)} strokeWidth={g.stroke} />}
      {rest && <circle className="dial__rest" cx={rest.x} cy={rest.y} r={g.stroke / 2} />}
      <circle className="dial__body" cx={c} cy={c} r={g.body} />
      <line className="dial__needle" x1={from.x} y1={from.y} x2={tip.x} y2={tip.y} strokeWidth={size >= 32 ? 2.2 : 1.8} />
    </>
  );
}

/** El dibujo de la v3.14: cuerpo con borde y el arco desde el mínimo. */
function ClassicDial({ size, position }: { size: number; position: number }) {
  const c = size / 2;
  const r = c - 3;
  const angle = knobAngle(position);
  const span = knobSpan(position, undefined);
  const tip = dialPoint(c, r - 4, angle);
  return (
    <>
      <circle cx={c} cy={c} r={r} className="knob-body" />
      {span && <path d={arcPath(c, r + 2, span.from, span.to)} className="knob-arc" />}
      <line x1={c} y1={c} x2={tip.x} y2={tip.y} className="knob-pointer" />
    </>
  );
}
