/**
 * Calidad de Prisma con medidas, no con hashes.
 *
 * `prisma-bitexact` fija los bits, pero se regraba a propósito en cada cambio
 * de sonido aceptado: una regresión de afinación o de alias pasaría con un hash
 * regrabado. Las mejoras de la v3.22 venían con números (en sus commits) que
 * ningún test fijaba; estas son esas medidas, con tolerancia:
 *
 * 1. La cuerda pulsada afinada (< 1 cent de C2 a E7, `PluckOsc`).
 * 2. El drive sobremuestreado ×2 sin alias (sierra C4 con drive 0,6:
 *    −29,9 dB antes, −43,9 después; cfc67f4).
 * 3. Los mips de tabla cada 4 semitonos, fundidos: sin saltos de agudos
 *    entre semitonos (104 dB antes, 1,6 después; a59eeb3).
 * 4. Una capa de ruido con unísono, decorrelada entre L y R (correlación
 *    0,34-0,56 antes, 0,002 después; 55c63fe).
 *
 * Las definiciones son sintéticas, como en `prisma-bitexact`: el catálogo
 * cambia y no debe romper un test del motor. Las medidas de cada apartado
 * dicen su método; las tolerancias dejan margen sobre lo medido hoy, pero
 * caen muy por debajo de lo que había antes de cada arreglo.
 */

import { describe, expect, it } from 'vitest';
import { PrismaVoice, type PrismaDef, type PrismaLayerDef } from '../src/dsp/prisma-voice';

const SR = 48000;
const BLOCK = 128;

function layer(engine: string, extra: Partial<PrismaLayerDef> = {}): PrismaLayerDef {
  return {
    engine,
    wave: 0.5,
    level: 1,
    pan: 0,
    semi: 0,
    fine: 0,
    attackMul: 1,
    decayMul: 1,
    releaseMul: 1,
    sustainAdd: 0,
    cutoffOct: 0,
    keyLo: 0,
    keyHi: 127,
    velTrack: 0,
    phase: 0,
    params: {},
    ...extra,
  };
}

/** Canal neutro: filtro abierto, sin envolvente de filtro, sostenido pleno. */
const OPEN: Record<string, number> = {
  attack: 0.001,
  decay: 0.3,
  sustain: 1,
  release: 0.3,
  cutoff: 20000,
  resonance: 0,
  filterEnv: 0,
  keytrack: 0,
  drive: 0,
};

function render(
  layers: PrismaLayerDef[],
  params: Record<string, number>,
  key: number,
  seconds: number,
): { l: Float64Array; r: Float64Array } {
  const def: PrismaDef = { layers, macros: [] };
  const voice = new PrismaVoice(0, key, 0, 1, { ...OPEN, ...params }, { sr: SR, samples: new Map() }, def);
  const n = Math.round(seconds * SR);
  const outL = new Float32Array(BLOCK);
  const outR = new Float32Array(BLOCK);
  const gains = Float64Array.of(1, 1);
  const l = new Float64Array(n);
  const r = new Float64Array(n);
  try {
    for (let off = 0; off < n; off += BLOCK) {
      const m = Math.min(BLOCK, n - off);
      outL.fill(0);
      outR.fill(0);
      voice.renderInto(outL, outR, 0, m, gains);
      for (let j = 0; j < m; j++) {
        l[off + j] = outL[j]!;
        r[off + j] = outR[j]!;
      }
    }
  } finally {
    voice.dispose();
  }
  return { l, r };
}

const midiHz = (k: number) => 440 * Math.pow(2, (k - 69) / 12);

// ── Espectro ────────────────────────────────────────────────────────────────

/** Potencia por bin (0..N/2) de `x[from..from+N)` con ventana Blackman-Harris. */
function powerSpectrum(x: Float64Array, from: number, n: number): Float64Array {
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const u = (2 * Math.PI * i) / (n - 1);
    const w = 0.35875 - 0.48829 * Math.cos(u) + 0.14128 * Math.cos(2 * u) - 0.01168 * Math.cos(3 * u);
    re[i] = x[from + i]! * w;
  }
  // FFT radix-2 in-place.
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const t = re[i]!;
      re[i] = re[j]!;
      re[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const c = Math.cos(ang * k);
        const s = Math.sin(ang * k);
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b]! * c - im[b]! * s;
        const ti = re[b]! * s + im[b]! * c;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a] = re[a]! + tr;
        im[a] = im[a]! + ti;
      }
    }
  }
  const p = new Float64Array(n / 2 + 1);
  for (let k = 0; k <= n / 2; k++) p[k] = re[k]! * re[k]! + im[k]! * im[k]!;
  return p;
}

const db = (x: number) => 10 * Math.log10(Math.max(x, 1e-30));

/**
 * Alias de una nota de fundamental `f0`: la energía que NO cae cerca de un
 * armónico (±6 bins, lo que abre la ventana), respecto a la total, en dB.
 */
function aliasDb(x: Float64Array, f0: number): number {
  const n = 16384;
  const p = powerSpectrum(x, Math.round(0.2 * SR), n);
  const binHz = SR / n;
  let total = 0;
  let off = 0;
  for (let k = 1; k <= n / 2; k++) {
    total += p[k]!;
    const f = k * binHz;
    const h = Math.round(f / f0);
    if (h < 1 || Math.abs(f - h * f0) > 6 * binHz) off += p[k]!;
  }
  return db(off / total);
}

