/**
 * Detector YIN + pYIN (`analysis/pitch-yin.ts`), medido.
 *
 * El detector anterior era una autocorrelación con ±40 cents de tolerancia en
 * los tests y un umbral de energía como único voicing. Lo que se fija aquí, con
 * lo medido al escribirlo entre paréntesis:
 *
 * - tonos con armónicos de 80 a 900 Hz: error medio < 3 cents (≤ 0,02);
 * - ningún error grueso de octava (> 50 cents) con el 2.º armónico MÁS fuerte
 *   que la fundamental (0 de 168 frames);
 * - ruido blanco y una «s» (ruido paso alto a 6 kHz): voicedProb < 0,2 en ≥ 95 %
 *   de los frames (100 %) y ningún frame con tono;
 * - una toma de 60 s a 44,1 kHz por debajo de 5 s (0,66 s en local, solo; con
 *   la suite entera en paralelo y otros procesos se midió hasta ×7, y un
 *   techo ajustado sería un test que falla por la máquina, no por el código.
 *   El reporter de `test:timeouts` vigila la cola).
 */

import { describe, expect, it } from 'vitest';
import { detectPitchYin } from '../src/analysis/pitch-yin';
import { SR, highpass, noise } from './vocal-synth';

/** Tono con armónicos: `h2` es el peso del 2.º armónico (la fundamental pesa 0,5). */
function tono(f: number, seconds: number, h2 = 0.25): Float32Array {
  const n = Math.round(seconds * SR);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = (2 * Math.PI * f * i) / SR;
    x[i] = 0.5 * Math.sin(p) + h2 * Math.sin(2 * p) + 0.1 * Math.sin(3 * p);
  }
  return x;
}

function errores(track: { f0: Float32Array }, f: number): { media: number; gruesos: number; voz: number } {
  let suma = 0;
  let voz = 0;
  let gruesos = 0;
  for (const v of track.f0) {
    if (v <= 0) continue;
    const e = Math.abs(1200 * Math.log2(v / f));
    suma += e;
    voz++;
    if (e > 50) gruesos++;
  }
  return { media: voz ? suma / voz : Infinity, gruesos, voz };
}

describe('detectPitchYin', () => {
  it('80-900 Hz con armónicos: error medio < 3 cents, sin errores gruesos', () => {
    for (const f of [80, 110, 165, 220, 330, 440, 660, 900]) {
      const t = detectPitchYin(tono(f, 1), SR);
      const e = errores(t, f);
      expect(e.voz, `${f} Hz`).toBeGreaterThan(t.f0.length * 0.95);
      expect(e.media, `${f} Hz`).toBeLessThan(3);
      expect(e.gruesos, `${f} Hz`).toBe(0);
    }
  });

  it('2.º armónico más fuerte que la fundamental: 0 % de errores de octava', () => {
    const t = detectPitchYin(tono(200, 1, 1.2), SR);
    const e = errores(t, 200);
    expect(e.voz).toBeGreaterThan(0);
    expect(e.gruesos).toBe(0);
  });

  it('ruido blanco y una «s» no son voz', () => {
    const blanco = noise(1, 3);
    for (let i = 0; i < blanco.length; i++) blanco[i] = blanco[i]! * 0.3;
    const ese = highpass(noise(1, 5), 6000);
    for (const x of [blanco, ese]) {
      const t = detectPitchYin(x, SR);
      const bajos = Array.from(t.voicedProb).filter((p) => p < 0.2).length;
      expect(bajos / t.voicedProb.length).toBeGreaterThanOrEqual(0.95);
      expect(Array.from(t.f0).filter((v) => v > 0)).toHaveLength(0);
    }
  });

  it('el silencio no inventa tono y una señal más corta que la ventana no revienta', () => {
    expect(Array.from(detectPitchYin(new Float32Array(SR), SR).f0).every((v) => v === 0)).toBe(true);
    expect(detectPitchYin(new Float32Array(100), SR).f0).toHaveLength(0);
    // Un rango grave a 96 kHz (el caso que reventaba el detector anterior).
    expect(() => detectPitchYin(tono(60, 0.5), 96000, { minHz: 40 })).not.toThrow();
  });

  it('el frame f describe f·hop + offset (tiempo bien alineado)', () => {
    // Un tono que empieza en 0,5 s: el primer frame con voz cae a ≤ 15 ms de ahí.
    const x = new Float32Array(SR);
    x.set(tono(220, 0.5), SR / 2);
    const t = detectPitchYin(x, SR);
    const first = Array.from(t.f0).findIndex((v) => v > 0);
    const sec = (first * t.hop + t.offset) / SR;
    expect(Math.abs(sec - 0.5)).toBeLessThan(0.015);
  });

  it('una toma de 60 s se analiza en < 5 s', () => {
    const x = tono(220, 60);
    const t0 = performance.now();
    detectPitchYin(x, SR);
    expect(performance.now() - t0).toBeLessThan(5000);
  }, 30000);

  it('es determinista', () => {
    const x = tono(300, 0.5);
    expect(detectPitchYin(x, SR).f0).toEqual(detectPitchYin(x, SR).f0);
  });
});
