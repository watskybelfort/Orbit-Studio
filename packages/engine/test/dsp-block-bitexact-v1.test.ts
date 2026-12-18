/**
 * Los caminos por bloque y los atajos de `dsp/` dan EXACTAMENTE lo mismo que
 * el código por muestra al que sustituyen.
 *
 * Existen por la basura (un double que cruza una llamada que V8 no inlinea
 * sale empaquetado; ver `alloc-dsp-heap-v1.test.ts`) o por la CPU (un `log10`
 * o un `tanh` que no cambia nada). Ninguno puede cambiar el sonido: el golden
 * lo vigila con sus fixtures, y esto lo fija pieza a pieza con señales que
 * los fixtures no recorren (barridos de nivel, todas las etapas de una
 * envolvente, el corte moviéndose a saltos…). Cada referencia es
 * el código de antes, copiado tal cual.
 */

import { describe, expect, it } from 'vitest';
import { createEffect } from '../src/dsp/effects';
import { ADSR, DecayEnv } from '../src/dsp/env';
import { Allpass1, Biquad, SVF } from '../src/dsp/filters';
import { DelayLine } from '../src/dsp/delayline';
import { Reverb } from '../src/dsp/reverb';
import { TWO_PI } from '../src/dsp/osc';

const SR = 48000;
const N = 128;

/** Igualdad bit a bit de dos buffers (NaN incluido). */
function sameBits(a: ArrayLike<number>, b: ArrayLike<number>): number {
  expect(a.length).toBe(b.length);
  for (let i = 0; i < a.length; i++) {
    if (!Object.is(a[i], b[i])) return i;
  }
  return -1;
}

/** Un barrido de nivel de −90 a +6 dBFS con un seno de 220 Hz, y de vuelta. */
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

function runUnit(kind: Parameters<typeof createEffect>[0], params: Record<string, number>, l0: Float32Array, r0: Float32Array) {
  const u = createEffect(kind, SR);
  u.setParams(params);
  const l = l0.slice();
  const r = r0.slice();
  for (let s = 0; s < l.length; s += N) {
    const m = Math.min(N, l.length - s);
    u.process(l.subarray(s, s + m), r.subarray(s, s + m), m, null, null);
  }
  return { l, r, unit: u };
}

describe('phaser: las allpass escritas en el bucle son `Allpass1`', () => {
  /** `PhaserUnit.process` de antes, con `Allpass1`. */
  function reference(p: Record<string, number>, l: Float32Array, r: Float32Array): void {
    const apsL = Array.from({ length: 8 }, () => new Allpass1());
    const apsR = Array.from({ length: 8 }, () => new Allpass1());
    const rate = p['rate'] ?? 0.4;
    const depth = p['depth'] ?? 0.7;
    const stages = Math.min(8, Math.max(2, Math.round(p['stages'] ?? 4)));
    const feedback = p['feedback'] ?? 0.3;
    let phase = 0;
    let fbL = 0;
    let fbR = 0;
    const inc = rate / SR;
    for (let i = 0; i < l.length; i++) {
      const lfo = 0.5 + 0.5 * Math.sin(TWO_PI * phase);
      const f = 300 * Math.pow(10, depth * lfo);
      for (let s = 0; s < stages; s++) {
        apsL[s]!.set(f * (1 + s * 0.15), SR);
        apsR[s]!.set(f * (1 + s * 0.15) * 1.03, SR);
      }
      let a = l[i]! + fbL * feedback;
      let b = r[i]! + fbR * feedback;
      for (let s = 0; s < stages; s++) {
        a = apsL[s]!.tick(a);
        b = apsR[s]!.tick(b);
      }
      fbL = a + 1e-20;
      fbR = b + 1e-20;
      l[i] = l[i]! + a;
      r[i] = r[i]! + b;
      phase = (phase + inc) % 1;
    }
  }

  for (const p of [{}, { stages: 8, depth: 1, rate: 3, feedback: 0.9 }, { stages: 2, depth: 0.1 }] as Record<string, number>[]) {
    it(`bit a bit con ${JSON.stringify(p)}`, () => {
      const { l: l0, r: r0 } = levelSweep(1.5);
      const got = runUnit('phaser', p, l0, r0);
      const l = l0.slice();
      const r = r0.slice();
      reference(p, l, r);
      expect(sameBits(got.l, l)).toBe(-1);
      expect(sameBits(got.r, r)).toBe(-1);
    });
  }
});

