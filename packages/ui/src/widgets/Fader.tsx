/**
 * Fader vertical del mixer: dB reales, doble clic = 0 dB.
 * Con `paramRef` avisa del movimiento y abre el menú de automatización/LFO,
 * igual que la perilla.
 *
 * - Agarrar el PULGAR arrastra en relativo; solo el clic en el carril salta
 *   a esa posición (03-H20): antes, agarrarlo 3 px por encima de su centro
 *   ya movía el volumen.
 * - Teclado y lector de pantalla (03-H13): `role="slider"` con el valor en dB,
 *   ↑/↓ un paso (Mayús = fino), RePág/AvPág, Inicio = 0 dB, Fin = máximo.
 *   Rueda: un paso por clic.
 * - Un arrastre es UN paso de undo (`store.beginGesture`/`endGesture`, 03-H3).
 */

import { useCallback, useRef, useState } from 'react';
import { gainToDb, tr, type ParamRef } from '@orbit/core';
import { touchParam } from '../state/param-touch';
import { store } from '../state/app';
import { capturePointer } from './pointer';
import { ParamMenu } from './ParamMenu';
import { applySliderAction, FADER_STEPS, sliderKeyAction, wheelSteps } from './slider-keys';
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
function posToGain(pos: number): number {
  return Math.pow(pos, 1.8) * 2;
}

function gainToPos(gain: number): number {
  return Math.pow(Math.min(2, Math.max(0, gain)) / 2, 1 / 1.8);
}

export function Fader({ value, height = 160, onChange, onCommit, paramRef }: FaderProps) {
  const track = useRef<HTMLDivElement>(null);
  /**
   * Arrastre en curso. `grab` = se agarró el pulgar: la posición se mueve en
   * RELATIVO desde donde estaba; sin él (clic en el carril), sigue al puntero.
   */
  const drag = useRef<{ grab: { startY: number; startPos: number } | null } | null>(null);
  // El ancla del menú es el propio fader: dice en qué ventana pintarlo.
  const [menu, setMenu] = useState<{ x: number; y: number; anchor: Element } | null>(null);

  const emit = useCallback(
    (gain: number) => {
      onChange(gain);
      if (paramRef) touchParam(paramRef);
    },
    [onChange, paramRef],
  );

  const setFromClientY = useCallback(
    (clientY: number) => {
      const el = track.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const d = drag.current;
      const pos = d?.grab
        ? d.grab.startPos + (d.grab.startY - clientY) / Math.max(1, rect.height)
        : 1 - (clientY - rect.top) / rect.height;
      emit(posToGain(Math.min(1, Math.max(0, pos))));
    },
    [emit],
  );

  const pos = gainToPos(value);
  const db = gainToDb(value);
  const dbText = `${db <= -96 ? '-∞' : db.toFixed(1)} dB`;

  const end = () => {
    if (!drag.current) return;
    drag.current = null;
    store.endGesture();
    onCommit?.();
  };

  return (
    <div
      className="fader"
      style={{ height }}
      ref={track}
      title={dbText}
      role="slider"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={tr('Volumen', 'Volume')}
      aria-valuemin={0}
      aria-valuemax={2}
      aria-valuenow={value}
      aria-valuetext={dbText}
      onKeyDown={(e) => {
        const action = sliderKeyAction(e.key, e.shiftKey, FADER_STEPS);
        if (!action) return;
        e.preventDefault();
        e.stopPropagation();
        emit(action.kind === 'home' ? 1 : posToGain(applySliderAction(action, pos, 0, 1)));
        onCommit?.();
      }}
      onWheel={(e) => {
        const dir = wheelSteps(e.deltaY);
        if (dir === 0) return;
        const step = e.shiftKey ? FADER_STEPS.alt : FADER_STEPS.step;
        emit(posToGain(Math.min(1, Math.max(0, pos + dir * step))));
        onCommit?.();
      }}
      onPointerDown={(e) => {
        // El clic derecho abre el menú de automatización (M9); antes este
        // gesto empezaba a mover el fader y el menú se abría con el volumen ya
        // cambiado. Solo el botón izquierdo arrastra.
        if (e.button !== 0) return;
        // currentTarget (el carril entero), no e.target: el pulgar y la pista
        // son hijos que React redibuja al mover, y capturar sobre ellos deja
        // el gesto colgado en cuanto se reemplaza el nodo.
        capturePointer(e.currentTarget, e.pointerId);
        e.currentTarget.focus({ preventScroll: true });
        const onThumb = (e.target as Element).closest?.('.fader-thumb') !== null;
        drag.current = { grab: onThumb ? { startY: e.clientY, startPos: pos } : null };
        store.beginGesture();
        if (!onThumb) setFromClientY(e.clientY);
      }}
      onPointerMove={(e) => {
        if (drag.current) setFromClientY(e.clientY);
      }}
      onPointerUp={end}
      // Gesto cancelado o captura perdida: soltar igual, o el fader se quedaba
      // "pegado" al puntero y se movía con el simple hover.
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => {
        emit(1);
        onCommit?.();
      }}
      onContextMenu={(e) => {
        if (!paramRef) return;
        e.preventDefault();
        e.stopPropagation();
        // MenuPortal se encarga de medirlo y meterlo dentro de SU ventana.
        setMenu({ x: e.clientX, y: e.clientY, anchor: e.currentTarget });
      }}
    >
      <div className="fader-track" />
      <div className="fader-thumb" style={{ bottom: `calc(${pos * 100}% - 7px)` }} />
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
