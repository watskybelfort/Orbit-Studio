/**
 * Perilla estándar de Orbit Studio.
 * Arrastre vertical (Mayús o Ctrl = fino), rueda = pasos. Alt y clic, botón
 * central o doble clic = valor de fábrica. Soporta curva exponencial para
 * frecuencias/tiempos. El gesto es el de `drag-gesture.ts`, el mismo del fader
 * y el número: un arrastre es UN paso de Deshacer (03-H3).
 *
 * Con teclado (03-H13): se enfoca con Tab y es un `role="slider"` con sus
 * `aria-value*`; ↑/↓ un paso (Mayús = fino), RePág/AvPág un salto, Inicio =
 * valor por defecto, Fin = máximo (`slider-keys.ts`).
 *
 * Con `paramRef` la perilla queda enlazada a un destino automatizable: avisa
 * al registro de "último parámetro tocado" en cada movimiento y ofrece su
 * menú contextual (crear clip de automatización, poner LFO).
 */

import { useCallback, useRef, useState } from 'react';
import { formatUnit, tr, type ParamRef } from '@orbit/core';
import { touchParam } from '../state/param-touch';
import { isFine, KNOB_TRAVEL } from './drag-value';
import { arcPath, knobAngle, knobArcVisible } from './knob-arc';
import { ParamMenu } from './ParamMenu';
import { applySliderAction, KNOB_STEPS, sliderKeyAction, wheelSteps } from './slider-keys';
import { dragProps, useDragGesture } from './use-drag-gesture';
import './widgets.css';

export interface KnobProps {
  value: number;
  min: number;
  max: number;
  defaultValue?: number;
  curve?: 'lin' | 'exp';
  label?: string;
  /** Cómo se llama cuando no lleva etiqueta a la vista (perillas pequeñas). */
  name?: string;
  unit?: string;
  size?: number;
  format?: (v: number) => string;
  onChange: (v: number) => void;
  /**
   * Se llama al soltar. El paso de Deshacer ya lo cierra el gesto; esto es
   * para lo que el llamador quiera hacer al final.
   */
  onCommit?: () => void;
  /** Destino automatizable que mueve esta perilla (habilita el menú y el registro). */
  paramRef?: ParamRef;
}

function toNorm(v: number, min: number, max: number, curve: 'lin' | 'exp'): number {
  if (curve === 'exp' && min > 0) return Math.log(v / min) / Math.log(max / min);
  return (v - min) / (max - min);
}

function fromNorm(t: number, min: number, max: number, curve: 'lin' | 'exp'): number {
  const c = Math.min(1, Math.max(0, t));
  if (curve === 'exp' && min > 0) return min * Math.pow(max / min, c);
  return min + (max - min) * c;
}

export function Knob({
  value,
  min,
  max,
  defaultValue,
  curve = 'lin',
  label,
  name = label,
  unit,
  size = 36,
  format,
  onChange,
  onCommit,
  paramRef,
}: KnobProps) {
  // El ancla del menú es el propio SVG: dice en qué ventana hay que pintarlo.
  const [menu, setMenu] = useState<{ x: number; y: number; anchor: Element } | null>(null);

  const norm = toNorm(Math.min(max, Math.max(min, value)), min, max, curve);
  const angle = knobAngle(norm);

  /** Último valor conocido: mandar el que ya hay dejaría un Deshacer que no hace nada. */
  const known = useRef(value);
  known.current = value;

  /** El aviso va DESPUÉS del dispatch: el proyecto ya tiene el valor nuevo. */
  const emit = useCallback(
    (v: number) => {
      if (v !== known.current) {
        known.current = v;
        onChange(v);
      }
      if (paramRef) touchParam(paramRef);
    },
    [onChange, paramRef],
  );

  const toFactory = useCallback(() => {
    if (defaultValue === undefined) return;
    emit(defaultValue);
    onCommit?.();
  }, [defaultValue, emit, onCommit]);

  const gesture = useDragGesture({
    rule: () => ({ travel: KNOB_TRAVEL }),
    press: () => norm,
    move: (position) => emit(fromNorm(position, min, max, curve)),
    factory: defaultValue === undefined ? undefined : toFactory,
    end: onCommit,
  });

  const onWheel = useCallback(
    (e: React.WheelEvent) => {
      const dir = wheelSteps(e);
      if (dir === 0) return;
      const step = isFine(e) ? KNOB_STEPS.alt : KNOB_STEPS.step;
      emit(fromNorm(norm + dir * step, min, max, curve));
      onCommit?.();
    },
    [norm, emit, onCommit, min, max, curve],
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const action = sliderKeyAction(e.key, isFine(e), KNOB_STEPS);
      if (!action) return;
      e.preventDefault();
      // Que la flecha no la use también el editor de debajo (mover notas…).
      e.stopPropagation();
      const next =
        action.kind === 'home'
          ? defaultValue ?? min
          : action.kind === 'end'
            ? max
            : fromNorm(applySliderAction(action, norm, 0, 1), min, max, curve);
      emit(next);
      onCommit?.();
    },
    [norm, emit, onCommit, min, max, curve, defaultValue],
  );

  const onContextMenu = useCallback(
    (e: React.MouseEvent) => {
      if (!paramRef) return;
      e.preventDefault();
      e.stopPropagation();
      // Sin recortar a mano: MenuPortal lo mide y lo mete dentro de SU ventana.
      setMenu({ x: e.clientX, y: e.clientY, anchor: e.currentTarget });
    },
    [paramRef],
  );

  const shown = format ? format(value) : formatUnit(value, unit ?? '', 3, { trim: true });
  const r = size / 2 - 3;

  const hint = paramRef ? tr(' · clic derecho: automatización / LFO', ' · right-click: automation / LFO') : '';

  return (
    <div
      className="knob"
      style={{ width: size + 8 }}
      title={`${`${name ?? ''} ${shown}`.trim()}${hint}`}
    >
      <svg
        width={size}
        height={size}
        role="slider"
        tabIndex={0}
        aria-label={name}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={shown}
        onKeyDown={onKeyDown}
        {...dragProps(gesture)}
        onDoubleClick={toFactory}
        onWheel={onWheel}
        onContextMenu={onContextMenu}
        className="knob-svg"
      >
        <circle cx={size / 2} cy={size / 2} r={r} className="knob-body" />
        {/* A 0 % no hay arco: con longitud cero, el extremo redondeado
            dejaba un punto suelto (C-24). */}
        {knobArcVisible(norm) && (
          <path d={arcPath(size / 2, size / 2, r + 2, knobAngle(0), angle)} className="knob-arc" />
        )}
        <line
          x1={size / 2}
          y1={size / 2}
          x2={size / 2 + (r - 4) * Math.cos(((angle - 90) * Math.PI) / 180)}
          y2={size / 2 + (r - 4) * Math.sin(((angle - 90) * Math.PI) / 180)}
          className="knob-pointer"
        />
      </svg>
      {label && <span className="knob-label">{label}</span>}
      {menu && paramRef && (
        <ParamMenu
          target={paramRef}
          x={menu.x}
          y={menu.y}
          anchor={menu.anchor}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}