describe('chorus: el paneo precalculado es el mismo double', () => {
  function reference(p: Record<string, number>, l: Float32Array, r: Float32Array): void {
    const lines = Array.from({ length: 6 }, () => new DelayLine(Math.ceil(SR * 0.06)));
    const phases = Array.from({ length: 6 }, (_, i) => i / 6);
    const rate = p['rate'] ?? 0.8;
    const depth = p['depth'] ?? 0.5;
    const voices = Math.min(6, Math.max(2, Math.round(p['voices'] ?? 3)));
    for (let s = 0; s < l.length; s += N) {
      const m = Math.min(N, l.length - s);
      const inc = rate / SR;
      const base = 0.014 * SR;
      const mod = 0.008 * SR * depth;
      for (let i = s; i < s + m; i++) {
        const mono = (l[i]! + r[i]!) * 0.5;
        let outL = 0;
        let outR = 0;
        for (let v = 0; v < voices; v++) {
          const line = lines[v]!;
          const ph = phases[v]!;
          const d = base + mod * Math.sin(TWO_PI * ph);
          const x = line.read(d);
          line.write(mono);
          const pan = voices === 1 ? 0 : (v / (voices - 1)) * 2 - 1;
          outL += x * Math.sqrt((1 - pan) / 2);
          outR += x * Math.sqrt((1 + pan) / 2);
          phases[v] = (ph + inc * (1 + v * 0.07)) % 1;
        }
        const norm = 2 / voices;
        l[i] = outL * norm;
        r[i] = outR * norm;
      }
    }
  }

  for (const p of [{}, { voices: 6, depth: 1, rate: 2 }, { voices: 2 }, { voices: 5 }] as Record<string, number>[]) {
    it(`bit a bit con ${JSON.stringify(p)}`, () => {
      const { l: l0, r: r0 } = levelSweep(1);
      const got = runUnit('chorus', p, l0, r0);
      const l = l0.slice();
      const r = r0.slice();
      reference(p, l, r);
      expect(sameBits(got.l, l)).toBe(-1);
      expect(sameBits(got.r, r)).toBe(-1);
    });
  }
});

describe('reverb: `processBlock` es `tick` muestra a muestra', () => {
  for (const [size, damp, width, pre] of [
    [0.6, 0.4, 1, 0.02],
    [1, 0, 0.3, 0],
    [0.2, 1, 0, 0.25],
  ] as const) {
    it(`bit a bit con size ${size}, damp ${damp}, width ${width}, predelay ${pre}`, () => {
      const { l: l0, r: r0 } = levelSweep(1.5);
      const a = new Reverb(SR);
      const b = new Reverb(SR);
      a.set(size, damp, width, pre, SR);
      b.set(size, damp, width, pre, SR);
      const l = l0.slice();
      const r = r0.slice();
      for (let s = 0; s < l.length; s += N) {
        const m = Math.min(N, l.length - s);
        a.processBlock(l.subarray(s, s + m), r.subarray(s, s + m), m);
      }
      const out: [number, number] = [0, 0];
      const rl = new Float32Array(l0.length);
      const rr = new Float32Array(l0.length);
      for (let i = 0; i < l0.length; i++) {
        b.tick(l0[i]!, r0[i]!, out);
        rl[i] = out[0];
        rr[i] = out[1];
      }
      expect(sameBits(l, rl)).toBe(-1);
      expect(sameBits(r, rr)).toBe(-1);
    });
  }
});

describe('distorsión: el denominador fuera del bucle', () => {
  /** `DistortionUnit.process` de antes, modo por defecto. */
  function reference(p: { drive: number; tone: number; output: number }, l: Float32Array, r: Float32Array): void {
    const toneL = new Biquad().lowpass(p.tone, 0.707, SR);
    const toneR = new Biquad();
    toneR.copyFrom(toneL);
    const k = 1 + p.drive * 24;
    const a = new Float64Array(N);
    const b = new Float64Array(N);
    for (let s = 0; s < l.length; s += N) {
      const m = Math.min(N, l.length - s);
      for (let j = 0; j < m; j++) {
        a[j] = l[s + j]!;
        b[j] = r[s + j]!;
      }
      for (let j = 0; j < m; j++) a[j] = Math.tanh(a[j]! * k) / Math.tanh(k * 0.25);
      for (let j = 0; j < m; j++) b[j] = Math.tanh(b[j]! * k) / Math.tanh(k * 0.25);
      toneL.processBlock(a, 0, m);
      toneR.processBlock(b, 0, m);
      for (let j = 0; j < m; j++) {
        l[s + j] = a[j]! * p.output * 0.5;
        r[s + j] = b[j]! * p.output * 0.5;
      }
    }
  }

  for (const p of [{ drive: 0.4, tone: 4000, output: 1 }, { drive: 1, tone: 12000, output: 0.7 }, { drive: 0, tone: 300, output: 1 }]) {
    it(`modo por defecto bit a bit con ${JSON.stringify(p)}`, () => {
      const { l: l0, r: r0 } = levelSweep(0.5);
      const got = runUnit('distortion', { ...p, mode: 0 }, l0, r0);
      const l = l0.slice();
      const r = r0.slice();
      reference(p, l, r);
      expect(sameBits(got.l, l)).toBe(-1);
      expect(sameBits(got.r, r)).toBe(-1);
    });
  }
});

