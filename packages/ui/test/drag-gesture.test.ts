/**
 * El gesto entero —pulsar, mover, soltar— que comparten perilla, fader y
 * número, con eventos de mentira y sin DOM: qué emite, cuándo abre y cierra el
 * paso de Deshacer y con qué botones arrastra.
 */

import { describe, expect, it } from 'vitest';
import { DragGesture, type DragElement, type DragPointerEvent } from '../src/widgets/drag-gesture';
import { KNOB_TRAVEL } from '../src/widgets/drag-value';

interface Probe {
  gesture: DragGesture;
  /** Lo que emitió, en orden. */
  out: number[];
  /** Pasos de Deshacer abiertos y cerrados. */
  log: string[];
  event: (over?: Partial<DragPointerEvent>) => DragPointerEvent;
  captured: number[];
}

/** Una perilla de 0 a 1 que empieza en 0,5. */
function knob(over: { factory?: boolean } = {}): Probe {
  const out: number[] = [];
  const log: string[] = [];
  const captured: number[] = [];
  let position = 0.5;
  const el: DragElement = {
    setPointerCapture: (id: number) => void captured.push(id),
    focus: () => void log.push('foco'),
  };
  const gesture = new DragGesture(
    {
      beginGesture: () => void log.push('abre'),
      endGesture: () => void log.push('cierra'),
    },
    () => ({
      rule: () => ({ travel: KNOB_TRAVEL }),
      press: () => position,
      move: (next) => {
        position = next;
        out.push(next);
      },
      factory: over.factory === false ? undefined : () => void log.push('fábrica'),
      end: () => void log.push('fin'),
    }),
  );
  return {
    gesture,
    out,
    log,
    captured,
    event: (e = {}) => ({
      button: 0,
      pointerId: 1,
      pointerType: 'mouse',
      clientY: 100,
      movementX: 0,
      movementY: 0,
      shiftKey: false,
      ctrlKey: false,
      altKey: false,
      currentTarget: el,
      preventDefault: () => undefined,
      ...e,
    }),
  };
}

describe('un arrastre', () => {
  it('captura el puntero, abre un paso de Deshacer y lo cierra una sola vez', () => {
    const k = knob();
    k.gesture.onPointerDown(k.event());
    k.gesture.onPointerMove(k.event({ clientY: 80 }));
    k.gesture.onPointerMove(k.event({ clientY: 60 }));
    k.gesture.onPointerUp(k.event({ clientY: 60 }));
    // El navegador suelta la captura después: no puede cerrarlo dos veces.
    k.gesture.onLostPointerCapture(k.event({ clientY: 60 }));
    expect(k.captured).toEqual([1]);
    expect(k.log).toEqual(['foco', 'abre', 'cierra', 'fin']);
    expect(k.out.map((v) => Math.round(v * 1000) / 1000)).toEqual([0.6, 0.7]);
  });

  it('pulsar y soltar sin mover no cambia nada', () => {
    const k = knob();
    k.gesture.onPointerDown(k.event());
    k.gesture.onPointerUp(k.event());
    expect(k.out).toEqual([]);
  });

  it('Mayús y Ctrl afinan sin saltos en mitad del gesto', () => {
    const k = knob();
    k.gesture.onPointerDown(k.event());
    k.gesture.onPointerMove(k.event({ clientY: 80 }));
    k.gesture.onPointerMove(k.event({ clientY: 79, shiftKey: true }));
    k.gesture.onPointerMove(k.event({ clientY: 78, ctrlKey: true }));
    k.gesture.onPointerMove(k.event({ clientY: 77 }));
    const steps = k.out.map((v, i) => v - (k.out[i - 1] ?? 0.5));
    expect(steps[0]).toBeCloseTo(0.1, 9);
    expect(steps[1]).toBeCloseTo(1 / 1200, 9);
    expect(steps[2]).toBeCloseTo(1 / 1200, 9);
    expect(steps[3]).toBeCloseTo(1 / 200, 9);
  });

  it('si el sistema se lleva el puntero, el gesto se cierra y no queda pegado', () => {
    const k = knob();
    k.gesture.onPointerDown(k.event());
    k.gesture.onPointerCancel(k.event());
    k.gesture.onPointerMove(k.event({ clientY: 0 }));
    expect(k.log).toEqual(['foco', 'abre', 'cierra', 'fin']);
    expect(k.out).toEqual([]);
  });

  it('un segundo dedo no mueve lo que ya lleva el primero', () => {
    const k = knob();
    k.gesture.onPointerDown(k.event({ pointerType: 'touch', pointerId: 1 }));
    k.gesture.onPointerMove(k.event({ pointerType: 'touch', pointerId: 2, clientY: 0 }));
    k.gesture.onPointerUp(k.event({ pointerType: 'touch', pointerId: 2 }));
    expect(k.out).toEqual([]);
    expect(k.gesture.active).toBe(true);
  });

  it('desmontar el control a mitad cierra el paso de Deshacer', () => {
    const k = knob();
    k.gesture.onPointerDown(k.event());
    k.gesture.dispose();
    expect(k.log).toEqual(['foco', 'abre', 'cierra']);
    expect(k.gesture.active).toBe(false);
  });
});

describe('con qué botón', () => {
  it('el derecho es del menú: no arrastra ni abre gesto (03-H14)', () => {
    const k = knob();
    k.gesture.onPointerDown(k.event({ button: 2 }));
    k.gesture.onPointerMove(k.event({ clientY: 20 }));
    expect(k.out).toEqual([]);
    expect(k.log).toEqual([]);
  });

  it('Alt y clic, y el botón central, vuelven al valor de fábrica sin arrastrar', () => {
    for (const how of [{ altKey: true }, { button: 1 }]) {
      const k = knob();
      k.gesture.onPointerDown(k.event(how));
      k.gesture.onPointerMove(k.event({ ...how, clientY: 20 }));
      expect(k.log).toEqual(['fábrica']);
      expect(k.out).toEqual([]);
    }
  });

  it('sin valor de fábrica, Alt y clic arrastra como siempre y el central no hace nada', () => {
    const alt = knob({ factory: false });
    alt.gesture.onPointerDown(alt.event({ altKey: true }));
    alt.gesture.onPointerMove(alt.event({ altKey: true, clientY: 80 }));
    expect(alt.out).toHaveLength(1);
    const middle = knob({ factory: false });
    middle.gesture.onPointerDown(middle.event({ button: 1 }));
    expect(middle.gesture.active).toBe(false);
  });
});
