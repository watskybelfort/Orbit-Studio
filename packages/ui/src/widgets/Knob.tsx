/**
 * Perilla estándar de Orbit Studio.
 * Arrastre vertical (Shift = fino), doble clic = valor por defecto,
 * rueda = pasos. Soporta curva exponencial para frecuencias/tiempos.
 *
 * Con teclado (03-H13): se enfoca con Tab y es un `role="slider"` con sus
 * `aria-value*`; ↑/↓ un paso (Mayús = fino), RePág/AvPág un salto, Inicio =
 * valor por defecto, Fin = máximo (`slider-keys.ts`).
 *
 * Un arrastre es UN gesto del historial (`store.beginGesture` al agarrar,
 * `endGesture` al soltar, 03-H3): aunque el usuario se pare más de 800 ms a
 * afinar, Ctrl+Z lo deshace entero, y dos arrastres seguidos son dos pasos.
 *
 * Con `paramRef` la perilla queda enlazada a un destino automatizable: avisa
 * al registro de "último parámetro tocado" en cada movimiento y ofrece su
 * menú contextual (crear clip de automatización, poner LFO).
 */

import { useCallback, useRef, useState } from 'react';
import { tr, type ParamRef } from '@orbit/core';
import { touchParam } from '../state/param-touch';
import { store } from '../state/app';
import { capturePointer } from './pointer';
import { ParamMenu } from './ParamMenu';
import { applySliderAction, KNOB_STEPS, sliderKeyAction, wheelSteps } from './slider-keys';
import './widgets.css';

export interface KnobProps {
  value: number;
  min: number;
  max: number;
  defaultValue?: number;
  curve?: 'lin' | 'exp';
  label?: string;
  unit?: string;
  size?: number;
  format?: (v: number) => string;
  onChange: (v: number) => void;
  /**
   * Se llama al soltar. El cierre del paso de undo ya lo hace la perilla
   * (`store.endGesture`); esto es para lo que el llamador quiera hacer al
   * final del gesto.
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
  unit,
  size = 36,
  format,
  onChange,
  onCommit,
  paramRef,
}: KnobProps) {
  const drag = useRef<{ startY: number; startNorm: number } | null>(null);
  // El ancla del menú es el propio SVG: dice en qué ventana hay que pintarlo.
  const [menu, setMenu] = useState<{ x: number; y: number; anchor: Element } | null>(null);

  const norm = toNorm(Math.min(max, Math.max(min, value)), min, max, curve);
  // Arco de 270° empezando abajo-izquierda.
  const angle = -135 + norm * 270;

  /** El aviso va DESPUÉS del dispatch: el proyecto ya tiene el valor nuevo. */
  const emit = useCallback(
    (v: number) => {
      onChange(v);
      if (paramRef) touchParam(paramRef);
    },
    [onChange, paramRef],
  );

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      // Solo el botón izquierdo arrastra (03-H14): el derecho abre el menú de
      // automatización y, con un leve movimiento pulsado, cambiaba el valor.
      // Misma regla que el fader y el número.
      if (e.button !== 0) return;
      e.preventDefault();
      // Sobre currentTarget (el <svg>), NUNCA sobre e.target: ahí caen el
      // <circle> y el <path> del dibujo, que React reemplaza en cuanto cambia
      // el valor — y con el nodo capturado fuera del DOM el gesto se muere a
      // medio arrastre.
      capturePointer(e.currentTarget, e.pointerId);
      // El foco a la perilla: después del arrastre, las flechas la afinan.
      (e.currentTarget as SVGElement).focus({ preventScroll: true });
      drag.current = { startY: e.clientY, startNorm: norm };
      store.beginGesture();
    },
    [norm],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!drag.current) return;
      const range = e.shiftKey ? 1200 : 200;
      const delta = (drag.current.startY - e.clientY) / range;
      emit(fromNorm(drag.current.startNorm + delta, min, max, curve));
    },
    [emit, min, max, curve],
  );

  const onPointerUp = useCallback(() => {
    if (!drag.current) return;
    drag.current = null;
    store.endGesture();
    onCommit?.();
  }, [onCommit]);

  /**
   * Cancelación del gesto (el sistema se lleva el puntero, se pierde la
   * captura, entra un menú nativo…). Sin esto el arrastre quedaba "pegado" y
   * la perilla seguía moviéndose con el simple hover.
   */
  const onPointerCancel = useCallback(() => {
    if (!drag.current) return;
    drag.current = null;
    store.endGesture();
    onCommit?.();
  }, [onCommit]);

  const onDoubleClick = useCallback(() => {
    if (defaultValue !== undefined) {
      emit(defaultValue);
      onCommit?.();
    }
  }, [defaultValue, emit, onCommit]);

  const onWheel = useCallback(
    (e: React.WheelEvent) => {
      const dir = wheelSteps(e.deltaY);
      if (dir === 0) return;
      const step = e.shiftKey ? KNOB_STEPS.alt : KNOB_STEPS.step;
      emit(fromNorm(norm + dir * step, min, max, curve));
      onCommit?.();
    },
    [norm, emit, onCommit, min, max, curve],
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const action = sliderKeyAction(e.key, e.shiftKey, KNOB_STEPS);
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

  const shown = format ? format(value) : `${round3(value)}${unit ? ` ${unit}` : ''}`;
  const r = size / 2 - 3;

  const hint = paramRef ? tr(' · clic derecho: automatización / LFO', ' · right-click: automation / LFO') : '';

  return (
    <div
      className="knob"
      style={{ width: size + 8 }}
      title={`${`${label ?? ''} ${shown}`.trim()}${hint}`}
    >
      <svg
        width={size}
        height={size}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={shown}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onLostPointerCapture={onPointerCancel}
        onDoubleClick={onDoubleClick}
        onWheel={onWheel}
        onContextMenu={onContextMenu}
        className="knob-svg"
      >
        <circle cx={size / 2} cy={size / 2} r={r} className="knob-body" />
        {/* A 0 % no hay arco: con longitud cero, el extremo redondeado
            dejaba un punto suelto (C-24). */}
        {knobArcVisible(norm) && (
          <path d={arcPath(size / 2, size / 2, r + 2, -135, angle)} className="knob-arc" />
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

/**
 * ¿Hay arco que pintar? Por debajo de medio grado de recorrido (1/540 del
 * total) el trazo es un punto: el `stroke-linecap: round` lo convierte en una
 * bolita suelta en el arranque del dial.
 */
export function knobArcVisible(norm: number): boolean {
  return norm * 270 >= 0.5;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function arcPath(cx: number, cy: number, r: number, fromDeg: number, toDeg: number): string {
  const a0 = ((fromDeg - 90) * Math.PI) / 180;
  const a1 = ((toDeg - 90) * Math.PI) / 180;
  const large = Math.abs(toDeg - fromDeg) > 180 ? 1 : 0;
  return `M ${cx + r * Math.cos(a0)} ${cy + r * Math.sin(a0)} A ${r} ${r} 0 ${large} 1 ${cx + r * Math.cos(a1)} ${cy + r * Math.sin(a1)}`;
}
