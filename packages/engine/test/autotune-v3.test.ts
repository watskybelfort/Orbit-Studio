/**
 * Orbit Autotune, v3.24: «a veces lo siento muy raro». Un test por cada causa
 * medida en tomas reales y en un banco sintético con verdad de tono conocida.
 *
 *  - Octavas sostenidas: una «i» o una «u» (2.º armónico sobre la primera
 *    formante) subía una octava, y la voz con aire la bajaba, cientos de ms.
 *  - Lecturas sueltas en el borde de una consonante movían nota y corrección
 *    durante 5-10 ms: el gorgoteo del rap (29 saltos de corrección por segundo).
 *  - Puerta de nivel absoluta: afinaba el beat colado al micro entre frases y
 *    no veía una voz limpia grabada baja.
 */

import { describe, expect, it } from 'vitest';
import { AUTOTUNE_SCALES } from '@orbit/core';
import { AutotuneUnit } from '../src/dsp/autotune';
import { PitchDetector } from '../src/dsp/autotune-detector';
import { melody, rap, voice } from './autotune-voz';

const MENOR = AUTOTUNE_SCALES.indexOf('Menor natural');
const RATES = [44100, 48000];
const hzOf = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12);

type Formants = readonly (readonly [number, number, number])[];
/** Frecuencia, ancho y peso de cada resonancia. */
const I: Formants = [[300, 40, 1], [2200, 100, 0.35], [3000, 160, 0.35], [3700, 250, 0.3]];
const A: Formants = [[730, 90, 1], [1090, 110, 0.8], [2440, 160, 0.4]];

/** Vocal fuente-filtro (armónicos 1/k con fase continua), `midi` en curva. */
function sing(sr: number, seconds: number, midi: (t: number) => number, f: Formants, amp = 0.3): Float32Array {
  const out = new Float32Array(Math.round(seconds * sr));
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const f0 = hzOf(midi(i / sr));
    phase += (2 * Math.PI * f0) / sr;
    let v = 0;
    for (let k = 1; k * f0 < 5000; k++) {
      let e = 0;
      for (const [fc, bw, g] of f) e += g / Math.sqrt(1 + ((k * f0 - fc) / (bw / 2)) ** 2);
      v += (e * Math.sin(k * phase)) / k;
    }
    out[i] = amp * v;
  }
  return out;
}

function noise(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s / 4294967296) * 2 - 1;
  };
}

function rms(x: Float32Array, from = 0, to = x.length): number {
  let e = 0;
  for (let i = from; i < to; i++) e += x[i]! ** 2;
  return Math.sqrt(e / (to - from));
}

/** Todas las lecturas del detector: instante (s) y tono (NaN sin voz). */
function readings(sr: number, x: Float32Array, range: number): { at: number; midi: number }[] {
  const det = new PitchDetector(sr);
  det.configure(range, 0.5);
  const out: { at: number; midi: number }[] = [];
  for (let i = 0; i < x.length; i++) if (det.tick(x[i]!)) out.push({ at: i / sr, midi: det.voiced ? det.midi : NaN });
  return out;
}

interface Run {
  out: Float32Array;
  latency: number;
  points: { at: number; input: number; target: number; output: number; voiced: boolean }[];
}

function autotune(sr: number, x: Float32Array, params: Record<string, number>): Run {
  const u = new AutotuneUnit(sr);
  u.setParams({ root: 9, scale: MENOR, speed: 0, ...params });
  const out = new Float32Array(x);
  const l = new Float32Array(128);
  const r = new Float32Array(128);
  const pts = new Float32Array(256);
  const points: Run['points'] = [];
  for (let at = 0; at < x.length; at += 128) {
    const n = Math.min(128, x.length - at);
    l.set(x.subarray(at, at + n));
    r.set(l);
    u.process(l, r, n);
    out.set(l.subarray(0, n), at);
    const k = u.readPitch(pts);
    for (let j = 0; j < k; j++) {
      points.push({
        at: (at + n) / sr,
        input: pts[4 * j]!,
        target: pts[4 * j + 1]!,
        output: pts[4 * j + 2]!,
        voiced: pts[4 * j + 3]! > 0,
      });
    }
  }
  return { out, latency: u.latency, points };
}

const octaveErrors = (r: { at: number; midi: number }[], truth: (t: number) => number, from: number): number => {
  const v = r.filter((p) => p.at > from && !Number.isNaN(p.midi));
  return v.filter((p) => Math.abs(p.midi - truth(p.at)) > 6).length / Math.max(1, v.length);
};

