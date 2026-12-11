/**
 * Orbit Autotune v2 (dsp/autotune.ts + dsp/autotune-detector.ts): las pruebas
 * del contrato de docs/AUTOTUNE.md §4 para el DSP.
 *
 * El tono de SALIDA se mide con una autocorrelación independiente del detector
 * del efecto, y las formantes con la envolvente espectral (amplitudes de los
 * armónicos unidas con rectas e integradas en frecuencia; ver
 * `envelopeCentroid`). Las voces son sintéticas pero de fuente-filtro: un tren
 * glotal moldeado por las tres formantes de una /a/, así que al cambiar el
 * tono de la ENTRADA las formantes se quedan donde están, como en una voz.
 */

import { describe, expect, it } from 'vitest';
import { AUTOTUNE_SCALES, EFFECT_PARAMS } from '@orbit/core';
import { createEffect, type EffectUnit } from '../src/dsp/effects';
import { AutotuneUnit } from '../src/dsp/autotune';
import {
  BLOCK,
  SR,
  cents,
  energyDb,
  envelope,
  envelopeCentroid,
  hzOf,
  measureHz,
  run,
  unit,
  voice,
  vowel,
} from './autotune-helpers';

const LA = 9;
const MENOR = AUTOTUNE_SCALES.indexOf('Menor natural');
const CROMATICA = AUTOTUNE_SCALES.indexOf('Cromática');

/** Los dos modos: 0 = Formantes (TD-PSOLA), 1 = Directo (dos cabezas). */
const MODES: [string, number][] = [
  ['Formantes', 0],
  ['Directo', 1],
];

const midiOf = (hz: number): number => 69 + 12 * Math.log2(hz / 440);
const sd = (a: number[]): number => {
  const m = a.reduce((p, c) => p + c, 0) / a.length;
  return Math.sqrt(a.reduce((p, c) => p + (c - m) ** 2, 0) / a.length);
};

/** Pista de tono de la salida: una medida cada `step` muestras. */
function track(x: Float32Array, from: number, to: number, step: number, len: number, lo = 60, hi = 1000): number[] {
  const out: number[] = [];
  for (let at = from; at + len + 1000 < to; at += step) out.push(measureHz(x, at, len, lo, hi));
  return out;
}

/**
 * Pico de la segunda diferencia dividido por su RMS: un clic (una
 * discontinuidad) dispara el pico sin mover el RMS. Se compara con el de la
 * propia entrada, que ya tiene sus saltos de nota.
 */
function clickScore(x: Float32Array, from: number, to: number): number {
  let max = 0;
  let sum = 0;
  for (let i = from + 2; i < to; i++) {
    const d = x[i]! - 2 * x[i - 1]! + x[i - 2]!;
    max = Math.max(max, Math.abs(d));
    sum += d * d;
  }
  return max / Math.sqrt(sum / (to - from - 2));
}

function whiteNoise(n: number, amp: number, seed0 = 7): Float32Array {
  let seed = seed0;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    out[i] = amp * ((seed / 4294967296) * 2 - 1);
  }
  return out;
}

/** Voz «de verdad»: jitter de periodo, shimmer y aire (ruido) encima. */
function breathyVoice(seconds: number, hz: number, breath: number): Float32Array {
  const n = Math.round(seconds * SR);
  const out = new Float32Array(n);
  let seed = 11;
  const rnd = (): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed / 4294967296) * 2 - 1;
  };
  let phase = 0;
  let jit = 0;
  let amp = 1;
  let lp = 0;
  for (let i = 0; i < n; i++) {
    const f0 = hz * (1 + jit);
    const prev = phase;
    phase += (2 * Math.PI * f0) / SR;
    if (Math.floor(phase / (2 * Math.PI)) !== Math.floor(prev / (2 * Math.PI))) {
      jit = 0.006 * rnd();
      amp = 1 + 0.05 * rnd();
    }
    let v = 0;
    for (let k = 1; k * f0 < 5000; k++) v += (envelope(k * f0) * Math.sin(k * phase)) / k;
    lp += 0.3 * (rnd() - lp);
    out[i] = 0.075 * amp * v + breath * lp;
  }
  return out;
}

/** Recoge todos los puntos de `readPitch` mientras procesa. */
function runWithPitch(u: AutotuneUnit, input: Float32Array): { out: Float32Array; points: number[][] } {
  const buf = new Float32Array(64 * 4);
  const points: number[][] = [];
  const out = run(u, input, () => {
    const k = u.readPitch(buf);
    for (let j = 0; j < k; j++) points.push([buf[4 * j]!, buf[4 * j + 1]!, buf[4 * j + 2]!, buf[4 * j + 3]!]);
  });
  return { out, points };
}

describe('Orbit Autotune v2 — parámetros (§2.3) y extensión de EffectUnit (§2.4)', () => {
  it('la tabla de parámetros es la del contrato, con los cuatro de la v3.19 intactos', () => {
    const specs = EFFECT_PARAMS.autotune;
    const table = specs.map((p) => [p.key, p.min, p.max, p.default]);
    expect(table).toEqual([
      ['root', 0, 11, 9],
      ['scale', 0, AUTOTUNE_SCALES.length - 1, 2],
      ['speed', 0, 400, 0],
      ['amount', 0, 1, 1],
      ['humanize', 0, 1, 0],
      ['flex', 0, 1, 0],
      ['vibrato', 0, 1, 1],
      ['vibDepth', 0, 100, 0],
      ['vibRate', 3, 8, 5.5],
      ['transpose', -24, 24, 0],
      ['formant', -12, 12, 0],
      ['preserve', 0, 1, 1],
      ['noteMask', 0, 4095, 0],
      ['range', 0, 3, 1],
      ['tracking', 0, 1, 0.5],
      ['midi', 0, 1, 0],
      ['mode', 0, 1, 1],
    ]);
    // Cada selector tiene una opción por valor.
    for (const p of specs) if (p.options) expect(p.options.length).toBe(p.max - p.min + 1);
  });

  it('la fábrica da un autotune con latency, setTargetNotes y readPitch', () => {
    const fx: EffectUnit = createEffect('autotune', SR);
    expect(fx).toBeInstanceOf(AutotuneUnit);
    expect(typeof fx.latency).toBe('number');
    expect(typeof fx.setTargetNotes).toBe('function');
    expect(typeof fx.readPitch).toBe('function');
  });

  it('latencia por rango a 48 kHz: Formantes = 1 periodo del tono más grave + 32; Directo = 4-6 ms', () => {
    expect([0, 1, 2, 3].map((range) => unit({ mode: 0, range }).latency)).toEqual([469, 832, 905, 992]);
    expect([0, 1, 2, 3].map((range) => unit({ mode: 1, range }).latency)).toEqual([192, 240, 288, 288]);
    // Directo es el defecto (un .orbit de la v3.19 no trae `mode`).
    expect(unit({}).latency).toBe(240);
    // A 44,1 kHz escala con la frecuencia de muestreo.
    const u = new AutotuneUnit(44100);
    u.setParams({ range: 1, mode: 0 });
    expect(u.latency).toBe(Math.ceil(44100 / 60) + 32);
    u.setParams({ range: 1, mode: 1 });
    expect(u.latency).toBe(Math.round(0.005 * 44100));
  });
});

