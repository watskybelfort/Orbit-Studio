/**
 * La FFT hace sus pasadas de dos en dos, y tiene que dar los MISMOS bits que la
 * radix-2 de una en una que fijó el sonido del Convolver (y las claves, los
 * golpes y el tono que se detectan con ella). La referencia es esa versión.
 */
import { describe, expect, it } from 'vitest';
import { Fft } from '../src/dsp/fft';

function reference(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  const bits = Math.log2(n);
  for (let i = 0; i < n; i++) {
    let j = 0;
    for (let b = 0; b < bits; b++) j |= ((i >> b) & 1) << (bits - 1 - b);
    if (j > i) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    for (let base = 0; base < n; base += size) {
      for (let j = base, k = 0; j < base + half; j++, k += n / size) {
        const c = Math.cos((2 * Math.PI * k) / n);
        const s = -Math.sin((2 * Math.PI * k) / n);
        const p = j + half;
        const tr = re[p]! * c - im[p]! * s;
        const ti = re[p]! * s + im[p]! * c;
        re[p] = re[j]! - tr;
        im[p] = im[j]! - ti;
        re[j] = re[j]! + tr;
        im[j] = im[j]! + ti;
      }
    }
  }
}

const bitsOf = (x: Float32Array) => new Uint32Array(x.buffer.slice(0));

function noise(n: number, seed: number): Float32Array {
  let s = seed;
  return new Float32Array(n).map(() => (s = (Math.imul(s, 1103515245) + 12345) | 0) / 2147483648);
}

describe('Fft: bit a bit la radix-2 de siempre', () => {
  for (const n of [2, 4, 8, 16, 32, 256, 2048, 4096, 8192]) {
    it(`n = ${n}: ruido, entrada real con media ventana a cero, ceros y −0`, () => {
      const fft = new Fft(n);
      const half = noise(n, 11);
      half.fill(0, n >> 1);
      const inputs: [Float32Array, Float32Array][] = [
        [noise(n, 3), noise(n, 5)],
        [half, new Float32Array(n)],
        [new Float32Array(n), new Float32Array(n)],
        [new Float32Array(n).fill(-0), noise(n, 9).map((x, i) => (i % 3 === 0 ? -0 : x * 1e-30))],
      ];
      for (const [re, im] of inputs) {
        const expRe = re.slice();
        const expIm = im.slice();
        reference(expRe, expIm);
        const gotRe = re.slice();
        const gotIm = im.slice();
        fft.forward(gotRe, gotIm);
        expect(bitsOf(gotRe)).toEqual(bitsOf(expRe));
        expect(bitsOf(gotIm)).toEqual(bitsOf(expIm));
      }
    });
  }
});
