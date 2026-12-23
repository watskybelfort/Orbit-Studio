/** Orbit Drive (DSP-17): a 4x saturar no inventa notas, «Igualar volumen» iguala, y sin tocarlo suena como siempre. */

import { defaultEffectParams, freshEffectParams } from '@orbit/core';
import { describe, expect, it } from 'vitest';
import { drums, firstGap, lin, makeFx, peak, rms, runFx, sine, SR, toDb, toneLevel } from './fx-rig';

const LATENCY = [0, 32, 36];
const kit = drums(2);

/** Lo que no es el tono ni sus armónicos, respecto al tono. */
function alias(y: Float32Array, hz: number): number {
  const from = 9600;
  let sum = 0;
  for (let bin = 2; bin < 2000; bin++) {
    const f = bin * 10;
    if (f % hz === 0) continue;
    sum += toneLevel(y, f, from, 4800) ** 2;
  }
  return toDb(Math.sqrt(sum) / toneLevel(y, hz, from, 4800));
}

describe('a 4x saturar no inventa notas', () => {
  it.each([
    ['Suave', 0, 0.4, 4000, -23, -116],
    ['Suave', 0, 1, 12000, -17, -76],
    ['Dura', 1, 0.4, 12000, -33, -80],
    ['Dura', 1, 1, 12000, -18.6, -79],
    ['Plegada', 2, 0.4, 4000, -10.8, -72],
    ['Plegada', 2, 1, 12000, -0.3, -53],
  ])('%s, modo %i, a %f', (_name, mode, drive, tone, before, after) => {
    const at = (quality: number) => alias(runFx(makeFx('distortion', { mode, drive, tone, quality }), sine(5000, -6, 14400))[0], 5000);
    expect(at(0)).toBeGreaterThan(before - 2);
    expect(at(2)).toBeLessThan(after);
  });

  it.each([1, 2])('calidad %i: es la misma curva, a su hora', (quality) => {
    for (const mode of [0, 1, 2]) {
      const p = { mode, drive: 0.3, tone: 12000 };
      const x = sine(110, -12, 14400);
      const unit = makeFx('distortion', { ...p, quality });
      expect(unit.latency).toBe(LATENCY[quality]);
      const [y] = runFx(unit, x);
      const [old] = runFx(makeFx('distortion', p), x);
      let sum = 0;
      for (let i = 4800; i < x.length; i++) sum += (y[i]! - old[i - unit.latency!]!) ** 2;
      expect(toDb(Math.sqrt(sum / (x.length - 4800)) / rms(old, 4800)), `modo ${mode}`).toBeLessThan(-34);
    }
  });
});

describe('«Igualar volumen»', () => {
  it('en los tres modos y con cualquier Drive, un tono de −12 dB sale a −12', () => {
    for (const quality of [0, 2]) {
      for (const mode of [0, 1, 2]) {
        for (const drive of [0, 0.2, 0.6, 1]) {
          const [y] = runFx(makeFx('distortion', { mode, drive, quality, match: 1, tone: 12000 }), sine(110, -12, 14400));
          expect(Math.abs(toDb(rms(y, 4800) / rms(sine(110, -12, 14400), 4800))), `modo ${mode}, ${drive}`).toBeLessThan(0.5);
        }
      }
    }
  });

  it('sin él, con Drive a 0, Suave sube 6 dB y Dura baja 12', () => {
    const level = (mode: number) => toDb(rms(runFx(makeFx('distortion', { mode, drive: 0, tone: 12000 }), sine(110, -12, 9600))[0], 4800) / lin(-15.01));
    expect(level(0)).toBeCloseTo(6.2, 0);
    expect(level(1)).toBeCloseTo(-12, 0);
  });
});

describe('la unidad', () => {
  it('un proyecto que no dice calidad ni igualar suena como antes: sin latencia y sin compensar', () => {
    const p = { drive: 0.4, tone: 4000, mode: 0, output: 1 };
    const bare = makeFx('distortion', p);
    expect(bare.latency).toBe(0);
    expect(defaultEffectParams('distortion')).toMatchObject({ match: 0, quality: 0 });
    expect(firstGap(runFx(bare, kit)[0], runFx(makeFx('distortion', { ...p, match: 0, quality: 0 }), kit)[0])).toBe(-1);
  });

  it('el que se pone nuevo nace a 4x e igualado; en la entrada, sin latencia', () => {
    expect(freshEffectParams('distortion')).toMatchObject({ match: 1, quality: 2 });
    expect(makeFx('distortion', freshEffectParams('distortion', 'input')).latency).toBe(0);
  });

  it('otra calidad, otro modo o igualar no dan un golpe', () => {
    const x = sine(110, -6, SR);
    const jump = (y: Float32Array): number => {
      let m = 0;
      for (let i = 12001; i < y.length; i++) m = Math.max(m, Math.abs(y[i]! - y[i - 1]!));
      return m;
    };
    for (const from of [0, 1, 2]) {
      for (const moved of [{ quality: (from + 1) % 3 }, { quality: (from + 2) % 3 }, { match: 1 }]) {
        const base = { drive: 0.2, tone: 4000, mode: 0, output: 1, match: 0, quality: from };
        const unit = makeFx('distortion', base);
        const [y] = runFx(unit, x, { before: (at) => at === 24064 && unit.setParams({ ...base, ...moved }) });
        const [still] = runFx(makeFx('distortion', base), x);
        expect(jump(y), `${from} → ${JSON.stringify(moved)}`).toBeLessThan(jump(still) * 1.35);
        expect(rms(y, 40000)).toBeGreaterThan(0.05);
      }
    }
  });

  it.each([1, 2])('calidad %i: igual en bloques de 37, y vaciada, como recién puesta', (quality) => {
    const p = { quality, drive: 0.7, match: 1, tone: 9000 };
    const unit = makeFx('distortion', p);
    const first = runFx(unit, kit)[0];
    expect(peak(first)).toBeGreaterThan(0.05);
    expect(firstGap(first, runFx(makeFx('distortion', p), kit, { block: 37 })[0], 1e-6)).toBe(-1);
    unit.reset();
    expect(firstGap(runFx(unit, kit)[0], first)).toBe(-1);
  });
});