describe.each(MODES)('Orbit Autotune v2 [%s] — afinación', (_modo, mode) => {
  // Un test por nota y no un bucle de 14 renders en uno: con la suite entera
  // en paralelo el bucle pasó de 5 s (CI local, v3.20). Misma cobertura.
  it.each([82.41, 110, 155.56, 233.08, 349.23, 523.25, 783.99])(
    'error de tono de salida < 5 cents a %s Hz (desafinada +30 y −40 cents)',
    (f) => {
      let worst = 0;
      for (const off of [30, -40]) {
        const fin = f * Math.pow(2, off / 1200);
        const out = run(unit({ mode, root: 0, scale: CROMATICA, speed: 0 }), vowel(1, () => fin));
        const err = Math.abs(cents(measureHz(out, SR / 2, 8192), f));
        worst = Math.max(worst, err);
      }
      // Medido: 0,02 cents. Con velocidad 0 la separación de las marcas de
      // síntesis ES el periodo de la nota: el error del detector no llega.
      expect(worst).toBeLessThan(5);
    },
  );

  it('la escala manda: 240 Hz en Do mayor va al Si (246,9 Hz)', () => {
    const MAYOR = AUTOTUNE_SCALES.indexOf('Mayor');
    const out = run(unit({ mode, root: 0, scale: MAYOR, speed: 0 }), vowel(1, () => 240));
    expect(Math.abs(cents(measureHz(out, SR / 2, 4096), 246.94))).toBeLessThan(5);
  });

  it('una vocal sostenida corregida no ondula: ni el tono ni el nivel', () => {
    const input = vowel(2, () => 225);
    const out = run(unit({ mode, root: LA, scale: MENOR, speed: 0 }), input);
    const tr = track(out, SR / 2, 2 * SR, 2400, 2048).map((h) => cents(h, 220));
    // Medido: desviación típica 0,004 cents.
    expect(sd(tr)).toBeLessThan(0.5);
    for (const c of tr) expect(Math.abs(c)).toBeLessThan(2);
    // Nivel en ventanas de 4 periodos de la salida: plano.
    const win = Math.round((4 * SR) / 220);
    const lv: number[] = [];
    for (let at = SR / 2; at + win <= 2 * SR; at += win) lv.push(energyDb(out, at, at + win));
    expect(sd(lv)).toBeLessThan(0.1);
    expect(Math.abs(energyDb(out, SR / 2, 2 * SR) - energyDb(input, SR / 2, 2 * SR))).toBeLessThan(0.5);
  });

  it('una nota ya afinada sale idéntica a la entrada retrasada `latency` (los granos suman 1)', () => {
    const input = vowel(1, () => 220);
    const u = unit({ mode, root: LA, scale: MENOR, speed: 0 });
    const out = run(u, input);
    let err = 0;
    let ref = 0;
    for (let i = SR / 2; i < SR; i++) {
      err += (out[i]! - input[i - u.latency]!) ** 2;
      ref += input[i - u.latency]! ** 2;
    }
    // Medido: −35,8 dB de residuo.
    expect(10 * Math.log10(err / ref)).toBeLessThan(-30);
  });

  it('saltos de nota duros (trap): cada nota llega exacta y sin clics', () => {
    const notes = [225, 262, 192, 300, 330, 250];
    const input = vowel(1.8, (t) => notes[Math.min(5, Math.floor(t / 0.3))]!);
    const u = unit({ mode, root: LA, scale: MENOR, speed: 0 });
    const out = run(u, input);
    const expected = [220, 261.63, 196, 293.66, 329.63, 246.94];
    for (let k = 0; k < notes.length; k++) {
      // Mitad de cada nota en la salida (la entrada + latencia).
      const at = Math.round((k * 0.3 + 0.12) * SR) + u.latency;
      expect(Math.abs(cents(measureHz(out, at, 2048), expected[k]!))).toBeLessThan(3);
    }
    // Medido: 17,3 frente a 17,1 de la propia entrada.
    expect(clickScore(out, 2000, input.length)).toBeLessThan(clickScore(input, 2000, input.length) * 1.3);
  });

  // Ronda 2 del crítico: el ataque no se corrige hasta que el tono se queda
  // quieto (7,5 ms si entra quieto, como esta vocal). Elegir la nota con la
  // primera detección fijaba la del principio del portamento de ataque. Por
  // eso «desde 20 ms» y no «desde 10 ms», como en la ronda 1.
  it('el ataque de una nota tras silencio sale afinado desde los primeros 20 ms', () => {
    const input = new Float32Array(SR);
    input.set(vowel(0.6, () => 225), SR / 4);
    const u = unit({ mode, root: LA, scale: MENOR, speed: 0 });
    const out = run(u, input);
    const at = SR / 4 + u.latency + Math.round(0.02 * SR);
    expect(Math.abs(cents(measureHz(out, at, 900), 220))).toBeLessThan(5);
    expect(clickScore(out, 1000, SR)).toBeLessThan(clickScore(input, 1000, SR) * 1.3);
  });

  it('voz grave con el 2.º armónico más fuerte que el fundamental: sin errores de octava', () => {
    const f = 70;
    const input = new Float32Array(SR);
    let ph = 0;
    for (let i = 0; i < SR; i++) {
      ph += (2 * Math.PI * f) / SR;
      input[i] = 0.3 * (0.25 * Math.sin(ph) + Math.sin(2 * ph) + 0.5 * Math.sin(3 * ph) + 0.3 * Math.sin(4 * ph));
    }
    for (const range of [2, 1, 3]) {
      if (f < [110, 80, 55, 50][range]!) continue;
      const { points } = runWithPitch(unit({ mode, root: 0, scale: CROMATICA, range }), input);
      const voiced = points.filter((p) => p[3] === 1);
      expect(voiced.length).toBeGreaterThan(200);
      for (const p of voiced) expect(Math.abs(p[0]! - midiOf(f))).toBeLessThan(0.5);
    }
  });

  it('voz grave con aire y jitter: no tartamudea entre voz y no-voz', () => {
    for (const hz of [82, 110]) {
      const { points } = runWithPitch(unit({ mode, root: LA, scale: MENOR }), breathyVoice(1.5, hz, 0.03));
      const after = points.slice(100);
      const unvoiced = after.filter((p) => p[3] !== 1).length;
      expect(unvoiced).toBe(0);
    }
  });

  it('la velocidad lenta deja el principio de la nota sin corregir del todo', () => {
    const lenta = run(unit({ mode, root: LA, scale: MENOR, speed: 300 }), vowel(1, () => 225));
    const dura = run(unit({ mode, root: LA, scale: MENOR, speed: 0 }), vowel(1, () => 225));
    const at = Math.round(0.08 * SR) + unit({ mode }).latency;
    expect(Math.abs(cents(measureHz(dura, at, 2048), 220))).toBeLessThan(Math.abs(cents(measureHz(lenta, at, 2048), 220)));
  });
});

