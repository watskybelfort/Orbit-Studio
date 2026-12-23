/** Un efecto suelto, sin kernel: pasarle una señal y medir lo que sale. */

import { defaultEffectParams, type EffectKind } from '@orbit/core';
import { createEffect, type EffectUnit } from '../src/dsp/effects';

export const SR = 48000;

export function makeFx(kind: EffectKind, params: Record<string, number> = {}, sr = SR): EffectUnit {
  const unit = createEffect(kind, sr);
  unit.setParams({ ...defaultEffectParams(kind), ...params });
  return unit;
}

export interface RunOptions {
  /** La otra pista. */
  side?: Float32Array;
  /** Muestras por bloque. */
  block?: number;
  /** Antes de cada bloque, con la muestra en la que empieza. */
  before?: (at: number) => void;
  right?: Float32Array;
}

/** Lo que sale por los dos lados. */
export function runFx(unit: EffectUnit, input: Float32Array, { side, block = 128, before, right = input }: RunOptions = {}): [Float32Array, Float32Array] {
  const l = input.slice();
  const r = right.slice();
  for (let at = 0; at < l.length; at += block) {
    before?.(at);
    const end = Math.min(l.length, at + block);
    const sc = side ? side.subarray(at, end) : null;
    unit.process(l.subarray(at, end), r.subarray(at, end), end - at, sc, sc);
  }
  return [l, r];
}

export const lin = (db: number): number => Math.pow(10, db / 20);
export const toDb = (x: number): number => 20 * Math.log10(Math.max(1e-12, x));

export function sine(hz: number, db: number, samples: number, sr = SR): Float32Array {
  return Float32Array.from({ length: samples }, (_, i) => lin(db) * Math.sin((2 * Math.PI * hz * i) / sr));
}

export function peak(y: Float32Array, from = 0, to = y.length): number {
  let m = 0;
  for (let i = from; i < to; i++) m = Math.max(m, Math.abs(y[i]!));
  return m;
}

export function rms(y: Float32Array, from = 0, to = y.length): number {
  let s = 0;
  for (let i = from; i < to; i++) s += y[i]! * y[i]!;
  return Math.sqrt(s / Math.max(1, to - from));
}

/** Amplitud de un tono en `[from, from + n)`. Exacta si caben periodos enteros. */
export function toneLevel(y: Float32Array, hz: number, from: number, n: number, sr = SR): number {
  let re = 0;
  let im = 0;
  for (let i = 0; i < n; i++) {
    const w = (2 * Math.PI * hz * i) / sr;
    re += y[from + i]! * Math.cos(w);
    im += y[from + i]! * Math.sin(w);
  }
  return (2 * Math.hypot(re, im)) / n;
}

/** La primera muestra en la que difieren en más de `eps`, o −1. */
export function firstGap(a: Float32Array, b: Float32Array, eps = 0): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (!(Math.abs(a[i]! - b[i]!) <= eps)) return i;
  return -1;
}

/** Una batería de mentira, con sus picos: bombo que baja de tono, caja y platos de ruido. Semilla fija. */
export function drums(seconds: number, sr = SR, bpm = 140): Float32Array {
  const y = new Float32Array(Math.round(seconds * sr));
  const beat = (60 / bpm) * sr;
  let s = 1;
  const noise = (): number => (s = (Math.imul(s, 1103515245) + 12345) | 0) / 2 ** 31;
  for (let step = 0; (step * beat) / 4 < y.length; step++) {
    const at = Math.round((step * beat) / 4);
    const kick = step % 8 === 0 || step % 8 === 6;
    const snare = step % 8 === 4;
    let phase = 0;
    for (let i = 0; i < beat && at + i < y.length; i++) {
      const t = i / sr;
      let v = 0.12 * noise() * Math.exp(-t / 0.015);
      if (kick) {
        phase += (2 * Math.PI * (48 + 160 * Math.exp(-t / 0.02))) / sr;
        v += 0.8 * Math.sin(phase) * Math.exp(-t / 0.12);
      }
      if (snare) v += 0.55 * noise() * Math.exp(-t / 0.06);
      y[at + i]! += v;
    }
  }
  const top = peak(y);
  for (let i = 0; i < y.length; i++) y[i]! *= 0.9 / top;
  return y;
}
