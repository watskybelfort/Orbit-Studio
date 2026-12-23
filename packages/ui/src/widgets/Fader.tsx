/**
 * Fader vertical del mixer: dB reales, doble clic = 0 dB.
 * Con `paramRef` avisa del movimiento y abre el menú de automatización/LFO,
 * igual que la perilla.
 *
 * - Agarrar el PULGAR lo mueve desde donde está; solo el clic en el carril lo
 *   lleva a ese punto. Se decide por geometría (`faderPress`), no por a quién
 *   le llegó el clic: el CSS del pulgar ya anuló esa pregunta una vez y el
 *   volumen saltaba al agarrarlo (IOS-02).
 * - Mayús o Ctrl, fino. Alt y clic, botón central o doble clic, 0 dB.
 * - Teclado y lector de pantalla (03-H13): `role="slider"` con el valor en dB,
 *   ↑/↓ un paso (Mayús = fino), RePág/AvPág, Inicio = 0 dB, Fin = máximo.
 *   Rueda: un paso por clic.
 * - Un arrastre es UN paso de Deshacer (`drag-gesture.ts`, 03-H3).
 */

import { useCallback, useRef, useState } from 'react';
import { gainToDb, tr, type ParamRef } from '@orbit/core';
import { touchParam } from '../state/param-touch';
import { faderPress, isFine } from './drag-value';
import { ParamMenu } from './ParamMenu';
import { applySliderAction, FADER_STEPS, sliderKeyAction, wheelSteps } from './slider-keys';
import { dragProps, useDragGesture } from './use-drag-gesture';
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
  const track = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLDivElement>(null);
  /** Alto del carril al pulsar: medirlo en cada movimiento obligaría a recolocar la página. */
  const travel = useRef(height);
  // El ancla del menú es el propio fader: dice en qué ventana pintarlo.
  const [menu, setMenu] = useState<{ x: number; y: number; anchor: Element } | null>(null);

  /** Último valor conocido: mandar el que ya hay dejaría un Deshacer que no hace nada. */
  const known = useRef(value);
  known.current = value;

  const emit = useCallback(
    (gain: number) => {
      if (gain !== known.current) {
        known.current = gain;
        onChange(gain);
      }
      if (paramRef) touchParam(paramRef);
    },
    [onChange, paramRef],
  );

  const pos = gainToPos(value);
  const db = gainToDb(value);
  const dbText = `${db <= -96 ? '-∞' : db.toFixed(1)} dB`;

  const toUnity = () => {
    emit(1);
    onCommit?.();
  };

  const gesture = useDragGesture({
    // El pulgar va bajo el puntero: lo que se mueve la mano es lo que se mueve él.
    rule: () => ({ travel: travel.current, follow: true }),
    press: (e) => {
      const rect = e.currentTarget.getBoundingClientRect();
      travel.current = Math.max(1, rect.height);
      const press = faderPress(e.clientY - rect.top, {
        position: pos,
        height: rect.height,
        thumb: thumb.current?.offsetHeight ?? 0,
      });
      if (!press.grabbed) emit(posToGain(press.position));
      return press.position;
    },
    move: (position) => emit(posToGain(position)),
    factory: toUnity,
    end: onCommit,
  });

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
        const action = sliderKeyAction(e.key, isFine(e), FADER_STEPS);
        if (!action) return;
        e.preventDefault();
        e.stopPropagation();
        emit(action.kind === 'home' ? 1 : posToGain(applySliderAction(action, pos, 0, 1)));
        onCommit?.();
      }}
      onWheel={(e) => {
        const dir = wheelSteps(e);
        if (dir === 0) return;
        const step = isFine(e) ? FADER_STEPS.alt : FADER_STEPS.step;
        emit(posToGain(Math.min(1, Math.max(0, pos + dir * step))));
        onCommit?.();
      }}
      {...dragProps(gesture)}
      onDoubleClick={toUnity}
      onContextMenu={(e) => {
        if (!paramRef) return;
        e.preventDefault();
        e.stopPropagation();
        // MenuPortal se encarga de medirlo y meterlo dentro de SU ventana.
        setMenu({ x: e.clientX, y: e.clientY, anchor: e.currentTarget });
      }}
    >
      <div className="fader-track" />
      <div className="fader-thumb" ref={thumb} style={{ bottom: `calc(${pos * 100}% - 7px)` }} />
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
