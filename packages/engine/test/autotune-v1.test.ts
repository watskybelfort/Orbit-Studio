/**
 * Orbit Autotune (dsp/autotune.ts): afinación en tiempo real como insert.
 *
 * Se mide el tono de SALIDA con una autocorrelación independiente del
 * detector del propio efecto, sobre voces sintéticas (armónicos con caída,
 * como una vocal) a frecuencias conocidas.
 */

import { describe, expect, it } from 'vitest';
import { AUTOTUNE_SCALES, EFFECT_PARAMS, defaultEffectParams } from '@orbit/core';
import { AutotuneUnit } from '../src/dsp/autotune';
import { createEffect } from '../src/dsp/effects';

const SR = 48000;
const BLOCK = 128;

/** «Voz» sintética: 8 armónicos con caída 1/k, frecuencia fija o en curva. */
function voice(seconds: number, hz: (t: number) => number, amp = 0.3): Float32Array {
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

function run(unit: AutotuneUnit, input: Float32Array): Float32Array {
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
  }
  return l;
}

/** Frecuencia fundamental por autocorrelación normalizada (60–1000 Hz). */
function measureHz(x: Float32Array, from: number, len: number): number {
  const minLag = Math.floor(SR / 1000);
  const maxLag = Math.ceil(SR / 60);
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

const cents = (a: number, b: number): number => 1200 * Math.log2(a / b);

function unit(params: Record<string, number>): AutotuneUnit {
  const u = new AutotuneUnit(SR);
  u.setParams({ ...defaultEffectParams('autotune'), ...params });
  return u;
}

const LA = 9;
const MENOR = AUTOTUNE_SCALES.indexOf('Menor natural');
const MAYOR = AUTOTUNE_SCALES.indexOf('Mayor');
const CROMATICA = AUTOTUNE_SCALES.indexOf('Cromática');

describe('Orbit Autotune — parámetros y fábrica', () => {
  // v3.20: el Autotune v2 añade doce perillas (docs/AUTOTUNE.md §2.3; la tabla
  // completa la fija autotune-v2.test.ts). Lo que este test sigue exigiendo es
  // lo que hace que un .orbit de la v3.19 abra afinando igual: las cuatro de
  // entonces van primero, con el mismo id, rango y defecto.
  it('existe como efecto de insert con sus cuatro perillas de la v3.19 intactas', () => {
    expect(
      EFFECT_PARAMS.autotune.slice(0, 4).map((p) => [p.key, p.min, p.max, p.default]),
    ).toEqual([
      ['root', 0, 11, 9],
      ['scale', 0, AUTOTUNE_SCALES.length - 1, 2],
      ['speed', 0, 400, 0],
      ['amount', 0, 1, 1],
    ]);
    expect(createEffect('autotune', SR)).toBeInstanceOf(AutotuneUnit);
    // Las opciones de «Escala» son los mismos nombres que la tonalidad del proyecto.
    expect(EFFECT_PARAMS.autotune[1]!.options).toEqual([...AUTOTUNE_SCALES]);
  });
});

describe('Orbit Autotune — corrección', () => {
  it('lleva una voz 39 cents alta (225 Hz) al La (220 Hz) en La menor, duro', () => {
    const out = run(unit({ root: LA, scale: MENOR, speed: 0 }), voice(1, () => 225));
    const hz = measureHz(out, Math.round(0.5 * SR), 4096);
    expect(Math.abs(cents(hz, 220))).toBeLessThan(5);
  });

  it('una nota ya afinada sale igual de afinada (y no se apaga)', () => {
    const input = voice(1, () => 220);
    const out = run(unit({ root: LA, scale: MENOR, speed: 0 }), input);
    const hz = measureHz(out, Math.round(0.5 * SR), 4096);
    expect(Math.abs(cents(hz, 220))).toBeLessThan(3);
    let ei = 0;
    let eo = 0;
    for (let i = SR / 2; i < SR; i++) {
      ei += input[i]! ** 2;
      eo += out[i]! ** 2;
    }
    // Dos cabezas separadas por periodos enteros suman en fase: sin peine.
    expect(10 * Math.log10(eo / ei)).toBeGreaterThan(-1.5);
    expect(10 * Math.log10(eo / ei)).toBeLessThan(1.5);
  });

  it('respeta la escala: 240 Hz en Do mayor va al Si (246,9 Hz), no al La#', () => {
    const out = run(unit({ root: 0, scale: MAYOR, speed: 0 }), voice(1, () => 240));
    const hz = measureHz(out, Math.round(0.5 * SR), 4096);
    expect(Math.abs(cents(hz, 246.94))).toBeLessThan(6);
  });

  it('cromática: corrige al semitono más cercano', () => {
    const out = run(unit({ root: 0, scale: CROMATICA, speed: 0 }), voice(1, () => 228));
    // 228 Hz está entre La (220) y La# (233,1): más cerca de La#.
    const hz = measureHz(out, Math.round(0.5 * SR), 4096);
    expect(Math.abs(cents(hz, 233.08))).toBeLessThan(6);
  });

  it('nivel estable en una voz que se desliza con vibrato: las cabezas no se cancelan', () => {
    // Antes de sincronizar los saltos al periodo, con una corrección pequeña
    // las dos cabezas se desalineaban y el nivel caía hasta -3 dB a ratos.
    const input = voice(2, (t) => 200 * Math.pow(2, (t * 7) / 12) * (1 + 0.01 * Math.sin(2 * Math.PI * 5.5 * t)));
    const out = run(unit({ root: LA, scale: MENOR, speed: 0 }), input);
    const win = 2400;
    for (let at = SR / 4; at + win <= out.length; at += win) {
      let ei = 0;
      let eo = 0;
      for (let i = 0; i < win; i++) {
        ei += input[at + i]! ** 2;
        eo += out[at + i]! ** 2;
      }
      expect(Math.abs(10 * Math.log10(eo / ei))).toBeLessThan(1);
    }
  });

  it('Cantidad 0 deja el tono como entra', () => {
    const out = run(unit({ root: LA, scale: MENOR, speed: 0, amount: 0 }), voice(1, () => 225));
    const hz = measureHz(out, Math.round(0.5 * SR), 4096);
    expect(Math.abs(cents(hz, 225))).toBeLessThan(4);
  });

  it('la velocidad lenta deja el principio de la nota sin corregir del todo', () => {
    const lenta = run(unit({ root: LA, scale: MENOR, speed: 300 }), voice(1, () => 225));
    const dura = run(unit({ root: LA, scale: MENOR, speed: 0 }), voice(1, () => 225));
    const at = Math.round(0.08 * SR);
    const hzLenta = measureHz(lenta, at, 2048);
    const hzDura = measureHz(dura, at, 2048);
    expect(Math.abs(cents(hzDura, 220))).toBeLessThan(Math.abs(cents(hzLenta, 220)));
  });

  it('el ruido (una «s») pasa sin corregir, finito y con su nivel', () => {
    let seed = 7;
    const n = SR;
    const noise = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      noise[i] = 0.2 * ((seed / 4294967296) * 2 - 1);
    }
    const out = run(unit({ root: LA, scale: MENOR, speed: 0 }), noise);
    let ei = 0;
    let eo = 0;
    for (let i = SR / 2; i < SR; i++) {
      expect(Number.isFinite(out[i]!)).toBe(true);
      ei += noise[i]! ** 2;
      eo += out[i]! ** 2;
    }
    expect(Math.abs(10 * Math.log10(eo / ei))).toBeLessThan(1.5);
  });

  // v3.20: este test pedía < 20 ms porque el desplazador de dos cabezas de la
  // v3.19 tenía latencia VARIABLE (16 muestras + menos de un periodo). En la
  // v2 la latencia es FIJA a propósito (es lo que deja alinear la toma impresa
  // restando `latency`) y depende del modo: Directo, el de fábrica y el que
  // sigue a la v3.19, son 5 ms en voz Media; Formantes (TD-PSOLA, conserva
  // formantes) necesita un periodo del tono más grave del rango, 17,3 ms (Media baja a 60 Hz). Lo
  // que se exige es que la salida arranque justo en `latency` y que las dos
  // sigan por debajo de los 20 ms de antes.
  it('latencia fija: la salida arranca en `latency` (Directo 5 ms, Formantes 17,3 ms en voz Media)', () => {
    const input = new Float32Array(SR / 4);
    const tone = voice(0.25, () => 220);
    input.set(tone);
    for (const mode of [1, 0]) {
      const u = unit({ root: LA, scale: MENOR, speed: 0, mode });
      const out = run(u, input);
      let first = -1;
      for (let i = 0; i < out.length; i++) {
        if (Math.abs(out[i]!) > 0.01) {
          first = i;
          break;
        }
      }
      expect(first).toBeGreaterThanOrEqual(u.latency);
      expect(first - u.latency).toBeLessThan(SR / 1000);
      expect(u.latency / SR).toBeLessThan(0.02);
    }
    expect(unit({}).latency / SR).toBeLessThanOrEqual(0.005);
  });
});