// Las formantes solo se exigen en Formantes: Directo es un desplazador de dos
// cabezas que las arrastra con el tono, como la v3.19 (ahí `formant` y
// `preserve` no aplican; el último test lo fija).
describe('Orbit Autotune v2 [Formantes] — formantes', () => {
  const mode = 0;
  it('con preserve=1 la envolvente se queda (< 3 %) al desplazar ±4 st; con preserve=0 se va', () => {
    for (const base of [150, 220, 300]) {
      for (const st of [-4, 4]) {
        const input = vowel(1, () => base);
        const fo = base * Math.pow(2, st / 12);
        const ci = envelopeCentroid(input, SR / 2 - 4096, base);
        const keep = run(unit({ mode, root: 0, scale: CROMATICA, amount: 0, transpose: st, preserve: 1 }), input);
        const drag = run(unit({ mode, root: 0, scale: CROMATICA, amount: 0, transpose: st, preserve: 0 }), input);
        // Las dos suben/bajan el tono igual…
        expect(Math.abs(cents(measureHz(keep, SR / 2, 4096), fo))).toBeLessThan(5);
        expect(Math.abs(cents(measureHz(drag, SR / 2, 4096), fo))).toBeLessThan(5);
        // …pero solo una conserva la voz. Medido: ≤ 1,7 % frente a 15-20 %.
        const moveKeep = Math.abs(envelopeCentroid(keep, SR / 2 - 4096, fo) / ci - 1);
        const moveDrag = Math.abs(envelopeCentroid(drag, SR / 2 - 4096, fo) / ci - 1);
        expect(moveKeep).toBeLessThan(0.03);
        expect(moveDrag).toBeGreaterThan(0.1);
      }
    }
  });

  it('`formant` mueve la envolvente sin tocar el tono', () => {
    const input = vowel(1, () => 220);
    const ci = envelopeCentroid(input, SR / 2 - 4096, 220);
    for (const st of [-4, 4]) {
      const out = run(unit({ mode, root: LA, scale: MENOR, formant: st }), input);
      expect(Math.abs(cents(measureHz(out, SR / 2, 4096), 220))).toBeLessThan(3);
      const move = envelopeCentroid(out, SR / 2 - 4096, 220) / ci - 1;
      expect(Math.sign(move)).toBe(Math.sign(st));
      expect(Math.abs(move)).toBeGreaterThan(0.08);
    }
  });

  it('el nivel aguanta en transposiciones grandes y con formante (±1 dB de media)', () => {
    const cases: [number, number, number][] = [
      [-12, 0, 1],
      [12, 0, 1],
      [5, 0, 1],
      [0, -6, 1],
      [0, 6, 1],
      [12, 0, 0],
    ];
    const BASES = [120, 165, 220, 290];
    const inputs = new Map(BASES.map((b) => [b, vowel(0.6, () => b)]));
    for (const [transpose, formant, preserve] of cases) {
      let acc = 0;
      for (const base of BASES) {
        const input = inputs.get(base)!;
        const out = run(unit({ mode, root: 0, scale: CROMATICA, amount: 0, transpose, formant, preserve }), input);
        acc += (energyDb(out, SR / 4, input.length) - energyDb(input, SR / 4, input.length)) / 4;
      }
      expect(Math.abs(acc)).toBeLessThan(1.2);
    }
  });
});

describe('Orbit Autotune v2 [Directo] — formantes y nivel', () => {
  it('arrastra las formantes con el tono y `formant`/`preserve` no hacen nada', () => {
    const input = vowel(1, () => 220);
    const ci = envelopeCentroid(input, SR / 2 - 4096, 220);
    const out = run(unit({ mode: 1, root: 0, scale: CROMATICA, amount: 0, transpose: 4 }), input);
    const fo = 220 * Math.pow(2, 4 / 12);
    expect(Math.abs(cents(measureHz(out, SR / 2, 4096), fo))).toBeLessThan(5);
    // Medido: +17 % (la v3.19 hacía lo mismo).
    expect(envelopeCentroid(out, SR / 2 - 4096, fo) / ci - 1).toBeGreaterThan(0.1);
    const same = run(unit({ mode: 1, root: 0, scale: CROMATICA, amount: 0, transpose: 4, formant: 5, preserve: 0 }), input);
    let diff = 0;
    for (let i = 0; i < out.length; i++) diff = Math.max(diff, Math.abs(out[i]! - same[i]!));
    expect(diff).toBe(0);
  });

  it('el nivel aguanta en transposiciones grandes (±0,5 dB)', () => {
    for (const transpose of [-12, -5, 5, 12]) {
      const input = vowel(0.6, () => 220);
      const out = run(unit({ mode: 1, root: 0, scale: CROMATICA, amount: 0, transpose }), input);
      expect(Math.abs(energyDb(out, SR / 4, input.length) - energyDb(input, SR / 4, input.length))).toBeLessThan(0.5);
    }
  });
});

