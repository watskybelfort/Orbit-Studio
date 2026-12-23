/** Orbit De-esser (DSP-05): baja la «s» y no toca la vocal, se cante flojo o fuerte. */

import { defaultEffectParams } from '@orbit/core';
import { describe, expect, it } from 'vitest';
import { firstGap, lin, makeFx, peak, rms, runFx, sine, SR, toDb, toneLevel } from './fx-rig';

/** Vocal de tres armónicos medio segundo, y «s» de ruido agudo el otro medio. */
function voice(db: number, seconds = 2): Float32Array {
  const y = new Float32Array(seconds * SR);
  let s = 7;
  let before = 0;
  for (let i = 0; i < y.length; i++) {
    const t = i / SR;
    s = (Math.imul(s, 1103515245) + 12345) | 0;
    const white = s / 2 ** 31;
    const hiss = white - before; // un paso alto sencillo: casi todo por encima de 6 kHz
    before = white;
    const ess = i % SR >= SR / 2;
    y[i] = lin(db) * (ess ? 0.25 * hiss : 0.5 * Math.sin(2 * Math.PI * 200 * t) + 0.3 * Math.sin(2 * Math.PI * 700 * t) + 0.15 * Math.sin(2 * Math.PI * 2400 * t));
  }
  return y;
}
const vowel = (y: Float32Array): number => rms(y, SR + 4800, SR + SR / 2);
const ess = (y: Float32Array): number => rms(y, SR + SR / 2 + 4800, 2 * SR);

describe('De-esser', () => {
  it('baja la «s» lo mismo a −6, −18 y −30 dB, y la vocal ni se entera', () => {
    for (const db of [-6, -18, -30]) {
      const x = voice(db);
      const [y] = runFx(makeFx('deesser'), x);
      expect(Math.abs(toDb(vowel(y) / vowel(x))), `vocal a ${db}`).toBeLessThan(0.05);
      expect(toDb(ess(y) / ess(x)), `«s» a ${db}`).toBeLessThan(-5.5);
      expect(toDb(ess(y) / ess(x)), `«s» a ${db}`).toBeGreaterThan(-8.1);
    }
  });

  it('«Reducción máxima» es el tope, y a 0 dB sale lo que entra', () => {
    // Con el umbral bajo sobra para llegar al tope: así se mide el tope y no el umbral.
    const x = sine(9000, -12, SR);
    for (const range of [0, 4, 12, 18]) {
      const [y] = runFx(makeFx('deesser', { cut: range, band: 1, threshold: -20 }), x);
      expect(toDb(rms(y, 24000) / rms(x, 24000))).toBeCloseTo(-range, 1);
    }
  });

  it('mover «Reducción máxima» no hace escalón', () => {
    const x = sine(9000, -6, SR);
    const p = { ...defaultEffectParams('deesser'), band: 1, threshold: -20 };
    const unit = makeFx('deesser', p);
    const [y] = runFx(unit, x, { before: (at) => at === 24064 && unit.setParams({ ...p, cut: 14 }) });
    // La ganancia, muestra a muestra. De golpe serían 0,2 de una vez.
    let before = 0;
    let last = 0;
    let step = 0;
    for (let i = 23000; i < 30000; i++) {
      if (Math.abs(x[i]!) < 0.1) continue;
      const gain = y[i]! / x[i]!;
      if (before > 0) step = Math.max(step, Math.abs(gain - before) / (i - last));
      before = gain;
      last = i;
    }
    expect(step).toBeLessThan(0.01);
    expect(toDb(before)).toBeCloseTo(-14, 1);
  });

  it('«Solo las eses» deja los medios de la propia «s»; «Toda la voz» la baja entera', () => {
    const x = sine(9000, -12, SR);
    const low = sine(500, -40, SR);
    for (let i = 0; i < x.length; i++) x[i]! += low[i]!;
    const at = (band: number): number => toDb(toneLevel(runFx(makeFx('deesser', { band }), x)[0], 500, 24000, 9600));
    expect(at(0)).toBeCloseTo(-40, 1);
    expect(at(1)).toBeCloseTo(-48, 1);
  });

  it('«Oír lo quitado» más lo que suena da la entrada', () => {
    const x = voice(-9);
    for (const band of [0, 1]) {
      const [y] = runFx(makeFx('deesser', { band }), x);
      const [cut] = runFx(makeFx('deesser', { band, listen: 1 }), x);
      let worst = 0;
      for (let i = 0; i < x.length; i++) worst = Math.max(worst, Math.abs(y[i]! + cut[i]! - x[i]!));
      expect(worst).toBeLessThan(1e-6);
      expect(peak(cut)).toBeGreaterThan(0.02);
    }
  });

  it('sin latencia, igual en cualquier bloque, y vaciado queda como nuevo', () => {
    const x = voice(-9);
    const unit = makeFx('deesser');
    expect(unit.latency ?? 0).toBe(0);
    const [y] = runFx(unit, x);
    expect(firstGap(y, runFx(makeFx('deesser'), x, { block: 37 })[0], 1e-6)).toBe(-1);
    unit.reset();
    expect(firstGap(runFx(unit, x)[0], y)).toBe(-1);
  });
});
