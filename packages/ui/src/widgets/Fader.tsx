/**
 * Fader vertical, en dB reales. Aquí van el dibujo y su recorrido; cómo responde
 * —rueda, teclas, valor de fábrica, escribir el número, menú— está en
 * `value-control.ts` y es lo mismo que en la perilla.
 *
 * - Agarrar el PULGAR lo mueve desde donde está; solo el clic en el carril lo
 *   lleva a ese punto. Se decide por geometría (`faderPress`), no por a quién
 *   le llegó el clic: el CSS del pulgar ya anuló esa pregunta una vez y el
 *   volumen saltaba al agarrarlo (IOS-02).
 * - Los 0 dB atraen al pasar por ellos, y son su valor de fábrica.
 * - La burbuja va con el pulgar.
 */

import { useRef } from 'react';
import { formatGain, tr, type ParamRef } from '@orbit/core';
import { faderPress } from './drag-value';
import { FADER_STEPS } from './slider-keys';
import { useValueControl } from './use-value-control';
import './widgets.css';

export interface FaderProps {
  /** Ganancia lineal 0..2. */
  value: number;
  height?: number;
  onChange: (gain: number) => void;
  onCommit?: () => void;
  /** Destino automatizable que mueve este fader. */
  paramRef?: ParamRef;
}

/** Mapeo fader: posición 0..1 → ganancia con más recorrido útil arriba. */
export function posToGain(pos: number): number {
  return Math.pow(pos, 1.8) * 2;
}

/** Y al revés: dónde queda el pulgar con esa ganancia. */
export function gainToPos(gain: number): number {
  return Math.pow(Math.min(2, Math.max(0, gain)) / 2, 1 / 1.8);
}

export function Fader({ value, height = 160, onChange, onCommit, paramRef }: FaderProps) {
  const thumb = useRef<HTMLDivElement>(null);
  /** Alto del carril al pulsar: medirlo en cada movimiento obligaría a recolocar la página. */
  const travel = useRef(height);

  const control = useValueControl(
    {
      value,
      min: 0,
      max: 2,
      factory: 1,
      toPosition: gainToPos,
      fromPosition: posToGain,
      format: (gain) => formatGain(gain),
      name: tr('Volumen', 'Volume'),
      shows: { name: false, value: false },
      // El pulgar va bajo el puntero: lo que se mueve la mano es lo que se mueve él.
      rule: () => ({ travel: travel.current, follow: true }),
      magnet: 1,
      press: (e, position) => {
        const rect = e.currentTarget.getBoundingClientRect();
        travel.current = Math.max(1, rect.height);
        return faderPress(e.clientY - rect.top, {
          position,
          height: rect.height,
          thumb: thumb.current?.offsetHeight ?? 0,
        }).position;
      },
      steps: FADER_STEPS,
      onChange,
      onCommit,
      paramRef,
    },
    { box: () => thumb.current?.getBoundingClientRect() ?? null },
  );

  return (
    <div
      className="fader"
      style={{ height }}
      role="slider"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={tr('Volumen', 'Volume')}
      aria-valuemin={0}
      aria-valuemax={2}
      aria-valuenow={value}
      aria-valuetext={value > 0 ? control.text : tr('Silencio', 'Silence')}
      {...control.props}
    >
      <div className="fader-track" />
      <div className="fader-thumb" ref={thumb} style={{ bottom: `calc(${control.position * 100}% - 7px)` }} />
      {control.menu}
    </div>
  );
}