describe.each(MODES)('Orbit Autotune v2 [%s] — carácter', (_modo, mode) => {
  it('transpose: suma después de elegir la nota', () => {
    for (const st of [7, 12, -12]) {
      const out = run(unit({ mode, root: LA, scale: MENOR, speed: 0, transpose: st }), vowel(1, () => 225));
      expect(Math.abs(cents(measureHz(out, SR / 2, 4096), 220 * Math.pow(2, st / 12)))).toBeLessThan(5);
    }
  });

  it('noteMask (relativo a la tónica) manda sobre la escala', () => {
    // Do como tónica, solo el Mi (bit 4): 300 Hz no va al Re, va al Mi.
    const out = run(unit({ mode, root: 0, scale: CROMATICA, speed: 0, noteMask: 1 << 4 }), vowel(1, () => 300));
    expect(Math.abs(cents(measureHz(out, SR / 2, 4096), 329.63))).toBeLessThan(5);
    // La misma máscara con tónica Re es el Fa#.
    const out2 = run(unit({ mode, root: 2, scale: CROMATICA, speed: 0, noteMask: 1 << 4 }), vowel(1, () => 340));
    expect(Math.abs(cents(measureHz(out2, SR / 2, 4096), 369.99))).toBeLessThan(5);
  });

  it('flex deja pasar las desviaciones pequeñas y corrige las grandes', () => {
    const near = 220 * Math.pow(2, 30 / 1200);
    const far = 220 * Math.pow(2, 80 / 1200);
    const flex = { root: LA, scale: MENOR, speed: 0, flex: 0.5 };
    const a = run(unit(flex), vowel(1, () => near));
    expect(Math.abs(cents(measureHz(a, SR / 2, 4096), near))).toBeLessThan(3);
    const b = run(unit(flex), vowel(1, () => far));
    expect(Math.abs(cents(measureHz(b, SR / 2, 4096), 220))).toBeLessThan(3);
    // Sin flex, la cercana también se corrige.
    const c = run(unit({ mode, ...flex, flex: 0 }), vowel(1, () => near));
    expect(Math.abs(cents(measureHz(c, SR / 2, 4096), 220))).toBeLessThan(3);
  });

  // Cuatro renders de 2 s: partido en dos tests para no acercarse al timeout
  // con la suite en paralelo (llegó al 57 %, v3.20). Misma cobertura.
  const vibratoIn = vowel(2, (t) => 220 * Math.pow(2, (0.3 * Math.sin(2 * Math.PI * 5.5 * t)) / 12));
  // Pista cada 7 ms (no múltiplo del periodo del vibrato) sobre la parte sostenida.
  const vibratoDepth = (params: Record<string, number>): number => {
    const out = run(unit({ mode, root: LA, scale: MENOR, ...params }), vibratoIn);
    return sd(track(out, SR, 2 * SR, 336, 1024, 150, 330).map((h) => cents(h, 220)));
  };
  const vibratoEntrada = (): number => sd(track(vibratoIn, SR, 2 * SR, 336, 1024, 150, 330).map((h) => cents(h, 220)));
  // Medido (sd del tono en cents): entrada 20,7 · duro 1,4 · duro+humanize 20,2
  // · 60 ms 18,9 · 60 ms + humanize + vibrato 0 → 2,7.

  it('humanize deja respirar las notas sostenidas con el salto duro', () => {
    const entrada = vibratoEntrada();
    expect(vibratoDepth({ speed: 0 })).toBeLessThan(0.2 * entrada);
    expect(vibratoDepth({ speed: 0, humanize: 1 })).toBeGreaterThan(0.7 * entrada);
  });

  it('a 60 ms el vibrato pasa (significado v3.19) y vibrato=0 lo endereza', () => {
    const entrada = vibratoEntrada();
    expect(vibratoDepth({ speed: 60 })).toBeGreaterThan(0.7 * entrada);
    expect(vibratoDepth({ speed: 60, humanize: 0.6, vibrato: 0 })).toBeLessThan(0.25 * entrada);
  });

  it('vibDepth añade un vibrato a la velocidad pedida', () => {
    const out = run(unit({ mode, root: LA, scale: MENOR, speed: 0, vibDepth: 40, vibRate: 5 }), vowel(2, () => 225));
    const tr = track(out, SR, 2 * SR, 240, 1024, 150, 330).map((h) => cents(h, 220));
    expect(sd(tr)).toBeGreaterThan(15);
    expect(Math.max(...tr)).toBeLessThan(60);
    expect(Math.min(...tr)).toBeGreaterThan(-60);
  });

  it('Cantidad 0 deja el tono como entra', () => {
    const out = run(unit({ mode, root: LA, scale: MENOR, speed: 0, amount: 0 }), vowel(1, () => 225));
    expect(Math.abs(cents(measureHz(out, SR / 2, 4096), 225))).toBeLessThan(3);
  });
});

describe.each(MODES)('Orbit Autotune v2 [%s] — modo MIDI', (_modo, mode) => {
  it('las notas MIDI mandan sobre la escala (y transpose va encima)', () => {
    const flags = new Uint8Array(128);
    flags[59] = 1; // Si3, 246,94 Hz: en La menor 225 Hz iría al La.
    flags[71] = 1;
    const u = unit({ mode, root: LA, scale: MENOR, speed: 0, midi: 1 });
    u.setTargetNotes(flags);
    const out = run(u, vowel(1, () => 225));
    expect(Math.abs(cents(measureHz(out, SR / 2, 4096), 246.94))).toBeLessThan(5);

    const t = unit({ mode, root: LA, scale: MENOR, speed: 0, midi: 1, transpose: 12 });
    t.setTargetNotes(flags);
    const outT = run(t, vowel(1, () => 225));
    expect(Math.abs(cents(measureHz(outT, SR / 2, 4096), 493.88))).toBeLessThan(5);
  });

  it('sin notas sonando cae a la escala; con midi=0 las notas no cuentan', () => {
    const empty = unit({ mode, root: LA, scale: MENOR, speed: 0, midi: 1 });
    empty.setTargetNotes(new Uint8Array(128));
    expect(Math.abs(cents(measureHz(run(empty, vowel(1, () => 225)), SR / 2, 4096), 220))).toBeLessThan(5);
    const flags = new Uint8Array(128);
    flags[59] = 1;
    const off = unit({ mode, root: LA, scale: MENOR, speed: 0, midi: 0 });
    off.setTargetNotes(flags);
    expect(Math.abs(cents(measureHz(run(off, vowel(1, () => 225)), SR / 2, 4096), 220))).toBeLessThan(5);
  });

  it('una nota MIDI que cambia a mitad de frase arrastra la voz a la nueva', () => {
    const flags = new Uint8Array(128);
    flags[57] = 1;
    const u = unit({ mode, root: LA, scale: MENOR, speed: 0, midi: 1 });
    u.setTargetNotes(flags);
    const input = vowel(1.2, () => 225);
    const out = run(u, input, (at) => {
      if (at === 128 * 230) {
        flags[57] = 0;
        flags[60] = 1; // Do4
        u.setTargetNotes(flags);
      }
    });
    expect(Math.abs(cents(measureHz(out, Math.round(0.4 * SR), 2048), 220))).toBeLessThan(5);
    expect(Math.abs(cents(measureHz(out, Math.round(0.95 * SR), 2048), 261.63))).toBeLessThan(5);
  });
});

describe.each(MODES)('Orbit Autotune v2 [%s] — lo que no es voz y la latencia', (_modo, mode) => {
  it('latencia medida == latency en los cuatro rangos (ruido: correlación exacta)', () => {
    const noise = whiteNoise(SR, 0.2);
    for (const range of [0, 1, 2, 3]) {
      const u = unit({ mode, range });
      const out = run(u, noise);
      let best = -1;
      let bestV = -Infinity;
      for (let lag = 0; lag < 2500; lag++) {
        let s = 0;
        for (let i = SR / 2; i < SR / 2 + 1500; i++) s += out[i]! * noise[i - lag]!;
        if (s > bestV) {
          bestV = s;
          best = lag;
        }
      }
      expect(best).toBe(u.latency);
      // Y no solo el pico: es la entrada retrasada, muestra a muestra.
      let diff = 0;
      for (let i = SR / 2; i < SR; i++) diff = Math.max(diff, Math.abs(out[i]! - noise[i - u.latency]!));
      expect(diff).toBe(0);
    }
  });

  it('un impulso sale retrasado exactamente `latency` muestras', () => {
    const input = new Float32Array(SR / 2);
    input[1000] = 0.8;
    const u = unit({ mode });
    const out = run(u, input);
    let peak = 0;
    for (let i = 0; i < out.length; i++) if (Math.abs(out[i]!) > Math.abs(out[peak]!)) peak = i;
    expect(peak - 1000).toBe(u.latency);
  });

  it('una «s» entre dos vocales pasa intacta (con su nivel) y no hay clics en los cambios', () => {
    const input = new Float32Array(Math.round(1.5 * SR));
    input.set(vowel(0.5, () => 225), 0);
    input.set(whiteNoise(SR / 4, 0.08, 3), SR / 2);
    input.set(vowel(0.5, () => 192), Math.round(0.75 * SR));
    const u = unit({ mode, root: LA, scale: MENOR, speed: 0 });
    const out = run(u, input);
    const from = SR / 2 + 1200;
    const to = Math.round(0.75 * SR) - 1200;
    expect(Math.abs(energyDb(out, from + u.latency, to + u.latency) - energyDb(input, from, to))).toBeLessThan(0.3);
    expect(clickScore(out, 2000, input.length)).toBeLessThan(clickScore(input, 2000, input.length) * 1.3);
    // Y la segunda vocal sale afinada (192 → Sol, 196 Hz).
    expect(Math.abs(cents(measureHz(out, Math.round(1.05 * SR) + u.latency, 2048), 196))).toBeLessThan(5);
  });
});

