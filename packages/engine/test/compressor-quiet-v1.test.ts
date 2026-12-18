/**
 * El compresor se salta el `log10` y el `pow` de cada muestra mientras la
 * envolvente está por debajo del umbral menos medio codo: ahí no comprime y la
 * ganancia es `makeup` exacta. Esto fija que el atajo da EXACTAMENTE lo mismo
 * que el código de antes (la referencia, copiada tal cual) con barridos de
 * nivel que cruzan el umbral, codo 0, codo negativo y umbrales por debajo de
 * los −120 dB en los que el atajo se apaga.
 */

import { describe, expect, it } from 'vitest';
import { createEffect } from '../src/dsp/effects';
import { EnvFollower } from '../src/dsp/filters';
import { TWO_PI } from '../src/dsp/osc';

const SR = 48000;
const N = 128;

function sameBits(a: ArrayLike<number>, b: ArrayLike<number>): number {
  expect(a.length).toBe(b.length);
  for (let i = 0; i < a.length; i++) {
    if (!Object.is(a[i], b[i])) return i;
  }
  return -1;
}

/** Un barrido de nivel de −90 a +6 dBFS y de vuelta. */
function levelSweep(seconds: number): { l: Float32Array; r: Float32Array } {
  const n = Math.round(seconds * SR);
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const u = i / n;
    const db = -90 + 96 * (u < 0.5 ? 2 * u : 2 - 2 * u);
    const a = Math.pow(10, db / 20);
    l[i] = a * Math.sin((TWO_PI * 220 * i) / SR);
    r[i] = a * Math.sin((TWO_PI * 331 * i) / SR + 0.4);
  }
  return { l, r };
}

function runUnit(params: Record<string, number>, l0: Float32Array, r0: Float32Array) {
  const u = createEffect('compressor', SR);
  u.setParams(params);
  const l = l0.slice();
  const r = r0.slice();
  for (let s = 0; s < l.length; s += N) {
    const m = Math.min(N, l.length - s);
    u.process(l.subarray(s, s + m), r.subarray(s, s + m), m, null, null);
  }
  return { l, r };
}

describe('compresor: el atajo bajo el umbral da la misma ganancia', () => {
  const dbToLin = (db: number) => Math.pow(10, db / 20);
  /** `CompressorUnit.process` de antes del atajo. */
  function reference(p: Record<string, number>, l: Float32Array, r: Float32Array): void {
    const env = new EnvFollower();
    const attackCoef = Math.exp(-1 / (Math.max(0.0001, p['attack'] ?? 0.01) * SR));
    const releaseCoef = Math.exp(-1 / (Math.max(0.0001, p['release'] ?? 0.15) * SR));
    const threshold = p['threshold'] ?? -18;
    const ratio = Math.max(1, p['ratio'] ?? 4);
    const knee = p['knee'] ?? 6;
    const makeupLin = dbToLin(p['makeup'] ?? 0);
    for (let i = 0; i < l.length; i++) {
      const det = Math.max(Math.abs(l[i]!), Math.abs(r[i]!));
      const e = env.tick(det, attackCoef, releaseCoef);
      const envDb = e <= 1e-6 ? -120 : 20 * Math.log10(e);
      const over = envDb - threshold;
      let gr = 0;
      if (over > knee / 2) {
        gr = over * (1 / ratio - 1);
      } else if (over > -knee / 2) {
        const x = over + knee / 2;
        gr = ((1 / ratio - 1) * x * x) / (2 * knee);
      }
      const g = dbToLin(gr) * makeupLin;
      l[i]! *= g;
      r[i]! *= g;
    }
  }

  const cases: Record<string, number>[] = [
    {},
    { threshold: -40, knee: 0, ratio: 8, makeup: 6 },
    { threshold: -10, knee: -4, ratio: 2 },
    { threshold: -6, knee: 24, ratio: 20, attack: 0.0005, release: 0.02 },
    { threshold: -130, knee: 6 },
    { threshold: -118, knee: 2, makeup: -3 },
  ];
  for (const p of cases) {
    it(`bit a bit con ${JSON.stringify(p)}`, () => {
      const { l: l0, r: r0 } = levelSweep(3);
      const got = runUnit(p, l0, r0);
      const l = l0.slice();
      const r = r0.slice();
      reference(p, l, r);
      expect(sameBits(got.l, l)).toBe(-1);
      expect(sameBits(got.r, r)).toBe(-1);
    });
  }
});
