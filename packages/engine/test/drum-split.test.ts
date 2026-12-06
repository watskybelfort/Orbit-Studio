/**
 * Tests de `splitDrums` (analysis/drum-split): la partición del stem de batería
 * en kick / snare / hats.
 *
 * Dos cosas distintas se fijan aquí:
 *  1. La propiedad dura: kick + snare + hats == entrada en cada muestra, para
 *     ruido, mezclas, mono/estéreo, longitudes raras y señales más cortas que la
 *     ventana. Si esto se rompe, sumar las tres pistas en el mixer ya no da el
 *     stem, y eso es un bug aunque "suene parecido".
 *  2. Que el reparto separa de verdad: un patrón sintético (bombo con caída de
 *     pitch, caja de ruido + tono, hats de ruido pasa-altos —nunca osciladores
 *     agudos, regla dura del repo—) se renderiza pieza a pieza y sumado, y cada
 *     salida se compara con su fuente aislada.
 *
 * Todo determinista: PRNG con semilla fija.
 */

import { describe, expect, it } from 'vitest';
import { Biquad } from '../src/dsp/filters';
import { splitDrums } from '../src/analysis/drum-split';

const SR = 44100;

/** PRNG mulberry32: reproducible entre ejecuciones. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function noise(len: number, seed: number, amp = 0.5): Float32Array {
  const r = rng(seed);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) out[i] = (r() * 2 - 1) * amp;
  return out;
}

// ── Piezas de batería ────────────────────────────────────────────────────────

/** Bombo: seno con caída de pitch 150 → 50 Hz y envolvente corta (2 ms de ataque). */
function addKick(out: Float32Array, at: number, amp = 0.9): void {
  const len = Math.floor(0.3 * SR);
  let phase = 0;
  for (let i = 0; i < len && at + i < out.length; i++) {
    const t = i / SR;
    const hz = 50 + 100 * Math.exp(-t * 25);
    phase += (2 * Math.PI * hz) / SR;
    const env = Math.min(1, t / 0.002) * Math.exp(-t * 12);
    out[at + i] = out[at + i]! + amp * env * Math.sin(phase);
  }
}

/**
 * Caja: ruido pasa-banda 200 Hz–lpHz (dos HP + dos LP) + tono de 200 Hz. Con
 * 5 kHz es la caja seca del encargo; con 10 kHz, una caja con bordonera.
 */
function addSnare(out: Float32Array, at: number, r: () => number, lpHz: number, amp = 0.6): void {
  const len = Math.floor(0.2 * SR);
  const hp1 = new Biquad().highpass(200, 0.707, SR);
  const hp2 = new Biquad().highpass(200, 0.707, SR);
  const lp1 = new Biquad().lowpass(lpHz, 0.707, SR);
  const lp2 = new Biquad().lowpass(lpHz, 0.707, SR);
  for (let i = 0; i < len && at + i < out.length; i++) {
    const t = i / SR;
    const nz = lp2.tick(lp1.tick(hp2.tick(hp1.tick(r() * 2 - 1))));
    const env = Math.min(1, t / 0.001) * Math.exp(-t * 28);
    const tone = 0.5 * Math.exp(-t * 35) * Math.sin(2 * Math.PI * 200 * t);
    out[at + i] = out[at + i]! + amp * env * (nz * 1.6 + tone);
  }
}

/** Hat: ruido pasa-altos de cuarto orden en 7 kHz, cortito. */
function addHat(out: Float32Array, at: number, r: () => number, amp = 0.35): void {
  const len = Math.floor(0.06 * SR);
  const hp1 = new Biquad().highpass(7000, 0.707, SR);
  const hp2 = new Biquad().highpass(7000, 0.707, SR);
  for (let i = 0; i < len && at + i < out.length; i++) {
    const t = i / SR;
    const env = Math.min(1, t / 0.0005) * Math.exp(-t * 60);
    out[at + i] = out[at + i]! + amp * env * hp2.tick(hp1.tick(r() * 2 - 1));
  }
}

interface Pattern {
  kick: Float32Array[];
  snare: Float32Array[];
  hats: Float32Array[];
  mix: Float32Array[];
}

/**
 * Dos compases a 140 BPM: bombo en 1, "y" del 2 y 3; caja en 2 y 4; hats en
 * corcheas (coinciden con la caja, como en un beat real). Estéreo: bombo y caja
 * al centro, hats con ruido independiente por canal.
 */