describe.each(MODES)('Orbit Autotune v2 [%s] — readPitch', (_modo, mode) => {
  it('devuelve puntos coherentes: entrada, objetivo y salida', () => {
    const input = new Float32Array(Math.round(1.2 * SR));
    input.set(vowel(0.8, () => 225), SR / 5);
    const { points } = runWithPitch(unit({ mode, root: LA, scale: MENOR, speed: 0, transpose: 0 }), input);
    // Una detección cada ~2,5 ms.
    expect(points.length).toBeGreaterThan(400);
    const voiced = points.filter((p) => p[3] === 1);
    const silent = points.filter((p) => p[3] === 0);
    expect(voiced.length).toBeGreaterThan(250);
    expect(silent.length).toBeGreaterThan(50);
    for (const p of silent) {
      expect(Number.isNaN(p[0]!)).toBe(true);
      expect(Number.isNaN(p[1]!)).toBe(true);
      expect(Number.isNaN(p[2]!)).toBe(true);
    }
    // Los dos bordes (la vocal empieza y acaba en seco) se miran con una
    // ventana que ya mezcla silencio: ahí el tono medido se tuerce unas
    // décimas, y lo que importa es la nota, que sigue siendo la misma.
    // Los primeros puntos son el ataque: hasta que el tono se queda quieto no
    // hay nota (objetivo = entrada; ronda 2 del crítico).
    for (const p of voiced.slice(6, -2)) {
      expect(Math.abs(p[0]! - midiOf(225))).toBeLessThan(0.1);
      expect(p[1]).toBe(57);
      expect(Math.abs(p[2]! - 57)).toBeLessThan(0.01);
    }
  });

  it('con transpose, objetivo y salida lo llevan; con un buffer pequeño lo demás queda para la siguiente', () => {
    const u = unit({ mode, root: LA, scale: MENOR, speed: 0, transpose: 12 });
    run(u, vowel(0.5, () => 225));
    const small = new Float32Array(4 * 10);
    expect(u.readPitch(small)).toBe(10);
    const big = new Float32Array(4 * 1024);
    const rest = u.readPitch(big);
    expect(rest).toBeGreaterThan(100);
    expect(u.readPitch(big)).toBe(0);
    const last = rest - 1;
    expect(big[4 * last + 1]).toBe(69);
    expect(Math.abs(big[4 * last + 2]! - 69)).toBeLessThan(0.01);
  });
});

