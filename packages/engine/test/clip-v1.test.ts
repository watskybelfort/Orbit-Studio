/** Orbit Clip (DSP-03): el techo se cumple, recortar no inventa notas y lo quitado se puede oír. */

import { freshEffectParams } from '@orbit/core';
import { describe, expect, it } from 'vitest';
import { drums, firstGap, lin, makeFx, peak, rms, runFx, sine, SR, toDb, toneLevel } from './fx-rig';

const LATENCY = [0, 64, 68, 69];
const kit = drums(2);

/** Lo que no es el tono ni sus armónicos, respecto al tono: en 4800 muestras caben enteros. */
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

describe('el techo', () => {
  it.each([0, 1, 2, 3])('calidad %i: con +12 y +24 dB de empuje nada pasa', (quality) => {
    for (const push of [12, 24]) {
      for (const knee of [0, 0.25, 0.8]) {
        for (const ceiling of [-0.3, -6]) {
          const top = peak(runFx(makeFx('clipper', { quality, push, knee, ceiling }), kit)[0]);
          expect(toDb(top), `+${push} dB, codo ${knee}`).toBeLessThan(ceiling + 1e-4);
          expect(toDb(top), `+${push} dB, codo ${knee}`).toBeGreaterThan(ceiling - 0.6);
        }
      }
    }
  });
});

describe('sin tocar nada, no hace nada', () => {
  it.each([0, 1, 2, 3])('calidad %i: por debajo del codo sale lo que entra, a su hora', (quality) => {
    const unit = makeFx('clipper', { quality });
    expect(unit.latency).toBe(LATENCY[quality]);
    const x = sine(440, -12, 9600);
    const [y] = runFx(unit, x);
    let worst = 0;
    for (let i = 2000; i < x.length; i++) worst = Math.max(worst, Math.abs(y[i]! - x[i - unit.latency!]!));
    // Menos de una muestra de error: el resto que no es entero, 0,25 muestras como mucho.
    expect(toDb(worst / peak(x))).toBeLessThan(quality === 0 ? -140 : -33);
    for (const hz of [100, 1000, 10000, 18000]) {
      const [t] = runFx(makeFx('clipper', { quality }), sine(hz, -12, 14400));
      expect(Math.abs(toDb(toneLevel(t, hz, 4800, 4800)) + 12), `${hz} Hz`).toBeLessThan(0.2);
    }
  });
});

describe('recortar no inventa notas', () => {
  it.each([
    [0, 0, -29],
    [1, 0, -57],
    [1, 0.25, -61],
    [2, 0, -70],
    [2, 0.25, -67],
    [3, 0.25, -67],
  ])('calidad %i, codo %f: 5 kHz a −6 dBFS con +12 dB, por debajo de %i dB', (quality, knee, limit) => {
    const [y] = runFx(makeFx('clipper', { quality, knee, push: 12 }), sine(5000, -6, 14400));
    expect(alias(y, 5000)).toBeLessThan(limit);
  });
});

describe('los interruptores', () => {
  it('«Igualar volumen»: con +6 y +12 dB suena igual de fuerte que sin él', () => {
    for (const push of [6, 12]) {
      const [y] = runFx(makeFx('clipper', { push, match: 1 }), kit);
      expect(Math.abs(toDb(rms(y, SR) / rms(kit, SR))), `+${push} dB`).toBeLessThan(0.5);
      // Tampoco el primer golpe.
      expect(peak(y, 0, 9600), `+${push} dB`).toBeLessThan(peak(kit) * 1.02);
    }
  });

  it('«Oír lo quitado»: más lo que suena, lo que entró', () => {
    for (const quality of [0, 1]) {
      const at = { push: 9, quality, ceiling: -1 };
      const [y] = runFx(makeFx('clipper', at), kit);
      const [cut] = runFx(makeFx('clipper', { ...at, listen: 1 }), kit);
      const lag = LATENCY[quality]!;
      let worst = 0;
      for (let i = lag; i < y.length; i++) worst = Math.max(worst, Math.abs(y[i]! + cut[i]! - kit[i - lag]! * lin(9)));
      expect(worst).toBeLessThan(1e-5);
      expect(peak(cut)).toBeGreaterThan(0.1);
    }
  });

  it('encenderlos no da un salto, y otra calidad calla y vuelve en vez de chasquear', () => {
    const x = sine(110, -6, SR);
    const jump = (y: Float32Array): number => {
      let m = 0;
      for (let i = 12001; i < y.length; i++) m = Math.max(m, Math.abs(y[i]! - y[i - 1]!));
      return m;
    };
    for (const moved of [{ match: 1 }, { listen: 1 }, { quality: 0 }, { quality: 3 }]) {
      const base = { push: 6, knee: 0.25, ceiling: -0.3, output: 0, match: 0, listen: 0, quality: 1 };
      const unit = makeFx('clipper', base);
      const [y] = runFx(unit, x, { before: (at) => at === 24064 && unit.setParams({ ...base, ...moved }) });
      const [still] = runFx(makeFx('clipper', base), x);
      expect(jump(y), JSON.stringify(moved)).toBeLessThan(jump(still) * 1.35);
      expect(rms(y, 40000)).toBeGreaterThan(moved.listen ? 0.01 : 0.2);
    }
  });
});

describe('la unidad', () => {
  it.each([0, 1, 2, 3])('calidad %i: en bloques de 37 suena igual que en bloques de 128', (quality) => {
    const p = { quality, push: 10, match: 1 };
    const a = runFx(makeFx('clipper', p), kit)[0];
    expect(firstGap(a, runFx(makeFx('clipper', p), kit, { block: 37 })[0], 1e-6)).toBe(-1);
  });

  it('vaciada, como recién puesta', () => {
    const unit = makeFx('clipper', { push: 12, match: 1 });
    const first = runFx(unit, kit)[0];
    unit.reset();
    expect(firstGap(runFx(unit, kit)[0], first)).toBe(-1);
  });

  it('en la entrada nace sin latencia: quien canta se oye por ella', () => {
    expect(makeFx('clipper', freshEffectParams('clipper', 'input')).latency).toBe(0);
    expect(makeFx('clipper', freshEffectParams('clipper', 'insert')).latency).toBe(64);
  });
});
