import { describe, expect, it } from 'vitest';
import { withRepeat, type Note } from '@orbit/core';
import { isMelodic } from '../src/editors/rack/steps';
import { isReady, READY_ROLLS, rollBars, rollingOver, stepWithRoll, wheelChange, WheelNotches } from '../src/editors/rolls/rolls';

const step = (id: string, at: number, extra: Partial<Note> = {}): Note => ({
  id, start: at * 0.25, duration: 0.25, key: 42, velocity: 0.8, pan: 0, slide: false, ...extra,
});

describe('las rayas del redoble en los pasos', () => {
  it('un tresillo en dos pasos pinta dos golpes en uno y uno en el otro', () => {
    const bars = rollBars([step('a', 4, { duration: 0.5, repeat: { hits: 3 } })], 16);
    expect([...bars.keys()]).toEqual([4, 5]);
    expect(bars.get(4)!.map((b) => Number(b.left.toFixed(3)))).toEqual([0, 0.667]);
    expect(bars.get(5)!.map((b) => Number(b.left.toFixed(3)))).toEqual([0.333]);
  });

  it('un paso normal no lleva rayas, y no se pinta fuera del patrón', () => {
    expect(rollBars([step('a', 0)], 16).size).toBe(0);
    expect([...rollBars([step('a', 15, { duration: 1, repeat: { hits: 4 } })], 16).keys()]).toEqual([15]);
  });

  it('el paso tapado sabe de qué redoble es, y el que lo empieza no cuenta', () => {
    const notes = [step('a', 4, { duration: 1, repeat: { hits: 4 } })];
    expect([4, 5, 7, 8].map((s) => rollingOver(notes, s)?.id)).toEqual([undefined, 'a', 'a', undefined]);
  });
});

it('un redoble de hasta cuatro pasos sigue siendo un paso del rack; una nota larga, no', () => {
  expect(isMelodic(step('a', 0, { duration: 1, repeat: { hits: 4 } }))).toBe(false);
  expect(isMelodic(step('a', 0, { duration: 2, repeat: { hits: 4 } }))).toBe(true);
  expect(isMelodic(step('a', 0, { duration: 1 }))).toBe(true);
  // Al quitar los golpes vuelve a un paso, o la fila entera pasaría a modo melodía.
  expect(stepWithRoll(step('a', 0, { duration: 1, repeat: { hits: 4 } }), { hits: 1 })).toEqual(step('a', 0));
  expect(isMelodic(step('a', 0, { duration: 1, slide: true, repeat: { hits: 4 } }))).toBe(true);
});

describe('la rueda', () => {
  it('sube y baja los golpes, y la fuerza solo de un redoble que ya hay', () => {
    expect(wheelChange(step('a', 0), 1, false)).toEqual({ hits: 2 });
    expect(wheelChange(step('a', 0, { repeat: { hits: 2 } }), -1, false)).toEqual({ hits: 1 });
    expect(wheelChange(step('a', 0), 1, true)).toBeNull();
    expect(wheelChange(step('a', 0, { repeat: { hits: 4, ramp: 0.9 } }), 1, true)).toEqual({ ramp: 1 });
  });

  it('cuenta un clic por muesca de ratón y junta lo que manda un trackpad', () => {
    const w = new WheelNotches();
    const e = (deltaY: number, timeStamp: number, deltaX = 0) => ({ deltaX, deltaY, deltaMode: 0, timeStamp });
    expect(w.push(e(-100, 0))).toBe(1);
    expect(w.push(e(0, 10, 100))).toBe(-1);
    expect([20, 30, 40, 50, 60, 70].map((t) => w.push(e(-10, t)))).toEqual([0, 0, 0, 0, 0, 1]);
  });
});

it('los hechos se reconocen al ponerlos', () => {
  for (const r of READY_ROLLS) {
    const note = withRepeat(step('a', 0), { hits: r.hits, duration: r.duration, ramp: r.ramp, pitch: r.pitch });
    expect(READY_ROLLS.filter((x) => isReady(note, x)).map((x) => x.id)).toEqual([r.id]);
  }
});