describe.each(MODES)('Orbit Autotune v2 [%s] — hilo de audio', (_modo, mode) => {
  it('process(), setParams(), setTargetNotes() y readPitch() no alocan arrays', () => {
    const u = unit({ mode, root: LA, scale: MENOR, speed: 20, humanize: 0.5, vibDepth: 30, formant: 2, midi: 1 });
    const input = vowel(1, (t) => 180 + 120 * t);
    const l = new Float32Array(BLOCK);
    const r = new Float32Array(BLOCK);
    const flags = new Uint8Array(128);
    flags[57] = 1;
    flags[64] = 1;
    const pts = new Float32Array(64 * 4);
    const params: Record<string, number> = { root: LA, scale: MENOR, speed: 20, humanize: 0.5, flex: 0.2, midi: 1 };
    const RealF32 = globalThis.Float32Array;
    const RealF64 = globalThis.Float64Array;
    const RealU8 = globalThis.Uint8Array;
    let created = 0;
    class CountingF32 extends RealF32 {
      constructor(...args: ConstructorParameters<typeof RealF32>) {
        super(...args);
        created++;
      }
    }
    class CountingF64 extends RealF64 {
      constructor(...args: ConstructorParameters<typeof RealF64>) {
        super(...args);
        created++;
      }
    }
    class CountingU8 extends RealU8 {
      constructor(...args: ConstructorParameters<typeof RealU8>) {
        super(...args);
        created++;
      }
    }
    globalThis.Float32Array = CountingF32 as unknown as Float32ArrayConstructor;
    globalThis.Float64Array = CountingF64 as unknown as Float64ArrayConstructor;
    globalThis.Uint8Array = CountingU8 as unknown as Uint8ArrayConstructor;
    try {
      for (let at = 0, b = 0; at + BLOCK <= input.length; at += BLOCK, b++) {
        for (let i = 0; i < BLOCK; i++) {
          l[i] = input[at + i]!;
          r[i] = input[at + i]!;
        }
        if (b % 10 === 0) {
          params['speed'] = 20 + (b % 30);
          u.setParams(params);
          u.setTargetNotes(flags);
        }
        u.process(l, r, BLOCK);
        u.readPitch(pts);
      }
    } finally {
      globalThis.Float32Array = RealF32;
      globalThis.Float64Array = RealF64;
      globalThis.Uint8Array = RealU8;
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

  it('nada se sale de rango con entradas raras (silencio, DC, saturación, NaN no)', () => {
    const u = unit({ mode, root: LA, scale: MENOR, speed: 0, transpose: 24, formant: -12, preserve: 0 });
    const input = new Float32Array(SR);
    for (let i = 0; i < SR; i++) input[i] = i < SR / 4 ? 0 : i < SR / 2 ? 0.5 : Math.sign(Math.sin((2 * Math.PI * 90 * i) / SR));
    const out = run(u, input);
    let peak = 0;
    for (let i = 0; i < out.length; i++) peak = Number.isFinite(out[i]!) ? Math.max(peak, Math.abs(out[i]!)) : Infinity;
    // Ronda 2: el nivelador de Formantes puede subir hasta +12 dB por banda (una
    // «u» subida una octava lo necesita), así que una onda cuadrada a fondo de
    // escala con +24 st, formante −12 y sin conservar formantes llega a 4,4 de
    // pico. Lo que se vigila aquí es que nada diverja, no el nivel.
    expect(peak).toBeLessThan(6);
    // Un cambio de rango a mitad no rompe nada: la latencia nueva manda.
    u.setParams({ range: 2, mode });
    expect(u.latency).toBe(mode === 0 ? 905 : 288);
    const out2 = run(u, voice(0.5, () => 100));
    expect(out2.every((v) => Number.isFinite(v))).toBe(true);
    expect(hzOf(57)).toBeCloseTo(220, 6);
  });
});

// ── Ronda 1 del crítico independiente (out/critico-autotune/INFORME.md) ──────
//
// Cada bloque fija un defecto que el crítico midió con voz real y sintética y
// que se reprodujo antes de arreglarlo (los números, en el comentario de cada
// test).

/** Vocal con fuente glotal más «de pulso» que `vowel` (cosenos, caída 1/k^1,5). */
function pulseVowel(seconds: number, hz: (t: number) => number, amp = 0.3): Float32Array {
  const n = Math.round(seconds * SR);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const f0 = hz(i / SR);
    phase += (2 * Math.PI * f0) / SR;
    let v = 0;
    for (let k = 1; k * f0 < 5000; k++) v += (envelope(k * f0) * Math.cos(k * phase)) / Math.pow(k, 1.5);
    out[i] = amp * 0.3 * v;
  }
  return out;
}

/** Objetivos (midi) de `readPitch` con su instante (muestras), solo los sonoros. */
function targets(u: AutotuneUnit, input: Float32Array): { at: number; target: number }[] {
  const buf = new Float32Array(64 * 4);
  const out: { at: number; target: number }[] = [];
  let idx = 0;
  run(u, input, () => {
    const k = u.readPitch(buf);
    for (let j = 0; j < k; j++) {
      idx++;
      if (buf[4 * j + 3] === 1) out.push({ at: idx * 120, target: buf[4 * j + 1]! });
    }
  });
  return out;
}

describe.each(MODES)('Ronda 1 [%s] — la nota no trina (GRAVE 1)', (_modo, mode) => {
  // Antes: una voz a medio camino entre Do y Re de La menor (61,0 ±25 c de
  // vibrato) cambiaba de objetivo 10,7 veces/s (5,4 viajes Do↔Re por segundo)
  // y Natural convertía 57 c de vibrato en 157 c pico a pico. Ahora la nota se
  // elige con el centro suavizado y 0,4 st de histéresis: 0 cambios, y Natural
  // deja el vibrato como entra (58 c).
  const border = (t: number): number => hzOf(61 + 0.25 * Math.sin(2 * Math.PI * 5.5 * t));

  it('una voz entre dos notas con vibrato se queda en una (salto duro)', () => {
    const input = vowel(2, border);
    const tg = targets(unit({ mode, root: LA, scale: MENOR, speed: 0 }), input).filter((p) => p.at > 0.15 * SR);
    expect(tg.length).toBeGreaterThan(500);
    expect(new Set(tg.map((p) => p.target)).size).toBe(1);
  });

  it('con Natural, el vibrato sale como entra (no se dobla)', () => {
    const input = vowel(2, border);
    const out = run(unit({ mode, root: LA, scale: MENOR, speed: 50, humanize: 0.5, flex: 0.2 }), input);
    const depth = (x: Float32Array): number =>
      sd(track(x, SR / 2, 2 * SR, 336, 1024, 200, 330).map((h) => cents(h, 261.63)));
    expect(depth(out)).toBeLessThan(1.3 * depth(input));
  });

  it('un vibrato ancho (±60 c) sobre Mi no salta a Fa', () => {
    // El de la voz del crítico: la cresta queda a 0,36 st de Fa, fuera de
    // NOTE_ARRIVED. (En la ronda 1 este test usaba ±90 c, cuya cresta llega a
    // 0,1 st de Fa durante ~25 ms: eso es indistinguible de un semitono al que
    // se llega 10 c corto, y en la ronda 2 ganó el semitono: es lo que se canta.)
    const input = vowel(2, (t) => hzOf(64 + 0.6 * Math.sin(2 * Math.PI * 5.5 * t)));
    const tg = targets(unit({ mode, root: LA, scale: MENOR, speed: 0 }), input).filter((p) => p.at > 0.15 * SR);
    expect(tg.every((p) => p.target === 64)).toBe(true);
  });

  it('un cambio de nota de verdad sigue llegando enseguida', () => {
    // Do4 → Re4 de golpe (fase continua): el objetivo cambia en < 15 ms.
    const step = Math.round(0.6 * SR);
    const input = vowel(1.2, (t) => (t < 0.6 ? 262.5 : 294.5));
    const tg = targets(unit({ mode, root: LA, scale: MENOR, speed: 0 }), input);
    const first = tg.find((p) => p.at > step && p.target === 62);
    expect(first).toBeDefined();
    expect((first!.at - step) / SR).toBeLessThan(0.015);
  });
});

describe('Ronda 1 [Formantes] — transparente sin corrección (GRAVE 2)', () => {
  // Antes: con amount = 0, Formantes era un PSOLA de la voz sin tocarla y, con
  // voz real, coloreaba (distancia espectral 1,53 dB mediana, 4,82 dB p90).
  // Ahora un grano que no cambia nada sale en seco: retardo exacto.
  it('amount = 0 es la entrada retrasada `latency`, muestra a muestra', () => {
    for (const input of [breathyVoice(1, 110, 0.03), vowel(1, () => 180), pulseVowel(1, () => 95)]) {
      const u = unit({ mode: 0, root: LA, scale: MENOR, amount: 0 });
      const out = run(u, input);
      let diff = 0;
      for (let i = u.latency; i < out.length; i++) diff = Math.max(diff, Math.abs(out[i]! - input[i - u.latency]!));
      expect(diff).toBe(0);
    }
  });
});

describe.each(MODES)('Ronda 1 [%s] — arranque y huecos (MEDIO 2, GRAVE 2)', (_modo, mode) => {
  it('la corrección arranca en < 15 ms de cada sílaba, también en Grave', () => {
    // Antes (ventana fija y la más antigua del tramo): 27,5 ms en Media y
    // 37,5 ms en Grave con la voz del crítico. Ahora, con una vocal que entra
    // en seco: 7,5-12,5 ms en todos los rangos.
    const cases: [number, number][] = [
      [220, 0],
      [110, 1],
      [65.41, 1],
      [70, 2],
    ];
    for (const [hz, range] of cases) {
      const input = new Float32Array(SR);
      input.set(vowel(0.5, () => hz), SR / 4);
      const tg = targets(unit({ mode, range, root: 0, scale: CROMATICA, speed: 0 }), input);
      expect((tg[0]!.at - SR / 4) / SR).toBeLessThan(0.015);
    }
  });

  it('un hueco breve del detector dentro de la vocal no suelta la voz sin corregir', () => {
    // 12 ms de ruido grave (sin cruces de sibilante) encima de una vocal 39 c
    // alta: el detector pierde la voz unas detecciones, pero la salida sigue en
    // el La. Antes salía cruda en el hueco y se fundía con la corregida (dos
    // tonos a la vez: la mayor parte de la caída de periodicidad en rap grave).
    const input = vowel(1, () => 225);
    let seed = 5;
    let lp = 0;
    const gap = Math.round(0.5 * SR);
    for (let i = gap; i < gap + Math.round(0.012 * SR); i++) {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      lp += 0.05 * ((seed / 4294967296) * 2 - 1 - lp);
      input[i] = input[i]! + 1.2 * lp;
    }
    const u = unit({ mode, root: LA, scale: MENOR, speed: 0 });
    const { out, points } = runWithPitch(u, input);
    // El hueco existe de verdad para el detector…
    expect(points.slice(190, 215).some((p) => p[3] !== 1)).toBe(true);
    // …y la salida sigue afinada justo después de él.
    const after = gap + u.latency + Math.round(0.014 * SR);
    expect(Math.abs(cents(measureHz(out, after, 1024), 220))).toBeLessThan(5);
  });
});

describe.each(MODES)('Ronda 1 [%s] — rap grave con el rango de fábrica (MEDIO 3)', (_modo, mode) => {
  // Antes: Media empezaba en 80 Hz y un rap de 65-95 Hz casi no se corregía
  // (34 % de tramas en nota en Directo). Media baja ahora a 60 Hz: 75 %, lo
  // mismo que con el rango Grave.
  it.each([61.74, 65.41, 73.42])('%s Hz desafinado +35 c sale en su nota sin tocar el rango', (f) => {
    const out = run(unit({ mode, root: 0, scale: CROMATICA, speed: 0 }), vowel(1, () => f * Math.pow(2, 35 / 1200)));
    expect(Math.abs(cents(measureHz(out, SR / 2, 8192, 40, 400), f))).toBeLessThan(5);
  });
});

describe('Ronda 1 [Formantes] — nivel al transponer y mover formantes (MEDIO 4)', () => {
  // Antes: −2,36 dB con transpose +5 y −2,1 dB con formant −4 (fuente glotal
  // del crítico). Ahora el nivelador de dos bandas lo deja en ±0,1 dB.
  it('±0,5 dB con una fuente glotal de pulso', () => {
    const input = pulseVowel(0.8, () => 130);
    const cases: [number, number][] = [
      [5, 0],
      [-5, 0],
      [12, 0],
      [-12, 0],
      [0, 4],
      [0, -4],
    ];
    for (const [transpose, formant] of cases) {
      const out = run(unit({ mode: 0, root: 0, scale: CROMATICA, amount: 0, transpose, formant }), input);
      expect(Math.abs(energyDb(out, SR / 4, input.length) - energyDb(input, SR / 4, input.length))).toBeLessThan(0.5);
    }
  });
});

// ── Ronda 2 del crítico independiente (out/critico-autotune/ronda2/INFORME-R2.md) ──

/** Una «u» (formantes graves): subida una octava, el fundamental cae donde la envolvente es pobre. */
function uVowel(seconds: number, hz: number, amp = 0.3): Float32Array {
  const res = (f: number, fc: number, bw: number): number => 1 / Math.sqrt(1 + ((f - fc) / (bw / 2)) ** 2);
  const env = (f: number): number => res(f, 300, 60) + 0.5 * res(f, 870, 90) + 0.2 * res(f, 2240, 150);
  const n = Math.round(seconds * SR);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    phase += (2 * Math.PI * hz) / SR;
    let v = 0;
    for (let k = 1; k * hz < 5000; k++) v += (env(k * hz) * Math.sin(k * phase)) / k;
    out[i] = amp * v;
  }
  return out;
}

/**
 * Voz diplofónica (rasposa), como la del crítico: periodos alternos con
 * amplitud 1 y 0,7 (la onda se repite cada DOS periodos) y 2 % de jitter.
 */
function roughVoice(seconds: number, hz: number): Float32Array {
  const n = Math.round(seconds * SR);
  const out = new Float32Array(n);
  let seed = 9;
  const rnd = (): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed / 4294967296) * 2 - 1;
  };
  let phase = 0;
  let jit = 0;
  let k = 0;
  for (let i = 0; i < n; i++) {
    const prev = phase;
    phase += (2 * Math.PI * hz * (1 + jit)) / SR;
    if (Math.floor(phase / (2 * Math.PI)) !== Math.floor(prev / (2 * Math.PI))) {
      k++;
      jit = 0.02 * rnd();
    }
    let v = 0;
    for (let h = 1; h * hz < 5000; h++) v += (envelope(h * hz) * Math.sin(h * phase)) / h;
    out[i] = 0.075 * (k % 2 ? 0.7 : 1) * v;
  }
  return out;
}

