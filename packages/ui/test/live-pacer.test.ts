/** El freno de los arrastres: un cambio por cuadro visible, sin perder dónde se soltó. */
import { describe, expect, it } from 'vitest';
import { livePacer, type PacerClock } from '../src/widgets/live-pacer';
import { DragGesture, type DragPointerEvent } from '../src/widgets/drag-gesture';

function fakeClock() {
  let now = 0;
  let next: (() => void) | null = null;
  const clock: PacerClock = { now: () => now, request: (cb) => ((next = cb), 1), cancel: () => { next = null; } };
  /** Pasa el tiempo y da un fotograma. */
  const frame = (ms: number): void => {
    now += ms;
    const cb = next;
    next = null;
    cb?.();
  };
  return { clock, frame };
}

describe('livePacer', () => {
  it('el primero entra en el acto y, dentro del mismo cuadro, solo cuenta el último', () => {
    const { clock, frame } = fakeClock();
    const pacer = livePacer(clock);
    const seen: number[] = [];
    for (const v of [1, 2, 3]) pacer.offer(() => seen.push(v));
    expect(seen).toEqual([1]);
    frame(4);
    expect(seen).toEqual([1]);
    frame(12);
    expect(seen).toEqual([1, 3]);
    frame(16);
    expect(seen).toEqual([1, 3]);
  });

  it('un ratón a 240 Hz no pasa de 75 cambios por segundo', () => {
    const { clock, frame } = fakeClock();
    const pacer = livePacer(clock);
    let runs = 0;
    for (let i = 0; i < 240; i++) {
      pacer.offer(() => runs++);
      frame(1000 / 240);
    }
    expect(runs).toBeGreaterThan(60);
    expect(runs).toBeLessThan(75);
  });

  it('al soltar se aplica lo que esperaba, antes de cerrar el paso de Deshacer', () => {
    const { clock } = fakeClock();
    const log: string[] = [];
    const gesture = new DragGesture(
      { beginGesture: () => log.push('empieza'), endGesture: () => log.push('acaba') },
      () => ({ rule: () => ({ travel: 100 }), press: () => 0.5, move: (p) => log.push(p.toFixed(2)) }),
      () => 1,
      livePacer(clock),
    );
    const at = (clientY: number): DragPointerEvent => ({
      button: 0, pointerId: 1, pointerType: 'touch', clientX: 0, clientY, movementX: 0, movementY: 0,
      shiftKey: false, ctrlKey: false, altKey: false, preventDefault: () => undefined,
      currentTarget: { setPointerCapture: () => undefined, focus: () => undefined },
    });
    gesture.onPointerDown(at(100));
    gesture.onPointerMove(at(90));
    gesture.onPointerMove(at(80));
    gesture.onPointerMove(at(70));
    expect(log).toHaveLength(2);
    gesture.onPointerUp(at(70));
    expect(log).toHaveLength(4);
    expect(log.at(-1)).toBe('acaba');
    expect(log[2]).not.toBe(log[1]);
  });
});