// ── Afinación ───────────────────────────────────────────────────────────────

/**
 * Frecuencia fundamental por autocorrelación: se busca el máximo cerca de M
 * periodos esperados (M para que el retardo ronde las 1000 muestras: el error
 * de sub-muestra de la parábola se divide por M) y se afina con una parábola.
 */
function pitchHz(x: Float64Array, expectHz: number, from: number, len: number): number {
  const period = SR / expectHz;
  const m = Math.max(1, Math.round(1000 / period));
  const center = Math.round(m * period);
  const reach = Math.max(3, Math.round(center * 0.01));
  const acf = (lag: number): number => {
    let s = 0;
    let e0 = 0;
    let e1 = 0;
    for (let i = from; i < from + len; i++) {
      const a = x[i]!;
      const b = x[i + lag]!;
      s += a * b;
      e0 += a * a;
      e1 += b * b;
    }
    return s / Math.sqrt(e0 * e1);
  };
  let best = center;
  let bestV = -Infinity;
  for (let lag = center - reach; lag <= center + reach; lag++) {
    const v = acf(lag);
    if (v > bestV) {
      bestV = v;
      best = lag;
    }
  }
  const ym = acf(best - 1);
  const yp = acf(best + 1);
  const den = ym - 2 * bestV + yp;
  const frac = den < 0 ? (0.5 * (ym - yp)) / den : 0;
  return (SR * m) / (best + frac);
}

const cents = (f: number, ref: number) => 1200 * Math.log2(f / ref);

/** Con `PRISMA_QUALITY_PRINT=1` deja las medidas en la consola (para revisar tolerancias). */
const report = (msg: string): void => {
  if (process.env['PRISMA_QUALITY_PRINT']) console.log(`[prisma-quality] ${msg}`);
};

describe('calidad de Prisma (medidas con tolerancia)', () => {
  it('la cuerda pulsada está afinada: < 1 cent de C2 a C7', () => {
    const errs: string[] = [];
    for (const key of [36, 48, 54, 66, 78, 88, 96]) {
      const { l } = render([layer('pluck', { wave: 0.5 })], {}, key, 0.6);
      const f = pitchHz(l, midiHz(key), Math.round(0.05 * SR), Math.round(0.25 * SR));
      const c = cents(f, midiHz(key));
      errs.push(`${key}: ${c.toFixed(2)} c`);
      expect(Math.abs(c), errs.join(' · ')).toBeLessThan(1);
    }
    report(`cuerda: ${errs.join(' · ')}`);
  });

  it('el drive no mete alias: sierra C4 con drive 0,6 por debajo de −38 dB', () => {
    const saw = [layer('wt', { wave: 0.5 })];
    const clean = aliasDb(render(saw, {}, 60, 0.6).l, midiHz(60));
    const driven = aliasDb(render(saw, { drive: 0.6 }, 60, 0.6).l, midiHz(60));
    // Sin drive, la tabla de mips: ya muy abajo. Con drive 0,6 se midieron
    // −29,9 dB antes del ×2 y −43,9 después (con otro método; este da del
    // mismo orden).
    report(`alias sierra C4: sin drive ${clean.toFixed(1)} dB, drive 0,6 ${driven.toFixed(1)} dB`);
    expect(clean, `sin drive ${clean.toFixed(1)} dB`).toBeLessThan(-60);
    expect(driven, `con drive ${driven.toFixed(1)} dB`).toBeLessThan(-38);
  });

  it('sin saltos de agudos entre semitonos (C2 a C7): < 2 dB por encima de 9 kHz', () => {
    const n = 16384;
    let prev = Number.NaN;
    let worst = 0;
    const where: string[] = [];
    for (let key = 36; key <= 96; key++) {
      const { l } = render([layer('wt', { wave: 0.5 })], {}, key, 0.6);
      const p = powerSpectrum(l, Math.round(0.2 * SR), n);
      let hi = 0;
      let total = 0;
      for (let k = 1; k <= n / 2; k++) {
        total += p[k]!;
        if ((k * SR) / n > 9000) hi += p[k]!;
      }
      const v = db(hi / total);
      if (!Number.isNaN(prev)) {
        const d = Math.abs(v - prev);
        if (d > worst) worst = d;
      }
      where.push(`${key}: ${v.toFixed(1)}`);
      prev = v;
    }
    report(`agudos > 9 kHz: peor salto ${worst.toFixed(2)} dB (${where.join(' · ')})`);
    expect(worst, where.join(' · ')).toBeLessThan(2);
  });

  it('una capa de ruido con unísono sale decorrelada entre L y R (|ρ| < 0,05)', () => {
    for (const unison of [2, 3, 8]) {
      const { l, r } = render([layer('noise', { wave: 0.7 })], { unison, uniWidth: 1 }, 60, 0.6);
      let sab = 0;
      let saa = 0;
      let sbb = 0;
      for (let i = Math.round(0.05 * SR); i < l.length; i++) {
        sab += l[i]! * r[i]!;
        saa += l[i]! * l[i]!;
        sbb += r[i]! * r[i]!;
      }
      expect(saa).toBeGreaterThan(0);
      const rho = sab / Math.sqrt(saa * sbb);
      report(`ruido unísono ${unison}: ρ = ${rho.toFixed(4)}`);
      expect(Math.abs(rho), `unísono ${unison}: ρ = ${rho.toFixed(3)}`).toBeLessThan(0.05);
    }
  });
});
