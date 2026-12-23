/** Orbit Delay (DSP-18): se aparta mientras suena, tresillo, milisegundos y sin graves en el lazo. */

import { defaultEffectParams } from '@orbit/core';
import { describe, expect, it } from 'vitest';
import { drums, firstGap, makeFx, peak, rms, runFx, sine, SR, toDb } from './fx-rig';

const kit = drums(2);
/** Corcheas a 120: 12 000 muestras. */
const BASE = { time: 3, feedback: 0.5, pingpong: 0, filter: 12000 };

function delay(params: Record<string, number>) {
  const unit = makeFx('delay', { ...BASE, ...params });
  unit.setTempo?.(120);
  return unit;
}

const click = (): Float32Array => {
  const x = new Float32Array(SR);
  x[0] = 1;
  return x;
};
/** Dónde sale la primera repetición. */
const first = (y: Float32Array): number => {
  let at = 0;
  for (let i = 0; i < y.length; i++) if (Math.abs(y[i]!) > Math.abs(y[at]!)) at = i;
  return at;
};

describe('el tiempo', () => {
  it('tresillo son dos tercios, y en milisegundos no mira el tempo', () => {
    expect(first(runFx(delay({}), click())[0])).toBeCloseTo(12000, -1);
    expect(first(runFx(delay({ triplet: 1 }), click())[0])).toBeCloseTo(8000, -1);
    for (const bpm of [70, 174]) {
      const unit = delay({ unit: 1, ms: 100 });
      unit.setTempo?.(bpm);
      expect(first(runFx(unit, click())[0]), `${bpm}`).toBeCloseTo(4800, -1);
    }
  });

  it('cambiarlo sonando no da un clic', () => {
    const x = sine(110, -6, SR * 2);
    const jump = (y: Float32Array): number => {
      let m = 0;
      for (let i = 60001; i < y.length; i++) m = Math.max(m, Math.abs(y[i]! - y[i - 1]!));
      return m;
    };
    const moves: Record<string, number>[] = [{ time: 4 }, { triplet: 1 }, { unit: 1, ms: 217 }];
    for (const moved of moves) {
      const still = Math.max(jump(runFx(delay({}), x)[0]), jump(runFx(delay(moved), x)[0]));
      const unit = delay({});
      const [y] = runFx(unit, x, { before: (at) => at === 64000 && unit.setParams({ ...defaultEffectParams('delay'), ...BASE, ...moved }) });
      expect(jump(y), JSON.stringify(moved)).toBeLessThan(still * 1.5);
    }
  });
});

describe('«Apartarse»', () => {
  // Un segundo de tono y otro de silencio: el eco, durante y después.
  const x = sine(440, -10, SR * 2).map((v, i) => (i < SR ? v : 0));
  const level = (duck: number, from: number, to: number) => rms(runFx(delay({ duck, feedback: 0.8 }), x)[0], from, to);

  it('baja lo que se le pide mientras suena, y vuelve en el hueco', () => {
    const at = (from: number, to: number) => toDb(level(12, from, to) / level(0, from, to));
    expect(at(24000, 48000)).toBeCloseTo(-12, 0);
    // «Volver» es de lo que cae a un tercio: con 250 ms, en 0,8 s está de vuelta del todo.
    expect(at(SR * 1.5, SR * 1.6)).toBeGreaterThan(-7);
    expect(at(SR * 1.8, SR * 2)).toBeGreaterThan(-0.5);
  });

  it('a un susurro por debajo de −40 dB no le hace caso', () => {
    const quiet = sine(440, -46, SR);
    expect(firstGap(runFx(delay({ duck: 24 }), quiet)[0], runFx(delay({}), quiet)[0], 1e-9)).toBe(-1);
  });

  it('moverlo no da un salto', () => {
    const tone = sine(110, -6, SR * 2);
    const unit = delay({});
    const [y] = runFx(unit, tone, { before: (at) => at === 64000 && unit.setParams({ ...defaultEffectParams('delay'), ...BASE, duck: 18 }) });
    let worst = 0;
    for (let i = 60001; i < y.length; i++) worst = Math.max(worst, Math.abs(y[i]! - y[i - 1]!));
    let still = 0;
    const [z] = runFx(delay({}), tone);
    for (let i = 60001; i < z.length; i++) still = Math.max(still, Math.abs(z[i]! - z[i - 1]!));
    expect(worst).toBeLessThan(still * 1.1);
  });
});

describe('el resto', () => {
  it('«Quitar graves» quita más en cada vuelta y no toca los agudos', () => {
    const drop = (hz: number, from: number) => {
      const x = sine(hz, -12, SR * 2).map((v, i) => (i < 9600 ? v : 0));
      const at = (lowCut: number) => rms(runFx(delay({ lowCut, feedback: 0.8 }), x)[0], from, from + 7000);
      return toDb(at(400) / at(20));
    };
    expect(drop(100, 13500)).toBeLessThan(-20);
    expect(drop(100, 25500)).toBeLessThan(-40);
    expect(Math.abs(drop(3000, 13500))).toBeLessThan(0.3);
  });

  it('sin nada de lo nuevo suena como siempre, y vaciado, como recién puesto', () => {
    const p = { time: 4, feedback: 0.6, pingpong: 1, filter: 3500 };
    const old = makeFx('delay', {});
    old.setParams(p);
    const unit = makeFx('delay', p);
    const y = runFx(unit, kit)[0];
    expect(firstGap(y, runFx(old, kit)[0])).toBe(-1);
    const extras: Record<string, number>[] = [{}, { duck: 12, lowCut: 200, triplet: 1 }];
    for (const extra of extras) {
      const again = makeFx('delay', { ...p, ...extra });
      const once = runFx(again, kit)[0];
      expect(peak(once)).toBeGreaterThan(0.05);
      again.reset();
      expect(firstGap(runFx(again, kit)[0], once)).toBe(-1);
    }
  });
});
