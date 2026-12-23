/** La entrada en estéreo de la reverb, el delay y el coro (DSP-19): lo de los lados suena, y con algo mono nada cambia. */

import { freshEffectParams, type EffectKind } from '@orbit/core';
import { describe, expect, it } from 'vitest';
import { drums, firstGap, makeFx, rms, runFx, SR, toDb } from './fx-rig';

const kit = drums(2);
/** Ruido fijo, para que las fases no manden. */
const noise = ((seed) => Float32Array.from({ length: SR * 2 }, () => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) / 2 ** 31) * 0.3))(7);
const flipped = noise.map((v) => -v);
const both = ([l, r]: [Float32Array, Float32Array]): number => Math.hypot(rms(l, SR / 2), rms(r, SR / 2));

/** El nivel de lo que solo está en los lados, respecto a lo del centro. */
const sides = (kind: EffectKind, stereoIn: number): number => {
  const p = { stereoIn };
  return toDb(both(runFx(makeFx(kind, p), noise, { right: flipped })) / both(runFx(makeFx(kind, p), noise)));
};

describe.each([
  ['reverb', -3.1],
  ['delay', 0],
  ['chorus', -1.8],
] as [EffectKind, number][])('%s', (kind, level) => {
  it('en Suma, lo de los lados desaparece; en Estéreo sale', () => {
    expect(sides(kind, 0)).toBeLessThan(-100);
    expect(Math.abs(sides(kind, 1) - level)).toBeLessThan(0.7);
  });

  it('con una señal mono es la de siempre, bit a bit', () => {
    const [a, b] = runFx(makeFx(kind), kit);
    const [c, d] = runFx(makeFx(kind, { stereoIn: 1 }), kit);
    expect(firstGap(a, c)).toBe(-1);
    expect(firstGap(b, d)).toBe(-1);
  });

  it('el que se pone nuevo nace en Estéreo; el de un proyecto que no lo dice, en Suma', () => {
    expect(freshEffectParams(kind)['stereoIn']).toBe(1);
    const bare = makeFx(kind);
    bare.setParams({});
    expect(both(runFx(bare, noise, { right: flipped }))).toBeLessThan(1e-6);
  });

  it('vaciado, como recién puesto; y cambiarlo sonando va en rampa', () => {
    const unit = makeFx(kind, { stereoIn: 1 });
    const once = runFx(unit, kit, { right: kit.map((v) => v * 0.3) })[0];
    unit.reset();
    expect(firstGap(runFx(unit, kit, { right: kit.map((v) => v * 0.3) })[0], once)).toBe(-1);
    const tone = Float32Array.from({ length: SR * 2 }, (_, i) => 0.4 * Math.sin((2 * Math.PI * 110 * i) / SR));
    const jump = (y: Float32Array): number => {
      let m = 0;
      for (let i = SR; i < y.length; i++) m = Math.max(m, Math.abs(y[i]! - y[i - 1]!));
      return m;
    };
    const right = new Float32Array(tone.length);
    const moved = makeFx(kind);
    const [y] = runFx(moved, tone, { right, before: (at) => at === 128 * 400 && moved.setParams({ stereoIn: 1 }) });
    const most = Math.max(jump(runFx(makeFx(kind), tone, { right })[0]), jump(runFx(makeFx(kind, { stereoIn: 1 }), tone, { right })[0]));
    expect(jump(y)).toBeLessThan(most * 2);
  });
});
