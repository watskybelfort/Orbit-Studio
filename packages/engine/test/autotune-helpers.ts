/**
 * Utilidades de medida compartidas por los tests del Orbit Autotune
 * (`autotune-v1.test.ts`, `autotune-v2.test.ts`). No es un test: no lleva
 * `.test.` en el nombre y Vitest no lo recoge.
 */

import { defaultEffectParams } from '@orbit/core';
import { AutotuneUnit } from '../src/dsp/autotune';
import { Fft } from '../src/dsp/fft';

export const SR = 48000;
export const BLOCK = 128;

/** «Voz» sintética: 8 armónicos con caída 1/k, frecuencia fija o en curva. */
export function voice(seconds: number, hz: (t: number) => number, amp = 0.3): Float32Array {
  const n = Math.round(seconds * SR);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    phase += (2 * Math.PI * hz(i / SR)) / SR;
    let v = 0;
    for (let k = 1; k <= 8; k++) v += Math.sin(k * phase) / k;
    out[i] = amp * 0.5 * v;
  }
  return out;
}

/** Formantes de una /a/ abierta (Hz, ancho de banda Hz). */
const VOWEL_A: readonly [number, number][] = [
  [730, 90],
  [1090, 110],
  [2440, 170],
];

/**
 * Vocal sintética con FORMANTES fijas: tren de pulsos glotales (armónicos con
 * caída 1/k hasta 5 kHz) cuyo espectro se moldea con la envolvente de tres
 * resonancias. Cada armónico se pesa con la envolvente en SU frecuencia, así
 * que al cambiar el tono las formantes se quedan donde están: una voz.
 */
export function vowel(seconds: number, hz: (t: number) => number, amp = 0.3): Float32Array {
  const n = Math.round(seconds * SR);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const f0 = hz(i / SR);
    phase += (2 * Math.PI * f0) / SR;
    let v = 0;
    for (let k = 1; k * f0 < 5000; k++) v += (envelope(k * f0) * Math.sin(k * phase)) / k;
    out[i] = amp * 0.25 * v;
  }
  return out;
}

/** Envolvente de la /a/ (suma de resonancias de segundo orden). */
export function envelope(f: number): number {
  let e = 0;
  for (const [fc, bw] of VOWEL_A) {
    const x = (f - fc) / (bw / 2);
    e += 1 / Math.sqrt(1 + x * x);
  }
  return e;
}

export function run(unit: AutotuneUnit, input: Float32Array, onBlock?: (at: number) => void): Float32Array {
  const l = new Float32Array(input);
  const r = new Float32Array(input);
  const bl = new Float32Array(BLOCK);
  const br = new Float32Array(BLOCK);
  for (let at = 0; at < l.length; at += BLOCK) {
    const n = Math.min(BLOCK, l.length - at);
    bl.set(l.subarray(at, at + n));
    br.set(r.subarray(at, at + n));
    unit.process(bl, br, n);
    l.set(bl.subarray(0, n), at);
    r.set(br.subarray(0, n), at);
    onBlock?.(at);
  }
  return l;
}

export function unit(params: Record<string, number>): AutotuneUnit {
  const u = new AutotuneUnit(SR);
  u.setParams({ ...defaultEffectParams('autotune'), ...params });
  return u;
}

/** Frecuencia fundamental por autocorrelación normalizada (`lo`–`hi` Hz). */
export function measureHz(x: Float32Array, from: number, len: number, lo = 60, hi = 1000): number {
  const minLag = Math.floor(SR / hi);
  const maxLag = Math.ceil(SR / lo);
  const corr = (lag: number): number => {
    let s = 0;
    let e0 = 0;
    let e1 = 0;
    for (let i = 0; i < len; i++) {
      const a = x[from + i]!;
      const b = x[from + i + lag]!;
      s += a * b;
      e0 += a * a;
      e1 += b * b;
    }
    return s / Math.sqrt(e0 * e1 + 1e-12);
  };
  const values = new Float64Array(maxLag + 2);
  for (let lag = minLag; lag <= maxLag + 1; lag++) values[lag] = corr(lag);
  // Primer pico por encima del 90 % del máximo: evita quedarse con la octava baja.
  let max = -1;
  for (let lag = minLag; lag <= maxLag; lag++) max = Math.max(max, values[lag]!);
  let best = minLag;
  for (let lag = minLag + 1; lag < maxLag; lag++) {
    if (values[lag]! >= 0.9 * max && values[lag]! >= values[lag - 1]! && values[lag]! >= values[lag + 1]!) {
      best = lag;
      break;
    }
  }
  const a = values[best - 1]!;
  const b = values[best]!;
  const c = values[best + 1]!;
  const den = a - 2 * b + c;
  const shift = Math.abs(den) > 1e-12 ? (0.5 * (a - c)) / den : 0;
  return SR / (best + shift);
}

export const cents = (a: number, b: number): number => 1200 * Math.log2(a / b);
export const hzOf = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12);

export function energyDb(x: Float32Array, from: number, to: number): number {
  let e = 0;
  for (let i = from; i < to; i++) e += x[i]! ** 2;
  return 10 * Math.log10(e / Math.max(1, to - from) + 1e-20);
}

/**
 * Centroide (Hz) de la ENVOLVENTE espectral entre 150 Hz y 4 kHz. Se mide la
 * amplitud de cada armónico de `f0` (pico del espectro con Hann sobre 8192
 * muestras), se une con rectas y se integra en frecuencia: así el resultado
 * no depende de dónde caen los armónicos (un cepstro sí dependía, ±15 % entre
 * dos vocales naturales con las mismas formantes) y solo se mueve si se
 * mueven las formantes.
 */
export function envelopeCentroid(x: Float32Array, from: number, f0: number): number {
  const N = 8192;
  const fft = new Fft(N);
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
    re[i] = x[from + i]! * w;
  }
  fft.forward(re, im);
  const mag = (k: number): number => Math.hypot(re[k]!, im[k]!);
  const fs: number[] = [];
  const as: number[] = [];
  for (let h = 1; h * f0 < 4600; h++) {
    const c = (h * f0 * N) / SR;
    const reach = Math.max(1, Math.floor((0.3 * f0 * N) / SR));
    let best = Math.round(c);
    for (let k = Math.round(c) - reach; k <= Math.round(c) + reach; k++) if (mag(k) > mag(best)) best = k;
    fs.push((best * SR) / N);
    as.push(mag(best));
  }
  let num = 0;
  let den = 0;
  let j = 0;
  for (let f = 150; f <= 4000; f += 5) {
    while (j + 1 < fs.length && fs[j + 1]! < f) j++;
    let e: number;
    if (f <= fs[0]!) e = as[0]!;
    else if (j + 1 >= fs.length) e = as[as.length - 1]!;
    else e = as[j]! + ((as[j + 1]! - as[j]!) * (f - fs[j]!)) / (fs[j + 1]! - fs[j]!);
    num += f * e;
    den += e;
  }
  return num / den;
}