describe('SVF: `tickAt` y `processSetAt` son `set` + `tick`', () => {
  it('con el corte moviéndose en unas muestras sí y en otras no', () => {
    for (const type of [0, 1, 2, 3]) {
      const a = new SVF('per-sample');
      const b = new SVF('per-sample');
      const c = new SVF('per-block');
      const d = new SVF('per-block');
      const { l: x } = levelSweep(0.2);
      const n = x.length;
      const cut = new Float64Array(n);
      for (let j = 0; j < n; j++) cut[j] = j % 7 === 0 ? 200 + 15000 * Math.abs(Math.sin(j * 0.001)) : Number.NaN;
      const viaSetAt = Float64Array.from(x);
      const viaTickAt = Float64Array.from(x);
      const ref = Float64Array.from(x);
      const refC = Float64Array.from(x);
      for (let s = 0; s < n; s += N) {
        const m = Math.min(N, n - s);
        a.processSetAt(viaSetAt, cut, s, s + m, type, 0.6, SR);
      }
      for (let j = 0; j < n; j++) {
        if (!Number.isNaN(cut[j]!)) {
          b.set(cut[j]!, 0.6, SR);
          d.set(cut[j]!, 0.6, SR);
        }
        ref[j] = b.tick(ref[j]!, type);
        refC[j] = d.tick(refC[j]!, type);
        if (!Number.isNaN(cut[j]!)) c.set(cut[j]!, 0.6, SR);
        c.tickAt(viaTickAt, j, type);
      }
      expect(sameBits(viaSetAt, ref)).toBe(-1);
      expect(sameBits(viaTickAt, refC)).toBe(-1);
    }
  });
});

describe('envolventes: `fill` es `tick` repetido', () => {
  it('ADSR por todas sus etapas, con el note-off a mitad de trozo', () => {
    for (const [a, d, s, r] of [
      [0.005, 0.3, 0.7, 0.25],
      [0, 0, 0, 0],
      [0.2, 1, 1, 0.4],
      [0.001, 0.05, 0.0001, 2],
    ] as const) {
      const e1 = new ADSR();
      const e2 = new ADSR();
      e1.set(a, d, s, r, SR);
      e2.set(a, d, s, r, SR);
      const buf = new Float64Array(N);
      const got: number[] = [];
      const want: number[] = [];
      // Antes de `on()` (Idle: ceros) y después.
      e1.fill(buf, 0, 16);
      got.push(...buf.subarray(0, 16));
      for (let i = 0; i < 16; i++) want.push(e2.tick());
      e1.on();
      e2.on();
      for (let blk = 0; blk < 800; blk++) {
        if (blk === 400) {
          // note-off entre bloques, a 37 muestras de un trozo partido.
          e1.fill(buf, 0, 37);
          got.push(...buf.subarray(0, 37));
          for (let i = 0; i < 37; i++) want.push(e2.tick());
          e1.off();
          e2.off();
        }
        e1.fill(buf, 0, N);
        got.push(...buf);
        for (let i = 0; i < N; i++) want.push(e2.tick());
      }
      expect(sameBits(got, want)).toBe(-1);
      expect(e1.active).toBe(e2.active);
    }
  });

  it('DecayEnv', () => {
    const e1 = new DecayEnv();
    const e2 = new DecayEnv();
    e1.trigger(0.3, SR);
    e2.trigger(0.3, SR);
    const buf = new Float64Array(N);
    const got: number[] = [];
    const want: number[] = [];
    for (let blk = 0; blk < 300; blk++) {
      e1.fill(buf, 0, N);
      got.push(...buf);
      for (let i = 0; i < N; i++) want.push(e2.tick());
    }
    expect(sameBits(got, want)).toBe(-1);
  });
});