function pattern(nch: 1 | 2, snareLpHz = 5000): Pattern {
  const eighth = Math.round((60 / 140 / 2) * SR);
  const len = eighth * 16 + Math.floor(0.4 * SR);
  const mk = (): Float32Array[] => Array.from({ length: nch }, () => new Float32Array(len));
  const kick = mk();
  const snare = mk();
  const hats = mk();
  for (let bar = 0; bar < 2; bar++) {
    const b = bar * 8 * eighth;
    for (const k of [0, 3, 4]) for (const ch of kick) addKick(ch, b + k * eighth);
    for (const s of [2, 6]) {
      const r = rng(1000 + bar * 10 + s);
      addSnare(snare[0]!, b + s * eighth, r, snareLpHz);
      if (nch === 2) snare[1]!.set(snare[0]!.subarray(b + s * eighth), b + s * eighth);
    }
    for (let e = 0; e < 8; e++) {
      for (let c = 0; c < nch; c++) addHat(hats[c]!, b + e * eighth, rng(5000 + bar * 100 + e * 2 + c));
    }
  }
  const mix = mk();
  for (let c = 0; c < nch; c++) {
    for (let i = 0; i < len; i++) mix[c]![i] = kick[c]![i]! + snare[c]![i]! + hats[c]![i]!;
  }
  return { kick, snare, hats, mix };
}

// ── Medidas ────────────────────────────────────────────────────────────────

function maxReconError(input: Float32Array[], split: ReturnType<typeof splitDrums>): number {
  let worst = 0;
  for (let c = 0; c < input.length; c++) {
    const x = input[c]!;
    for (let i = 0; i < x.length; i++) {
      const e = Math.abs(split.kick[c]![i]! + split.snare[c]![i]! + split.hats[c]![i]! - x[i]!);
      if (!(e <= worst)) worst = e; // NaN también "gana": la aserción lo caza
    }
  }
  return worst;
}

function dot(a: Float32Array[], b: Float32Array[]): number {
  let s = 0;
  for (let c = 0; c < a.length; c++) {
    const x = a[c]!;
    const y = b[c]!;
    for (let i = 0; i < x.length; i++) s += x[i]! * y[i]!;
  }
  return s;
}

/** SDR simple (dB): energía de la fuente / energía del error de la salida. */
function sdr(out: Float32Array[], src: Float32Array[]): number {
  let num = 0;
  let den = 0;
  for (let c = 0; c < src.length; c++) {
    for (let i = 0; i < src[c]!.length; i++) {
      const s = src[c]![i]!;
      const e = out[c]![i]! - s;
      num += s * s;
      den += e * e;
    }
  }
  return 10 * Math.log10(num / den);
}

/** Correlación normalizada (coseno) entre una salida y una fuente. */
function corr(out: Float32Array[], src: Float32Array[]): number {
  return dot(out, src) / Math.sqrt(dot(out, out) * dot(src, src));
}

// ── Tests ──────────────────────────────────────────────────────────────────

describe('splitDrums — reconstrucción perfecta', () => {
  it('ruido estéreo con longitud que no es múltiplo del salto', () => {
    const len = 44100 + 333;
    const input = [noise(len, 1), noise(len, 2)];
    const out = splitDrums(input, { sampleRate: SR });
    expect(out.kick).toHaveLength(2);
    expect(out.kick[0]).toHaveLength(len);
    expect(maxReconError(input, out)).toBeLessThan(1e-4);
  });

  it('mezcla sintética, mono y estéreo', () => {
    for (const nch of [1, 2] as const) {
      const { mix } = pattern(nch);
      const out = splitDrums(mix, { sampleRate: SR });
      expect(out.hats).toHaveLength(nch);
      expect(maxReconError(mix, out)).toBeLessThan(1e-4);
    }
  });

  it('señales más cortas que la ventana (y vacía)', () => {
    for (const len of [1, 7, 511, 1500, 2047]) {
      const input = [noise(len, 10 + len)];
      const out = splitDrums(input, { sampleRate: SR });
      expect(maxReconError(input, out)).toBeLessThan(1e-4);
    }
    const empty = splitDrums([new Float32Array(0), new Float32Array(0)], { sampleRate: SR });
    expect(empty.kick[1]).toHaveLength(0);
  });

  it('también a 96 kHz (ventana de 4096)', () => {
    const input = [noise(20000, 77), noise(20000, 78)];
    expect(maxReconError(input, splitDrums(input, { sampleRate: 96000 }))).toBeLessThan(1e-4);
  });
});