describe('Orbit Autotune — hilo de audio', () => {
  it('process() no crea ningún Float32Array ni array', () => {
    const u = unit({ root: LA, scale: MENOR, speed: 0 });
    const input = voice(0.5, (t) => 200 + 40 * t);
    const l = new Float32Array(BLOCK);
    const r = new Float32Array(BLOCK);
    const RealF32 = globalThis.Float32Array;
    const RealArray = globalThis.Array;
    let created = 0;
    class CountingF32 extends RealF32 {
      constructor(...args: ConstructorParameters<typeof RealF32>) {
        super(...args);
        created++;
      }
    }
    globalThis.Float32Array = CountingF32 as unknown as Float32ArrayConstructor;
    try {
      for (let at = 0; at + BLOCK <= input.length; at += BLOCK) {
        for (let i = 0; i < BLOCK; i++) {
          l[i] = input[at + i]!;
          r[i] = input[at + i]!;
        }
        u.process(l, r, BLOCK);
      }
    } finally {
      globalThis.Float32Array = RealF32;
      globalThis.Array = RealArray;
    }
    expect(created).toBe(0);
    // Y el contador cuenta.
    globalThis.Float32Array = CountingF32 as unknown as Float32ArrayConstructor;
    try {
      new Float32Array(1);
    } finally {
      globalThis.Float32Array = RealF32;
    }
    expect(created).toBe(1);
  });
});
