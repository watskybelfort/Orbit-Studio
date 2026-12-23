/**
 * Mover una ganancia de un efecto no hace escalón (DSP-14).
 *
 * `setParams` llega una vez por bloque. Si el valor nuevo entra de golpe, la señal salta: con +1 dB, a −18 dB del pico,
 * y una curva da un clic en cada bloque. La medida es la esquina: la segunda diferencia de la salida respecto a su pico.
 * Un seno grave quieto casi no tiene; un escalón, toda la suya.
 */

import { defaultEffectParams, type EffectKind } from '@orbit/core';
import { describe, expect, it } from 'vitest';
import { createEffect, type EffectUnit } from '../src/dsp/effects';

const SR = 48000;
const BLK = 128;
const AT = 90 * BLK;

/** Un seno de 55 Hz por la unidad, distinto en cada lado (el Stereo necesita lados). `before` corre antes de cada bloque. */
function run(u: EffectUnit, blocks: number, before: (block: number) => void = () => {}, phase = 0): Float32Array {
  const y = new Float32Array(blocks * BLK);
  const l = new Float32Array(BLK);
  const r = new Float32Array(BLK);
  for (let b = 0; b < blocks; b++) {
    before(b);
    for (let j = 0; j < BLK; j++) {
      const w = (2 * Math.PI * 55 * (b * BLK + j)) / SR + phase;
      l[j] = 0.2 * Math.sin(w);
      r[j] = 0.12 * Math.sin(w + 0.7);
    }
    u.process(l, r, BLK, null, null);
    y.set(l, b * BLK);
  }
  return y;
}

/** La mayor esquina entre `from` y `to`, en dB respecto al pico de antes. */
function corner(y: Float32Array, from: number, to: number): number {
  let m = 0;
  let p = 0;
  for (let i = from; i < to; i++) m = Math.max(m, Math.abs(y[i]! - 2 * y[i - 1]! + y[i - 2]!));
  for (let i = AT - 3000; i < AT; i++) p = Math.max(p, Math.abs(y[i]!));
  return 20 * Math.log10(m / p + 1e-9);
}

const make = (kind: EffectKind, params: Record<string, number>): EffectUnit => {
  const u = createEffect(kind, SR);
  u.setParams({ ...defaultEffectParams(kind), ...params });
  return u;
};

const DB1 = Math.pow(10, 1 / 20);
const CASES: [EffectKind, string, base: Record<string, number>, moved: Record<string, number>][] = [
  ['limiter', 'gain', {}, { gain: 1 }],
  ['clipper', 'push', {}, { push: 1 }],
  ['clipper', 'push (recortando)', { push: 18 }, { push: 19 }],
  ['clipper', 'ceiling', { push: 6 }, { push: 6, ceiling: -1.3 }],
  ['clipper', 'knee', { push: 12 }, { push: 12, knee: 0.4 }],
  ['clipper', 'output', {}, { output: 1 }],
  ['limiter', 'gain (Suave)', { mode: 1 }, { mode: 1, gain: 1 }],
  ['limiter', 'ceiling (Suave)', { mode: 1, gain: 6 }, { mode: 1, gain: 6, ceiling: -1.3 }],
  ['compressor', 'makeup', {}, { makeup: 1 }],
  ['distortion', 'output', {}, { output: DB1 }],
  ['distortion', 'drive (Soft)', {}, { drive: 0.5 }],
  ['distortion', 'drive (Hard)', { mode: 1 }, { mode: 1, drive: 0.5 }],
  ['distortion', 'drive (Fold)', { mode: 2 }, { mode: 2, drive: 0.5 }],
  ['stereo', 'gain', {}, { gain: DB1 }],
  ['stereo', 'width', { width: 1.5, monoBelow: 0 }, { width: 1.8, monoBelow: 0 }],
];

describe('mover una ganancia no hace escalón', () => {
  it.each(CASES)('%s.%s', (kind, name, base, moved) => {
    let still = -999;
    let step = -999;
    // Ocho fases: el escalón se ve o no según en qué punto del seno caiga el cambio.
    for (let ph = 0; ph < 8; ph++) {
      const phase = (ph * Math.PI) / 8;
      still = Math.max(still, corner(run(make(kind, base), 100, () => {}, phase), AT, AT + 300));
      const u = make(kind, base);
      step = Math.max(step, corner(run(u, 100, (b) => { if (b === 90) u.setParams({ ...defaultEffectParams(kind), ...moved }); }, phase), AT, AT + 300));
    }
    // Hoy quedan entre −56 y −62 dB; con el escalón, entre −18 y −40.
    expect(step, `${kind}.${name}: quieto ${still.toFixed(1)} dB, al mover ${step.toFixed(1)} dB`).toBeLessThan(Math.max(-55, still + 1));
  });

  it('y llega: pasado el bloque suena como si siempre hubiera estado ahí', () => {
    for (const [kind, name, base, moved] of CASES) {
      const u = make(kind, base);
      const a = run(u, 200, (b) => { if (b === 90) u.setParams({ ...defaultEffectParams(kind), ...moved }); });
      const b = run(make(kind, moved), 200);
      let worst = 0;
      for (let i = 150 * BLK; i < 200 * BLK; i++) worst = Math.max(worst, Math.abs(a[i]! - b[i]!));
      expect(worst, `${kind}.${name}`).toBeLessThan(1e-6);
    }
  });

  it('antes del primer bloque no hay rampa: el valor entra de una', () => {
    for (const [kind, name, base, moved] of CASES) {
      const u = make(kind, base);
      u.setParams({ ...defaultEffectParams(kind), ...moved });
      expect(run(u, 4), `${kind}.${name}`).toEqual(run(make(kind, moved), 4));
    }
  });
});