describe('splitDrums — separación medida', () => {
  /*
   * Medido con el patrón de arriba (estéreo, 2 compases a 140 BPM, 44.1 kHz).
   * Correlación = coseno entre la salida y cada fuente aislada; SDR = energía de
   * la fuente / energía de (salida − fuente).
   *
   *            SDR      vs kick   vs caja   vs hats
   *   kick    24.4 dB   0.998     0.018     0.0004
   *   snare   10.2 dB   0.035     0.951     0.083
   *   hats    13.9 dB   0.000     0.014     0.982
   *
   * Los umbrales dejan margen (≈ 3–6 dB de SDR, el doble o más de sangrado)
   * para que un ajuste legítimo de los cruces no rompa el test, pero un reparto
   * que deje de separar —p. ej. el bombo cayendo en snare como pasaba antes de
   * la subida del cruce, 0.13 de correlación y 7.8 dB— sí lo rompe.
   */
  it('kick capta el bombo, snare la caja y hats los platos', () => {
    const p = pattern(2);
    const out = splitDrums(p.mix, { sampleRate: SR });

    expect(sdr(out.kick, p.kick)).toBeGreaterThan(18);
    expect(corr(out.kick, p.kick)).toBeGreaterThan(0.99);
    expect(corr(out.kick, p.snare)).toBeLessThan(0.06);
    expect(corr(out.kick, p.hats)).toBeLessThan(0.01);

    expect(sdr(out.snare, p.snare)).toBeGreaterThan(7);
    expect(corr(out.snare, p.snare)).toBeGreaterThan(0.9);
    expect(corr(out.snare, p.kick)).toBeLessThan(0.1);
    expect(corr(out.snare, p.hats)).toBeLessThan(0.15);

    expect(sdr(out.hats, p.hats)).toBeGreaterThan(10);
    expect(corr(out.hats, p.hats)).toBeGreaterThan(0.95);
    expect(corr(out.hats, p.snare)).toBeLessThan(0.05);
    expect(corr(out.hats, p.kick)).toBeLessThan(0.01);
  });

  /*
   * Caja con bordonera (ruido hasta 10 kHz): su sizzle pisa la banda de los
   * hats, y es lo que justifica reasignar el agudo del golpe a snare. Medido:
   * snare 8.9 dB, hats 6.6 dB. Sin la reasignación (comprobado quitándola):
   * snare 7.3 dB, hats 4.2 dB —el sizzle se iba a hats—.
   */
  it('el sizzle de una caja con bordonera va a snare', () => {
    const p = pattern(2, 10000);
    const out = splitDrums(p.mix, { sampleRate: SR });
    expect(sdr(out.snare, p.snare)).toBeGreaterThan(7.8);
    expect(sdr(out.hats, p.hats)).toBeGreaterThan(5.4);
    expect(corr(out.snare, p.snare)).toBeGreaterThan(0.9);
  });

  /*
   * Un bombo solo, sin nada más: el primer frame que lo roza no puede
   * disparar la caja. Medido: 98.5 % de la energía en kick, 0.26 % en snare
   * (antes del suelo de energía global y del peso grave/medio: 82 % y 4.4 %).
   */
  it('un bombo aislado se queda en kick', () => {
    const x = new Float32Array(SR);
    addKick(x, 10000);
    const out = splitDrums([x], { sampleRate: SR });
    const e = (a: Float32Array): number => dot([a], [a]);
    expect(e(out.kick[0]!) / e(x)).toBeGreaterThan(0.95);
    expect(e(out.snare[0]!) / e(x)).toBeLessThan(0.01);
    expect(e(out.hats[0]!) / e(x)).toBeLessThan(1e-4);
  });
});

describe('splitDrums — bordes', () => {
  it('silencio da silencio, sin NaN', () => {
    const z = [new Float32Array(30000), new Float32Array(30000)];
    const out = splitDrums(z, { sampleRate: SR });
    let nonZero = 0;
    for (const stem of [out.kick, out.snare, out.hats]) {
      for (const ch of stem) for (let i = 0; i < ch.length; i++) if (ch[i] !== 0) nonZero++;
    }
    expect(nonZero).toBe(0);
  });

  it('la mezcla no produce NaN ni infinitos', () => {
    const { mix } = pattern(2);
    const out = splitDrums(mix, { sampleRate: SR });
    let bad = 0;
    for (const stem of [out.kick, out.snare, out.hats]) {
      for (const ch of stem) for (let i = 0; i < ch.length; i++) if (!Number.isFinite(ch[i]!)) bad++;
    }
    expect(bad).toBe(0);
  });

  it('onProgress: creciente, como mucho ~1 % por llamada, termina en 1', () => {
    const calls: number[] = [];
    splitDrums([noise(SR * 3, 99)], { sampleRate: SR, onProgress: (f) => calls.push(f) });
    expect(calls.length).toBeGreaterThan(10);
    expect(calls.length).toBeLessThanOrEqual(102);
    for (let i = 1; i < calls.length; i++) expect(calls[i]!).toBeGreaterThanOrEqual(calls[i - 1]!);
    expect(calls[calls.length - 1]).toBe(1);
  });

  it('rechaza más de dos canales o canales de distinta longitud', () => {
    const a = new Float32Array(10);
    expect(() => splitDrums([a, a, a], { sampleRate: SR })).toThrow();
    expect(() => splitDrums([a, new Float32Array(11)], { sampleRate: SR })).toThrow();
    expect(() => splitDrums([], { sampleRate: SR })).toThrow();
  });
});
