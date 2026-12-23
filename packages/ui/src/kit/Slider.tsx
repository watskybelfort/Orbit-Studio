/**
 * Deslizador: un valor en un recorrido, con su cifra a la derecha.
 *
 * Responde igual que una perilla o un fader, que es el mismo control por dentro
 * (`widgets/value-control.ts`): el pomo se agarra sin que salte, Mayús afina, Alt y
 * clic o doble clic dan el valor de fábrica, y la cifra se escribe pulsándola o con
 * Intro. El clic derecho, para copiar, pegar y volver.
 */

import { useRef, type CSSProperties, type ReactNode } from 'react';
import type { ParamRef } from '@orbit/core';
import { fromPosition, toPosition } from '../widgets/knob-scale';
import type { SliderSteps } from '../widgets/slider-keys';
import { useValueControl } from '../widgets/use-value-control';
import { useClassicLook } from './classic';
import { sliderFill, sliderPress, sliderTravel } from './slider-track';
import './kit.css';
import './clasico.css';

export interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  /** Valor de fábrica. */
  factory?: number;
  /** De dónde nace la barra (0 en un balance). Sin decirlo, del principio. */
  origin?: number;
  /** La cifra, ya con su unidad: siempre con `format-number` de core. */
  format: (value: number) => string;
  onChange: (value: number) => void;
  /** Al soltar, y tras cada tecla o paso de rueda. */
  onCommit?: () => void;
  disabled?: boolean;
  describedBy?: string;
  /** El de su `<label htmlFor>`. */
  id?: string;
  /** Lo de antes, para «Clásico»: la clase del `<input type="range">` y lo que llevaba detrás. */
  classic?: { input?: string; after?: ReactNode };
  /** Destino automatizable que mueve: su clip, su LFO y su mando MIDI salen en el menú. */
  paramRef?: ParamRef;
}

/** Con la rueda y las flechas, un 2 % del recorrido, o un paso si va a saltos más grandes. */
const STEPS: SliderSteps = { step: 0.02, alt: 0.005, page: 0.1 };

export function Slider(props: SliderProps) {
  const old = useClassicLook(props.classic);
  if (!old) return <Track {...props} />;
  return (
    <>
      <input
        id={props.id}
        className={old.input}
        type="range"
        aria-label={props.label}
        aria-describedby={props.describedBy}
        aria-valuetext={props.format(props.value)}
        min={props.min}
        max={props.max}
        step={props.step}
        disabled={props.disabled}
        value={props.value}
        onChange={(e) => {
          props.onChange(Number(e.target.value));
          props.onCommit?.();
        }}
      />
      {old.after}
    </>
  );
}

function Track({
  label,
  value,
  min,
  max,
  step,
  factory,
  origin,
  format,
  onChange,
  onCommit,
  disabled = false,
  describedBy,
  id,
  paramRef,
}: SliderProps) {
  const readout = useRef<HTMLSpanElement>(null);
  /** Lo que recorre el pomo, medido al pulsar: hacerlo en cada movimiento recolocaría la página. */
  const travel = useRef(1);
  const at = (v: number) => toPosition(v, min, max, 'lin');

  const control = useValueControl(
    {
      value,
      min,
      max,
      step,
      factory,
      toPosition: at,
      fromPosition: (t) => fromPosition(t, min, max, 'lin'),
      format,
      name: label,
      shows: { name: true, value: true },
      // El pomo va bajo el puntero: lo que se pasa del tope hay que desandarlo.
      rule: () => ({ travel: travel.current, axis: 'x', follow: true }),
      magnet: origin,
      press: (e, position) => {
        const rect = e.currentTarget.getBoundingClientRect();
        travel.current = sliderTravel(rect.width);
        return sliderPress(e.clientX - rect.left, position, rect.width);
      },
      steps: STEPS,
      paramRef,
      onChange,
      onCommit,
    },
    { value: readout },
  );

  const { from, to } = sliderFill(control.position, origin === undefined ? null : at(origin));
  return (
    <span className="o-slider">
      <span
        id={id}
        className="o-sl"
        role="slider"
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={control.text}
        aria-describedby={describedBy}
        aria-disabled={disabled || undefined}
        tabIndex={disabled ? -1 : 0}
        data-origin={origin === undefined ? undefined : ''}
        style={{ '--p': control.position, '--from': from, '--to': to } as CSSProperties}
        {...(disabled ? {} : control.props)}
      >
        <span className="o-sl__fill" />
      </span>
      {/* La cifra va con sitio para la más larga: al mover, la pista no se estira ni se encoge. */}
      <span
        ref={readout}
        className="o-sl__value"
        aria-hidden="true"
        style={{ '--ch': Math.max(format(min).length, format(max).length, control.text.length) } as CSSProperties}
        onClick={disabled ? undefined : control.edit}
      >
        {control.text}
      </span>
      {control.menu}
    </span>
  );
}
