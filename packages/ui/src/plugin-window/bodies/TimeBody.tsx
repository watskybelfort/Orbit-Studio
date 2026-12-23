/**
 * Los pads de Orbit Tiempo (PRO-15): cada uno es un modo con su trozo. Tocarlo lo deja puesto; mantenerlo pulsado lo
 * dispara ahí mismo, a compás, mande lo que mande «Cuándo». «Probar» hace lo mismo con lo que ya está puesto.
 */

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { tr } from '@orbit/core';
import type { GraphProps, SlotControls } from '../controls';
import { TimePlot } from './TimePlot';
import { TIME_PADS, isPad, type TimePad } from './time-pads';

/** Pulsado con el ratón o con el teclado, mientras dure. Un gesto entero es un solo paso de Deshacer. */
function useHold(controls: SlotControls): { held: string | null; props(id: string, values: Readonly<Record<string, number>>, what: string): object } {
  const [held, setHeld] = useState<string | null>(null);
  const live = useRef<{ release: () => void } | null>(null);
  const latest = useRef(controls);
  latest.current = controls;
  const press = (id: string, values: Readonly<Record<string, number>>, what: string): void => {
    if (live.current) return;
    const gesture = `pad:${Date.now()}`;
    latest.current.set({ ...values, fire: 1 }, what, gesture);
    live.current = { release: () => latest.current.set({ fire: 0 }, what, gesture) };
    setHeld(id);
  };
  const release = (): void => {
    live.current?.release();
    live.current = null;
    setHeld(null);
  };
  // Cerrar la ventana con un pad pulsado no lo deja sonando.
  useEffect(() => () => live.current?.release(), []);
  return {
    held,
    props: (id, values, what) => ({
      onPointerDown: (e: PointerEvent) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        press(id, values, what);
      },
      onLostPointerCapture: release,
      onKeyDown: (e: KeyboardEvent) => {
        if (e.key !== ' ' && e.key !== 'Enter') return;
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) press(id, values, what);
      },
      onKeyUp: (e: KeyboardEvent) => {
        if (e.key === ' ' || e.key === 'Enter') release();
      },
      onBlur: release,
    }),
  };
}

export function TimeBody({ id, controls, params, live }: GraphProps) {
  const { held, props } = useHold(controls);
  const name = (pad: TimePad): string => pad.name;
  return (
    <>
      <TimePlot id={id} params={params} live={live} />
      <div className="time-pads">
        <div className="time-pad-grid" role="group" aria-label={tr('Qué hace con el tiempo', 'What it does with time')}>
          {TIME_PADS.map((pad) => {
            const on = isPad(pad, params);
            return (
              <button
                key={pad.id}
                type="button"
                className={`time-pad${on ? ' is-on' : ''}${held === pad.id ? ' is-held' : ''}`}
                aria-pressed={on}
                title={tr(`${name(pad)}. Un toque lo deja puesto; mantenlo pulsado para dispararlo ya.`, `${name(pad)}. Tap to leave it on; hold to fire it now.`)}
                {...props(pad.id, pad.values, name(pad))}
              >
                {name(pad)}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className={`time-try${held === 'try' ? ' is-held' : ''}`}
          title={tr('Con el tema sonando, mantenlo pulsado para oírlo sin esperar a su compás.', 'With the song playing, hold to hear it without waiting for its bar.')}
          {...props('try', {}, tr('Probar', 'Try'))}
        >
          {tr('Probar', 'Try')}
        </button>
      </div>
    </>
  );
}
