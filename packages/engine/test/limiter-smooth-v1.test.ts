/** El modo «Suave» del limitador (DSP-16): un 808 pasado no se deforma, el techo se cumple y lo viejo no cambia. */

import { defaultEffectParams, freshEffectParams } from '@orbit/core';
import { describe, expect, it } from 'vitest';
import { createEffect } from '../src/dsp/effects';
import { Biquad } from '../src/dsp/filters';
import { drums, firstGap, makeFx, peak, runFx, sine, SR, toDb, toneLevel } from './fx-rig';

const kit = drums(2);
const SMOOTH = { mode: 1 };

/** Armónicos 2 a 10 frente al tono, en %. */
function distortion(y: Float32Array, hz: number): number {
  let sum = 0;
  for (let k = 2; k <= 10; k++) sum += toneLevel(y, hz * k, SR, SR) ** 2;
  return (100 * Math.sqrt(sum)) / toneLevel(y, hz, SR, SR);
}

/**
 * Pico real de lo que sale, ×16, con `half` coeficientes a cada lado: 6 es lo del medidor de la norma (BS.1770) y 32 lee
 * bastante más. Con ruido pegado a Nyquist cuanto más largo más alto, sin fin: ahí solo vale el de la norma.
 */
function truePeak(y: Float32Array, half = 32): number {
  let most = 0;
  for (let i = 32; i < y.length - 32; i++) {
    if (Math.abs(y[i]!) < 0.5 && Math.abs(y[i + 1]!) < 0.5) continue;
    for (let k = 0; k < 16; k++) {
      let s = 0;
      for (let j = 1 - half; j <= half; j++) {
        const d = k / 16 - j;
        const c = d === 0 ? 1 : (Math.sin(Math.PI * d) / (Math.PI * d)) * 0.5 * (1 + Math.cos((Math.PI * d) / (half + 1)));
        s += y[i + j]! * c;
      }
      most = Math.max(most, Math.abs(s));
    }
  }
  return toDb(most);
}

describe('Suave', () => {
  it.each([35, 50, 80, 100])('un 808 de %i Hz pasado 6 dB sale entero', (hz) => {
    const x = sine(hz, 0, 2 * SR);
    const bent = distortion(runFx(makeFx('limiter', { gain: 6 }), x)[0], hz);
    const clean = distortion(runFx(makeFx('limiter', { gain: 6, ...SMOOTH }), x)[0], hz);
    expect(clean).toBeLessThan(0.01);
    expect(clean).toBeLessThan(bent / 20);
  });

  it('el techo se cumple con batería a +9 dB, y sin llegar a él sale lo que entra', () => {
    for (const ceiling of [-0.3, -3]) {
      const [y] = runFx(makeFx('limiter', { gain: 9, ceiling, ...SMOOTH }), kit);
      expect(toDb(peak(y))).toBeLessThan(ceiling + 1e-4);
      expect(toDb(peak(y))).toBeGreaterThan(ceiling - 0.05);
    }
    const quiet = sine(300, -9, 9600);
    const [y] = runFx(makeFx('limiter', SMOOTH), quiet);
    expect(firstGap(y.subarray(96), quiet.subarray(0, 9600 - 96), 1e-6)).toBe(-1);
  });

  it('con pico real, tampoco pasa entre muestras', () => {
    // Un tono a un cuarto del muestreo, desfasado: entre muestras llega 3 dB más alto.
    const between = Float32Array.from({ length: 9600 }, (_, i) => Math.sin((Math.PI / 2) * i + Math.PI / 4));
    // La batería, sin lo que pasa de 18 kHz: como llega la música de verdad.
    const soft = kit.slice(0, SR);
    const cut = [new Biquad().lowpass(18000, 0.54, SR), new Biquad().lowpass(18000, 1.3, SR)];
    for (let i = 0; i < soft.length; i++) soft[i] = cut[1]!.tick(cut[0]!.tick(soft[i]!));
    for (const [x, half] of [[between, 32], [soft, 32], [kit.subarray(0, SR), 6]] as const) {
      const loose = truePeak(runFx(makeFx('limiter', { gain: 6, ceiling: -1, ...SMOOTH }), x)[0], half);
      const tight = truePeak(runFx(makeFx('limiter', { gain: 6, ceiling: -1, truePeak: 1, ...SMOOTH }), x)[0], half);
      expect(tight).toBeLessThan(-0.9);
      expect(loose).toBeGreaterThan(tight);
    }
  });

  it('en bloques de 37 suena igual, y vaciado queda como nuevo', () => {
    for (const truePeakOn of [0, 1]) {
      const p = { gain: 8, truePeak: truePeakOn, ...SMOOTH };
      const unit = makeFx('limiter', p);
      const [y] = runFx(unit, kit);
      expect(firstGap(y, runFx(makeFx('limiter', p), kit, { block: 37 })[0], 1e-6)).toBe(-1);
      unit.reset();
      expect(firstGap(runFx(unit, kit)[0], y)).toBe(-1);
    }
  });
});

describe('un proyecto que ya lo tenía', () => {
  it('sin `mode` sigue con el clásico; el recién puesto nace en Suave', () => {
    expect(defaultEffectParams('limiter')['mode']).toBe(0);
    expect(freshEffectParams('limiter')['mode']).toBe(1);
    // Como lo trae un `.orbit` de antes: sin la clave.
    const unit = createEffect('limiter', SR);
    unit.setParams({ gain: 6, ceiling: -0.3, release: 0.05, truePeak: 0 });
    expect(unit.latency).toBe(64);
    expect(makeFx('limiter', { mode: 1 }).latency).toBe(96);
    expect(makeFx('limiter', { mode: 1, truePeak: 1 }).latency).toBe(112);
  });

  it('cambiar de modo sonando calla y vuelve, sin salto', () => {
    const x = sine(60, -3, SR);
    const base = { ...defaultEffectParams('limiter'), gain: 6 };
    const unit = makeFx('limiter', base);
    const [y] = runFx(unit, x, { before: (at) => at === 24064 && unit.setParams({ ...base, mode: 1 }) });
    let jump = 0;
    for (let i = 20001; i < y.length; i++) jump = Math.max(jump, Math.abs(y[i]! - y[i - 1]!));
    expect(jump).toBeLessThan(0.02);
    expect(peak(y, 30000)).toBeGreaterThan(0.9);
    expect(unit.latency).toBe(96);
  });
});
