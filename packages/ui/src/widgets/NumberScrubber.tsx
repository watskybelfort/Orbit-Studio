/**
 * Número arrastrable (BPM, longitudes): drag vertical, doble clic = teclear.
 *
 * También con teclado, rueda y lector de pantalla (C-21, 03-H13): se enfoca
 * con Tab y es un `role="slider"`; ↑/↓ un paso, RePág/AvPág ×10, Inicio/Fin a
 * los límites, Intro (o F2) para teclearlo; la rueda, un paso por clic. Mayús o
 * Ctrl significan fino en los tres: arrastrar, rueda y flechas (IOS-01). El
 * tooltip dice cómo se usa, que antes no lo decía nadie.
 *
 * Un arrastre es UN paso de Deshacer (`drag-gesture.ts`, 03-H3).
 */

import { useCallback, useRef, useState } from 'react';
import { formatNumber, tr } from '@orbit/core';
import { isFine } from './drag-value';
import { applySliderAction, scrubberSteps, sliderKeyAction, wheelSteps } from './slider-keys';
import { dragProps, useDragGesture } from './use-drag-gesture';
import { readNumber } from './value-parse';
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
  'Arrastra o doble clic para escribir · flechas y rueda: un paso (Mayús, fino)',
  'Drag or double-click to type · arrows and wheel: one step (Shift: fine)',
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

  /** Último valor conocido: mandar el que ya hay dejaría un Deshacer que no hace nada. */
  const known = useRef(value);
  known.current = value;
  const emit = (v: number) => {
    const next = clamp(v);
    if (next === known.current) return;
    known.current = next;
    onChange(next);
  };

  const gesture = useDragGesture({
    rule: () => ({ travel: 1 / dragStep, fine: 10, min, max }),
    press: () => value,
    move: emit,
    end: onCommit,
  });

  if (editing) {
    return (
      <input
        className="scrubber-input"
        // Su Esc deshace lo escrito; el siguiente ya cierra el menú de alrededor.
        data-escape="own"
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          if (cancelled.current) {
            cancelled.current = false;
            setEditing(false);
            return;
          }
          const typed = readNumber(text);
          if (typed !== null) {
            emit(typed);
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
    // Con sus decimales justos: «92,5», no «92.5» ni «92,50».
    setText(formatNumber(value, 6, { trim: true }));
    setEditing(true);
  };

  const shown = formatNumber(value, decimals);
  const steps = scrubberSteps(step, dragStep);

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
        const action = sliderKeyAction(e.key, isFine(e), steps);
        if (!action) return;
        e.preventDefault();
        // Que la flecha no la use también el editor de debajo (mover notas…).
        e.stopPropagation();
        emit(applySliderAction(action, value, min, max));
        onCommit?.();
      }}
      onWheel={(e) => {
        const dir = wheelSteps(e);
        if (dir === 0) return;
        emit(value + dir * (isFine(e) ? steps.alt : steps.step));
        onCommit?.();
      }}
      {...dragProps(gesture)}
      onDoubleClick={startTyping}
    >
      {shown}
      {suffix && <span className="scrubber-suffix">{suffix}</span>}
    </span>
  );
}
