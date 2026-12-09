/**
 * Cambio de altura con preservación de formantes (`render/pitch-pvoc.ts`) y el
 * TD-PSOLA con marcas de época (`render/pitch.ts`), medidos.
 *
 * La vocal sintética («a»: F1 700, F2 1220 Hz, a 196 Hz) se sube +7 semitonos y
 * se compara, armónico a armónico hasta 3 kHz, con la MISMA vocal cantada de
 * verdad a esa altura: preservar formantes es exactamente que esos niveles
 * coincidan. (Un centroide de envolvente se probó primero y no sirve de vara:
 * con armónicos cada 294 Hz el propio medidor se desvía un 5-15 %.) Con lo
 * medido al escribirlo:
 *
 * - con preservación, error mediano por armónico < 2 dB (0,9 dB); sin ella,
 *   > 6 dB (7,1 dB: la voz de ardilla);
 * - la altura llega a < 3 cents de lo pedido (0,07);
 * - `formantShift` +4 st sube el centro de energía de los armónicos > 10 % (17 %);
 * - PSOLA: un tono a 440 + 30 cents corregido queda a < 3 cents de 440;
 * - una «s» intercalada sale IDÉNTICA bit a bit en los dos caminos;
 * - la duración no cambia.
 */

import { describe, expect, it } from 'vitest';
import { Fft } from '../src/dsp/fft';
import { correctPitch, detectPitchTrack, type PitchTrack } from '../src/render/pitch';
import { pvocShiftPitch } from '../src/render/pitch-pvoc';
import { SR, highpass, hz, noise, sing } from './vocal-synth';

const VOCAL = sing(1.2, () => 196);
const PISTA = detectPitchTrack(VOCAL, SR);
const QUINTA = Math.pow(2, 7 / 12);

function ratios(track: PitchTrack, r: number): Float32Array {
  return new Float32Array(track.f0.length).fill(r);
}

/** Nivel (dB) del armónico en `f` Hz, en la parte estable. */
function nivel(x: Float32Array, f: number): number {
  const N = 8192;
  const fft = new Fft(N);
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  for (let i = 0; i < N; i++) re[i] = x[20000 + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  fft.forward(re, im);
  const k = Math.round((f * N) / SR);
  let m = 0;
  for (let d = -2; d <= 2; d++) m = Math.max(m, Math.hypot(re[k + d]!, im[k + d]!));
  return 20 * Math.log10(m + 1e-12);
}

/**
 * Error mediano (dB) de los niveles de los armónicos de `x` (fundamental `f0`)
 * frente a los de `ref`, hasta 3 kHz, quitada la diferencia de nivel global.
 */
function errorDeEnvolvente(x: Float32Array, ref: Float32Array, f0: number): number {
  const d: number[] = [];
  for (let f = f0; f <= 3000; f += f0) d.push(nivel(x, f) - nivel(ref, f));
  const media = d.reduce((a, b) => a + b, 0) / d.length;
  const abs = d.map((v) => Math.abs(v - media)).sort((a, b) => a - b);
  return abs[abs.length >> 1]!;
}

/** Frecuencia media de los armónicos ponderada por su energía (hasta 3 kHz). */
function centroArmonico(x: Float32Array, f0: number): number {
  let a = 0;
  let b = 0;
  for (let f = f0; f <= 3000; f += f0) {
    const p = 10 ** (nivel(x, f) / 10);
    a += p * f;
    b += p;
  }
  return a / b;
}

function medianaHz(x: Float32Array): number {
  const v = Array.from(detectPitchTrack(x, SR).f0).filter((f) => f > 0).sort((p, q) => p - q);
  return v[v.length >> 1] ?? 0;
}

describe('pvocShiftPitch', () => {
  it('+7 st con formantes: cada armónico a < 2 dB de la vocal real; sin ellas, > 6 dB', () => {
    const f0 = 196 * QUINTA;
    const real = sing(1.2, () => f0);
    const con = pvocShiftPitch(VOCAL, VOCAL, SR, PISTA, ratios(PISTA, QUINTA), { preserveFormants: true });
    const sin = pvocShiftPitch(VOCAL, VOCAL, SR, PISTA, ratios(PISTA, QUINTA), { preserveFormants: false });
    expect(errorDeEnvolvente(con.left, real, f0)).toBeLessThan(2);
    expect(errorDeEnvolvente(sin.left, real, f0)).toBeGreaterThan(6);
    expect(Math.abs(1200 * Math.log2(medianaHz(con.left) / f0))).toBeLessThan(3);
    expect(con.left.length).toBe(VOCAL.length);
  });

  it('formantShift mueve la envolvente a propósito (timbre) sin mover la altura', () => {
    const base = centroArmonico(VOCAL, 196);
    const arriba = pvocShiftPitch(VOCAL, VOCAL, SR, PISTA, ratios(PISTA, 1), { formantShift: 4 });
    expect(centroArmonico(arriba.left, 196) / base).toBeGreaterThan(1.1);
    expect(Math.abs(1200 * Math.log2(medianaHz(arriba.left) / 196))).toBeLessThan(3);
  });
});

describe('PSOLA con marcas de época', () => {
  it('440 + 30 cents corregido queda a < 3 cents de 440', () => {
    const x = sing(1, () => hz(69, 30));
    const out = correctPitch(x, x, SR, { strength: 1, glideSec: 0.005 });
    expect(Math.abs(1200 * Math.log2(medianaHz(out.left) / 440))).toBeLessThan(3);
  });
});

describe('los tramos sin voz no se tocan', () => {
  const s = highpass(noise(0.4, 11), 6000);
  for (let i = 0; i < s.length; i++) s[i] = s[i]! * 0.2;
  const x = new Float32Array(VOCAL.length + s.length);
  x.set(VOCAL, 0);
  x.set(s, VOCAL.length);
  const t = detectPitchTrack(x, SR);
  /** Desde 30 ms después del final de la vocal: la «s» entera. */
  const desde = VOCAL.length + Math.round(0.03 * SR);

  it('vocoder: la «s» sale idéntica', () => {
    const out = pvocShiftPitch(x, x, SR, t, ratios(t, QUINTA));
    expect(Array.from(out.left.subarray(desde))).toEqual(Array.from(x.subarray(desde)));
  });

  it('PSOLA: la «s» sale idéntica', () => {
    const out = correctPitch(x, x, SR, { track: t, ratioCurve: ratios(t, QUINTA) });
    expect(Array.from(out.left.subarray(desde))).toEqual(Array.from(x.subarray(desde)));
  });
});