describe.each(RATES)('Autotune v3.24 a %i Hz — octavas', (sr) => {
  it('una «i» tras una nota más aguda no se queda una octava arriba', () => {
    // Do4 en «a» y Re3 en «i»: el 2.º armónico de Re3 cae sobre la primera
    // formante. La guarda de octava prefería el tono «más cercano al anterior»
    // y no lo soltaba en toda la nota.
    const n = Math.round(0.4 * sr);
    const x = new Float32Array(3 * n);
    x.set(sing(sr, 0.4, () => 60, A), 0);
    x.set(sing(sr, 0.8, (t) => 50 + 0.2 * Math.sin(2 * Math.PI * 5.5 * t), I).subarray(0, 2 * n), n);
    expect(octaveErrors(readings(sr, x, 1), () => 50, 0.44)).toBeLessThan(0.02);
  });

  it('la voz con aire no se cae una octava', () => {
    // Con ruido d(T) ≈ d(2T): una lectura mala bastaba para quedarse abajo.
    for (const [midi, range] of [[55, 1], [64, 0]] as const) {
      const x = sing(sr, 2, () => midi, A, 0.3);
      const rnd = noise(7);
      const level = rms(x);
      let lp = 0;
      for (let i = 0; i < x.length; i++) {
        lp += 0.35 * (rnd() - lp);
        x[i] = x[i]! + 2 * level * lp;
      }
      const r = readings(sr, x, range);
      expect(r.filter((p) => !Number.isNaN(p.midi)).length).toBeGreaterThan(0.5 * r.length);
      // Antes: 98-100 % de las lecturas una octava abajo.
      expect(octaveErrors(r, () => midi, 0.1)).toBeLessThan(0.06);
    }
  });
});

describe.each(RATES)('Autotune v3.24 a %i Hz — lecturas que nadie ha cantado', (sr) => {
  /** Una vocal en 44,3 con trozos de `ms` de otro tono metidos dentro. */
  const interrupted = (ms: number): { x: Float32Array; at: number[] } => {
    const x = sing(sr, 2.2, () => 44.3, A);
    const others = [48.6, 39.2, 51.5, 41].map((m) => sing(sr, 0.1, () => m, A));
    const at: number[] = [];
    others.forEach((o, k) => {
      const from = Math.round((0.5 + 0.4 * k) * sr);
      at.push(from / sr);
      x.set(o.subarray(0, Math.round((ms / 1000) * sr)), from);
    });
    return { x, at };
  };

  it.each([
    ['Formantes', 0],
    ['Directo', 1],
  ])('un borde de consonante de 10 ms no cambia la nota ni mueve la corrección [%s]', (_n, mode) => {
    const { x } = interrupted(10);
    const p = autotune(sr, x, { mode }).points.filter((q) => q.at > 0.2 && q.voiced);
    expect(p.length).toBeGreaterThan(600);
    // La nota es La1 (45) toda la vocal…
    expect(p.filter((q) => Math.round(q.target) !== 45).length).toBe(0);
    // …y la corrección no salta detrás de una lectura suelta.
    let jumps = 0;
    for (let i = 1; i < p.length; i++) {
      if (Math.abs(p[i]!.output - p[i]!.input - (p[i - 1]!.output - p[i - 1]!.input)) > 0.6) jumps++;
    }
    expect(jumps).toBe(0);
  });

  it('un salto de verdad no pasa por una nota intermedia', () => {
    // De La1 a Mi3 (19 st) de golpe: la media de 10 ms mezclaba los dos tonos
    // y elegía 2 ms una nota de en medio.
    const x = sing(sr, 1, (t) => (t < 0.5 ? 45.1 : 64.1), A);
    const p = autotune(sr, x, { mode: 1 }).points.filter((q) => q.at > 0.2 && q.voiced);
    expect([...new Set(p.map((q) => Math.round(q.target)))]).toEqual([45, 64]);
    const first = p.find((q) => Math.round(q.target) === 64)!;
    expect(first.at - 0.5).toBeLessThan(0.025);
  });
});

describe.each(RATES)('Autotune v3.24 a %i Hz — puerta de nivel', (sr) => {
  it('una voz limpia grabada muy baja (−55 dBFS) también se afina', () => {
    const x = sing(sr, 1, () => 57.35, A);
    const g = Math.pow(10, -55 / 20) / rms(x);
    for (let i = 0; i < x.length; i++) x[i] = x[i]! * g;
    const p = autotune(sr, x, { mode: 1 }).points.filter((q) => q.at > 0.1);
    expect(p.filter((q) => q.voiced && Math.abs(q.output - 57) < 0.05).length / p.length).toBeGreaterThan(0.95);
  });

  it('lo que se cuela al micro 26 dB por debajo de la voz no se afina', () => {
    // Una frase, y luego solo el acorde del beat por los audífonos: tiene que
    // salir como entró (retrasado `latency`), sin que el autotune lo mueva.
    const voz = sing(sr, 1, () => 57.3, A);
    const beat = sing(sr, 1.2, () => 62.4, A);
    const g = (rms(voz) * Math.pow(10, -26 / 20)) / rms(beat);
    const x = new Float32Array(Math.round(2.2 * sr));
    x.set(voz, 0);
    for (let i = 0; i < beat.length && voz.length + i < x.length; i++) x[voz.length + i] = beat[i]! * g;
    const { out, latency } = autotune(sr, x, { mode: 1 });
    const from = Math.round(1.12 * sr);
    let diff = 0;
    for (let i = from; i < out.length; i++) diff = Math.max(diff, Math.abs(out[i]! - x[i - latency]!));
    expect(diff).toBe(0);
  });

  it('tras cantar fuerte, una estrofa suave (−24 dB) vuelve a afinarse', () => {
    const x = sing(sr, 5, () => 57.3, A);
    const soft = Math.pow(10, -24 / 20);
    for (let i = Math.round(1.5 * sr); i < x.length; i++) x[i] = x[i]! * (i < 1.7 * sr ? 0 : soft);
    const p = autotune(sr, x, { mode: 1 }).points.filter((q) => q.at > 4);
    expect(p.every((q) => q.voiced && Math.abs(q.output - 57) < 0.05)).toBe(true);
  });
});

