/**
 * Número arrastrable (BPM, longitudes): drag vertical, doble clic = teclear.
 *
 * También con teclado, rueda y lector de pantalla (C-21, 03-H13): se enfoca
 * con Tab y es un `role="slider"`; ↑/↓ un paso (Mayús = ×10), RePág/AvPág
 * ×10, Inicio/Fin a los límites, Intro (o F2) para teclearlo; la rueda, un
 * paso por clic. El tooltip dice cómo se usa, que antes no lo decía nadie.
 *
 * Un arrastre es UN paso de undo (`store.beginGesture`/`endGesture`, 03-H3).
 */

import { useCallback, useRef, useState } from 'react';
import { tr } from '@orbit/core';
import { store } from '../state/app';
import { capturePointer } from './pointer';
import { applySliderAction, scrubberSteps, sliderKeyAction, wheelSteps } from './slider-keys';
import './widgets.css';

export interface NumberScrubberProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  decimals?: number;
  /** Paso del arrastre (por defecto = step); el valor tecleado sigue usando step. */
  dragStep?: number;
  suffix?: string;
  /** Qué número es («Tempo»): lo lee el lector de pantalla y encabeza el tooltip. */
  label?: string;
  onChange: (v: number) => void;
  onCommit?: () => void;
}

/** Cómo se usa, para el tooltip. */
export const SCRUBBER_HINT = tr(
  'Arrastra o doble clic para escribir · flechas y rueda: un paso (Mayús ×10)',
  'Drag or double-click to type · arrows and wheel: one step (Shift ×10)',
);

export function NumberScrubber({
  value,
  min,
  max,
  step = 1,
  decimals = 0,
  dragStep = step,
  suffix,
  label,
  onChange,
  onCommit,
}: NumberScrubberProps) {
  const drag = useRef<{ startY: number; startValue: number } | null>(null);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  /**
   * Esc al teclear = descartar. Se marca antes de desmontar el campo porque
   * Chromium dispara `blur` al quitarlo, y ese blur confirmaba el valor.
   */
  const cancelled = useRef(false);

  const clamp = useCallback(
    // parseFloat(toFixed) limpia el ruido de coma flotante con steps decimales (0.1).
    (v: number) =>
      Math.min(max, Math.max(min, parseFloat((Math.round(v / step) * step).toFixed(6)))),
    [min, max, step],
  );

  if (editing) {
    return (
      <input
        className="scrubber-input"
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          if (cancelled.current) {
            cancelled.current = false;
            setEditing(false);
            return;
          }
          const parsed = parseFloat(text.replace(',', '.'));
          if (!Number.isNaN(parsed)) {
            onChange(clamp(parsed));
            onCommit?.();
          }
          setEditing(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            cancelled.current = true;
            setEditing(false);
          }
          e.stopPropagation();
        }}
      />
    );
  }

  const startTyping = () => {
    cancelled.current = false;
    setText(String(value));
    setEditing(true);
  };

  const shown = value.toFixed(decimals);
  const steps = scrubberSteps(step);

  return (
    <span
      className="scrubber"
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={`${shown}${suffix ? ` ${suffix}` : ''}`}
      title={label ? `${label} · ${SCRUBBER_HINT}` : SCRUBBER_HINT}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === 'F2') {
          e.preventDefault();
          e.stopPropagation();
          startTyping();
          return;
        }
        const action = sliderKeyAction(e.key, e.shiftKey, steps);
        if (!action) return;
        e.preventDefault();
        // Que la flecha no la use también el editor de debajo (mover notas…).
        e.stopPropagation();
        onChange(clamp(applySliderAction(action, value, min, max)));
        onCommit?.();
      }}
      onWheel={(e) => {
        const dir = wheelSteps(e.deltaY);
        if (dir === 0) return;
        onChange(clamp(value + dir * (e.shiftKey ? steps.alt : steps.step)));
        onCommit?.();
      }}
      onPointerDown={(e) => {
        // El botón derecho abre el menú contextual del campo; no es un gesto
        // para cambiar el valor (misma regla que faders y lienzos).
        if (e.button !== 0) return;
        // currentTarget: e.target puede ser el <span> del sufijo, y capturar
        // sobre un hijo que se repinta deja el arrastre a medias.
        capturePointer(e.currentTarget, e.pointerId);
        drag.current = { startY: e.clientY, startValue: value };
        store.beginGesture();
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const perPixel = e.shiftKey ? dragStep / 10 : dragStep;
        onChange(clamp(drag.current.startValue + (drag.current.startY - e.clientY) * perPixel));
      }}
      onPointerUp={() => {
        if (!drag.current) return;
        drag.current = null;
        store.endGesture();
        onCommit?.();
      }}
      // Gesto cancelado: soltar igual, o el número seguía moviéndose con el
      // puntero sin ningún botón pulsado.
      onPointerCancel={() => {
        if (!drag.current) return;
        drag.current = null;
        store.endGesture();
        onCommit?.();
      }}
      onLostPointerCapture={() => {
        if (!drag.current) return;
        drag.current = null;
        store.endGesture();
        onCommit?.();
      }}
      onDoubleClick={startTyping}
    >
      {shown}
      {suffix && <span className="scrubber-suffix">{suffix}</span>}
    </span>
  );
}