describe.each(MODES)('Ronda 2 [%s] — la nota no se pega a la anterior (GRAVE 1)', (_modo, mode) => {
  // Antes (histéresis fija de 0,4 st): un semitono al que se llega 30 c corto
  // se quedaba 490 ms en la nota anterior. Ahora la nota cambia por eventos:
  // llegando hasta 32 c corto, en ~10 ms; más corto aún, en ≤ 100 ms.
  const semitone = (short: number): { at: number; target: number }[] => {
    // Mi3 (52) → Fa3 (53) cantado \`short\` c bajo, legato con 30 ms de portamento.
    const from = 52;
    const to = 53 - short / 100;
    const input = vowel(1, (t) => hzOf(t < 0.4 ? from : t < 0.43 ? from + ((t - 0.4) / 0.03) * (to - from) : to));
    return targets(unit({ mode, root: LA, scale: MENOR, speed: 0 }), input);
  };

  it.each([0, 20, 30])('llegando %s c corto, cambia de nota en < 40 ms', (short) => {
    const tg = semitone(short);
    const first = tg.find((p) => p.at > 0.4 * SR && p.target === 53);
    expect(first).toBeDefined();
    expect((first!.at - 0.43 * SR) / SR).toBeLessThan(0.04);
  });

  it('llegando 40 c corto, cambia en < 150 ms (antes, nunca)', () => {
    const tg = semitone(40);
    const first = tg.find((p) => p.at > 0.4 * SR && p.target === 53);
    expect(first).toBeDefined();
    expect((first!.at - 0.43 * SR) / SR).toBeLessThan(0.15);
  });
});

describe.each(MODES)('Ronda 2 [%s] — cada frase empieza en su nota (MEDIO 1)', (_modo, mode) => {
  // Antes: tras 250 ms de silencio, la frase nueva salía 25-45 ms en la última
  // nota de la anterior, porque la nota se elegía con la primera detección,
  // todavía dentro del portamento de ataque (que sale de cerca de esa nota).
  it('un ataque que se desliza desde la nota anterior no la fija', () => {
    const input = new Float32Array(Math.round(1.3 * SR));
    input.set(vowel(0.5, () => hzOf(53)), 0);
    // Silencio de 250 ms y frase nueva: de 52,8 a 52,0 en 30 ms, y quieta.
    const start = Math.round(0.75 * SR);
    input.set(
      vowel(0.5, (t) => hzOf(t < 0.03 ? 52.8 - (0.8 * t) / 0.03 : 52)),
      start,
    );
    const tg = targets(unit({ mode, root: LA, scale: MENOR, speed: 0 }), input).filter((p) => p.at > start);
    expect(tg.length).toBeGreaterThan(50);
    expect(tg.some((p) => p.target === 53)).toBe(false);
    // Y en cuanto el ataque se queda quieto, la nota es la suya.
    expect(tg.filter((p) => p.at > start + 0.08 * SR).every((p) => p.target === 52)).toBe(true);
  });
});