/** Una frase de ocho sílabas alrededor de `midi`, con un silencio delante de cada una. */
const phrase = (sr: number, midi: number): Float32Array => {
  const step = Math.round(0.2 * sr);
  const x = new Float32Array(8 * step);
  [0.3, 2.2, 0.3, -1.8, 0.3, 3.2, 2.2, 0.3].forEach((d, k) => {
    x.set(sing(sr, 0.15, () => midi + d, k % 2 ? I : A), k * step + Math.round(0.05 * sr));
  });
  return x;
};

describe.each(RATES)('Autotune v3.24 a %i Hz — la voz no se queda en seco', (sr) => {
  it('la frase que sigue a un grito 24 dB más fuerte se afina desde la primera sílaba', () => {
    // La puerta relativa la dejaba en seco ~1 s (90 % a −26 dB, medido).
    const shout = sing(sr, 0.8, () => 62, A);
    const soft = phrase(sr, 57);
    const g = Math.pow(10, -24 / 20);
    const x = new Float32Array(shout.length + soft.length);
    x.set(shout, 0);
    soft.forEach((v, i) => (x[shout.length + i] = v * g));
    const start = shout.length / sr;
    const p = autotune(sr, x, { mode: 1 }).points.filter((q) => {
      const t = (q.at - start) % 0.2;
      return q.at > start && t > 0.075 && t < 0.195;
    });
    expect(p.length).toBeGreaterThan(300);
    expect(p.filter((q) => q.voiced).length / p.length).toBeGreaterThan(0.97);
  });

  /** Tanto por uno de `out` que es la entrada retrasada tal cual, entre los instantes que acepta `inside`. */
  const dryShare = (x: Float32Array, run: Run, inside: (t: number) => boolean): number => {
    let dry = 0;
    let n = 0;
    for (let i = run.latency; i + 32 <= x.length; i += 32) {
      if (!inside((i - run.latency) / sr)) continue;
      let e = 0;
      for (let j = 0; j < 32; j++) e = Math.max(e, Math.abs(run.out[i + j]! - x[i + j - run.latency]!));
      n++;
      if (e < 1e-6) dry++;
    }
    return dry / n;
  };

  it('al transponer, el rap grave no deja trozos en la octava de abajo', () => {
    // Las lecturas que esperan a creerse, y el salto de nivel de una «m» a la
    // vocal, salían en seco: con «Ardilla», trozos una octava por debajo del
    // resto (del 4,9 al 13,4 % de las tramas de rap grave).
    const { x, truth } = voice(sr, rap(42, 45, 31));
    const run = autotune(sr, x, { mode: 1, range: 2, transpose: 12 });
    const back = Math.round(0.03 * sr);
    const v = dryShare(x, run, (t) => {
      const i = Math.round(t * sr);
      return !Number.isNaN(truth[i]!) && !Number.isNaN(truth[i - back] ?? NaN);
    });
    expect(v).toBeLessThan(0.02);
  });
});

describe.each(RATES)('Autotune v3.24 a %i Hz — melodía con aire', (sr) => {
  it('la voz aguda con aire y vibrato se va menos a la octava y a la duodécima de abajo', () => {
    let bad = 0;
    let voiced = 0;
    let all = 0;
    for (const seed of [6, 11]) {
      const { x, truth } = voice(sr, melody(64, 10, seed), { scale: 1.17, breath: 0.1 });
      for (const r of readings(sr, x, 0)) {
        const i = Math.round((r.at - 0.006) * sr);
        const t = truth[i] ?? NaN;
        if (Number.isNaN(t) || Number.isNaN(truth[i - Math.round(0.02 * sr)] ?? NaN)) continue;
        all++;
        if (Number.isNaN(r.midi)) continue;
        voiced++;
        if (Math.abs(r.midi - t) > 6) bad++;
      }
    }
    expect(voiced / all).toBeGreaterThan(0.95);
    // Antes 0,28-0,30; ahora 0,20-0,22. No es cero: ver «Lo que NO resuelve» en
    // la cabecera de `AIR_APER`.
    expect(bad / voiced).toBeLessThan(0.25);
  });
});
