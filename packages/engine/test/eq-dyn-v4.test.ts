/** Las dos bandas nuevas del ecualizador, sus pendientes, y el detector y la compensación del compresor (DSP-20 y DSP-21). */

import { describe, expect, it } from 'vitest';
import { completeEffectParams, type EffectKind } from '@orbit/core';
import { createEffect } from '../src/dsp/effects';

const SR = 48000;
const BLOCK = 128;

const make = (kind: EffectKind, params: Record<string, number>) => {
  const unit = createEffect(kind, SR)!;
  unit.setParams(completeEffectParams(kind, params));
  return unit;
};

function run(unit: ReturnType<typeof make>, x: Float32Array, each?: (block: number) => void): Float32Array {
  const l = x.slice();
  const r = x.slice();
  for (let i = 0; i + BLOCK <= x.length; i += BLOCK) {
    each?.(i / BLOCK);
    unit.process(l.subarray(i, i + BLOCK), r.subarray(i, i + BLOCK), BLOCK, null, null);
  }
  expect(r).toEqual(l);
  return l;
}

const tone = (hz: number, amp = 0.25, seconds = 0.5): Float32Array =>
  Float32Array.from({ length: Math.floor((seconds * SR) / BLOCK) * BLOCK }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / SR));
const rms = (x: Float32Array): number => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
/** Ganancia en dB ya asentada, en una frecuencia. */
const gainAt = (kind: EffectKind, params: Record<string, number>, hz: number, amp = 0.25): number => {
  const x = tone(hz, amp);
  const half = x.length / 2;
  return 20 * Math.log10(rms(run(make(kind, params), x).subarray(half)) / rms(x.subarray(half)));
};

describe('ecualizador: bandas 6 y 7', () => {
  it.each(['mid2', 'mid3'])('%s sube y baja en su frecuencia, y lejos no toca', (band) => {
    const at = (gain: number, hz: number) => gainAt('eq', { [`${band}Gain`]: gain, [`${band}Freq`]: 500, [`${band}Q`]: 4 }, hz);
    expect(at(9, 500)).toBeCloseTo(9, 1);
    expect(at(-12, 500)).toBeCloseTo(-12, 1);
    expect(Math.abs(at(9, 5000))).toBeLessThan(0.1);
    expect(Math.abs(at(9, 60))).toBeLessThan(0.1);
  });

  it('un Q de 18 saca una resonancia sin llevarse lo de al lado', () => {
    const notch = { mid2Gain: -18, mid2Freq: 1000, mid2Q: 18 };
    expect(gainAt('eq', notch, 1000)).toBeCloseTo(-18, 0);
    expect(gainAt('eq', notch, 1200)).toBeGreaterThan(-1.5);
  });

  it('a 0 dB no están: mover su frecuencia o su Q no cambia ni un bit', () => {
    const x = tone(220);
    const plain = run(make('eq', { midGain: 4 }), x);
    expect(run(make('eq', { midGain: 4, mid2Freq: 5000, mid2Q: 9, mid3Freq: 50, mid3Q: 0.3 }), x)).toEqual(plain);
  });

  it('ni al llegar a 0 ni al salir de él hay un clic', () => {
    const x = tone(300, 0.5, 1);
    const unit = make('eq', { mid2Gain: 12, mid2Freq: 300 });
    const out = run(unit, x, (b) => {
      if (b === 100) unit.setParams(completeEffectParams('eq', { mid2Gain: 0, mid2Freq: 300 }));
      if (b === 250) unit.setParams(completeEffectParams('eq', { mid2Gain: 12, mid2Freq: 300 }));
    });
    // Un seno solo gira despacio: la segunda diferencia de un clic sale por encima de la suya.
    let worst = 0;
    for (let i = 2; i < out.length; i++) worst = Math.max(worst, Math.abs(out[i]! - 2 * out[i - 1]! + out[i - 2]!));
    expect(worst).toBeLessThan(2 * (2 * (2 * Math.PI * 300) / SR) ** 2);
  });
});

describe('ecualizador: pendientes de los cortes', () => {
  it.each([[0, 12], [1, 24], [2, 36], [3, 48]])('opción %i: %i dB por octava, y −3 dB en el corte', (slope, perOctave) => {
    const low = { hpFreq: 400, hpSlope: slope };
    expect(gainAt('eq', low, 400)).toBeCloseTo(-3, 0);
    expect(gainAt('eq', low, 100, 0.9) - gainAt('eq', low, 50, 0.9)).toBeGreaterThan(perOctave * 0.93);
    expect(Math.abs(gainAt('eq', low, 3000))).toBeLessThan(0.1);
    const high = { lpFreq: 2000, lpSlope: slope };
    expect(gainAt('eq', high, 2000)).toBeCloseTo(-3, 0);
    expect(gainAt('eq', high, 4000)).toBeLessThan(-perOctave * 0.95);
    expect(Math.abs(gainAt('eq', high, 200))).toBeLessThan(0.1);
  });
});

describe('compresor: el detector sin graves y la compensación', () => {
  const squash = { threshold: -30, ratio: 8, knee: 0, attack: 0.001, release: 0.05 };

  it('con el detector a 150 Hz un grave de 45 no lo dispara, y el grave sale entero', () => {
    expect(gainAt('compressor', squash, 45)).toBeLessThan(-12);
    const deaf = gainAt('compressor', { ...squash, threshold: -18, scHp: 150 }, 45);
    expect(Math.abs(deaf)).toBeLessThan(0.01);
    expect(gainAt('compressor', { ...squash, scHp: 150 }, 2000)).toBeCloseTo(gainAt('compressor', squash, 2000), 1);
  });

  it('en 20 Hz está apagado: ni un bit', () => {
    const x = tone(45);
    expect(run(make('compressor', { ...squash, scHp: 20 }), x)).toEqual(run(make('compressor', squash), x));
  });

  it('la compensación suma el 70 % de lo que baja a tope, y la perilla sigue sumando encima', () => {
    const auto = 0.7 * 30 * (1 - 1 / 8);
    const base = gainAt('compressor', squash, 1000);
    expect(gainAt('compressor', { ...squash, autoGain: 1 }, 1000) - base).toBeCloseTo(auto, 2);
    expect(gainAt('compressor', { ...squash, autoGain: 1, makeup: 3 }, 1000) - base).toBeCloseTo(auto + 3, 2);
    // Con ratio 1 no baja nada, y no hay nada que compensar.
    expect(gainAt('compressor', { ...squash, ratio: 1, autoGain: 1 }, 1000)).toBeCloseTo(0, 6);
  });
});