describe('Ronda 2 [Formantes] — notas casi afinadas sin temblor (MEDIO 3)', () => {
  // Antes: con la voz a ±8 c de la nota, el bypass grano a grano conmutaba
  // entre lo seco y lo procesado (que no están en fase): 12,3 c de desviación,
  // 71 c pico a pico. Ahora el bypass se decide por parámetros.
  it('una voz que ronda la nota ±8 c sale recta', () => {
    const input = vowel(2, (t) => hzOf(57 + 0.08 * Math.sin(2 * Math.PI * 1.3 * t) + 0.03 * Math.sin(2 * Math.PI * 4.1 * t)));
    const out = run(unit({ mode: 0, root: LA, scale: MENOR, speed: 0 }), input);
    const tr = track(out, SR / 2, 2 * SR, 336, 1024, 150, 330).map((h) => cents(h, 220));
    // Medido: 0,9 c de desviación, 4-6 c pico a pico.
    expect(sd(tr)).toBeLessThan(2);
    expect(Math.max(...tr) - Math.min(...tr)).toBeLessThan(12);
  });
});

describe('Ronda 2 — voz diplofónica (MEDIO 4)', () => {
  // Antes: con un subarmónico de periodo doble, el detector elegía la octava
  // baja el 78 % del tiempo (una vez allí, la guarda de octava la retenía) y
  // Formantes sonaba una octava abajo el 27 %. Ahora: 5 % y 0 %.
  it('el detector se queda en el tono percibido y Formantes no baja una octava', () => {
    const f = 196;
    const u = unit({ mode: 0, root: LA, scale: MENOR, speed: 20 });
    const input = roughVoice(1.5, f);
    const { out, points } = runWithPitch(u, input);
    const voiced = points.filter((p) => p[3] === 1).slice(20);
    const low = voiced.filter((p) => Math.abs(p[0]! - (midiOf(f) - 12)) < 1.5).length;
    expect(low / voiced.length).toBeLessThan(0.15);
    expect(out.every((v) => Number.isFinite(v))).toBe(true);
    // La salida, en la MISMA octava que la entrada medida igual. Con speed 0,
    // porque con speed 20 esta autocorrelación (primer pico ≥ 90 % del
    // máximo) se va a 2τ en una onda que se repite cada dos periodos aunque
    // pYIN, el estimador del crítico, la vea en su tono (55,0) el 100 % del
    // tiempo: se comprobó aparte. Lo que bajaba una octava en Formantes era el
    // periodo del detector, y eso es lo de arriba.
    const u0 = unit({ mode: 0, root: LA, scale: MENOR, speed: 0 });
    const out0 = run(u0, input);
    const hzIn = measureHz(input, SR / 2, 8192, 60, 600);
    const hzOut = measureHz(out0, SR / 2 + u0.latency, 8192, 60, 600);
    expect(Math.abs(12 * Math.log2(hzOut / hzIn))).toBeLessThan(3);
  });
});

describe('Ronda 2 [Formantes] — nivel con +12 en una «u» (MENOR 2)', () => {
  // Antes: −6,4 dB en una «u» subida una octava (el nivelador topaba en ±6 dB)
  // y +6 dB durante 300 ms al empezar la frase siguiente (arrastraba la
  // ganancia). Ahora ±12 dB y la ganancia vuelve a 1 en cada frase.
  it('la «u» subida una octava sale con su nivel y la frase siguiente no salta', () => {
    const input = new Float32Array(Math.round(2.2 * SR));
    input.set(uVowel(1, 415), 0);
    input.set(vowel(0.9, () => 196), Math.round(1.25 * SR));
    const u = unit({ mode: 0, root: 0, scale: CROMATICA, amount: 0, transpose: 12 });
    const out = run(u, input);
    const L = u.latency;
    const lvl = (a: number, b: number): number =>
      energyDb(out, Math.round(a * SR) + L, Math.round(b * SR) + L) - energyDb(input, Math.round(a * SR), Math.round(b * SR));
    expect(Math.abs(lvl(0.4, 0.95))).toBeLessThan(1);
    // Los primeros 300 ms de la frase siguiente, sin el salto de +6 dB.
    expect(lvl(1.3, 1.55)).toBeLessThan(1.5);
  });
});

// ── Ronda 3 del crítico independiente (out/critico-autotune/ronda3/INFORME-R3.md) ──

describe.each(MODES)('Ronda 3 [%s] — nota fuera de escala con vibrato (MEDIO 3)', (_modo, mode) => {
  // Antes: un Sol# (fuera de La menor natural, a 0,9 st de Sol y 1,1 de La)
  // sostenido 800 ms con ±25 c de vibrato, llegado por legato desde Si, iba
  // La → Sol → La → Sol dentro de la misma nota (Trap duro). Lo provocaba el
  // «salto inmediato»: una cresta del vibrato más el ruido del detector se
  // alejaba 1,5 st de Sol. Ahora pasa como mucho una vez (a la más cercana al
  // centro) y se queda.
  it('un Sol# sostenido con vibrato llegado desde arriba se queda en una nota', () => {
    const input = vowel(1.4, (t) => {
      if (t < 0.4) return hzOf(71);
      if (t < 0.45) return hzOf(71 - ((t - 0.4) / 0.05) * (71 - 67.9));
      return hzOf(67.9 + 0.25 * Math.sin(2 * Math.PI * 5.5 * (t - 0.45)));
    });
    const tg = targets(unit({ mode, root: LA, scale: MENOR, speed: 0, vibrato: 0 }), input).filter(
      (p) => p.at > 0.45 * SR && p.target === Math.round(p.target),
    );
    let changes = 0;
    for (let k = 1; k < tg.length; k++) if (tg[k]!.target !== tg[k - 1]!.target) changes++;
    expect(changes).toBeLessThanOrEqual(1);
    // Y lo último que suena es Sol o La, sin volver.
    expect([67, 69]).toContain(tg[tg.length - 1]!.target);
  });
});

describe.each(MODES)('Ronda 3 [%s] — semitono 40 c corto con vibrato (MEDIO 1)', (_modo, mode) => {
  // Antes: 341 de 700 ms en la nota anterior. Ahora ~220 ms: con vibrato, la
  // vía lenta mira la media de un ciclo (quita el vibrato) y el contador no
  // se deshace con cada cresta. Es el límite: decidir antes cambiaría de nota
  // en el punto medio exacto con vibrato (el trino de la ronda 1).
  it('cambia a la nota nueva en < 350 ms', () => {
    const to = 53 - 0.4;
    const input = vowel(1.2, (t) =>
      hzOf(
        (t < 0.4 ? 52 : t < 0.43 ? 52 + ((t - 0.4) / 0.03) * (to - 52) : to) +
          0.25 * Math.sin(2 * Math.PI * 5.5 * t),
      ),
    );
    const tg = targets(unit({ mode, root: LA, scale: MENOR, speed: 0 }), input);
    const first = tg.find((p) => p.at > 0.43 * SR && p.target === 53);
    expect(first).toBeDefined();
    expect((first!.at - 0.43 * SR) / SR).toBeLessThan(0.35);
  });
});
