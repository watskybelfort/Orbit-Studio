/**
 * Los preajustes de fábrica, con el sonido para el que están hechos: ninguno puede subir
 * el volumen más de 1,5 dB, porque lo que suena más fuerte parece mejor sin serlo
 * (02 §9.3). El Limiter y el Clip del máster sí: es lo que se les pide, y aquí se mira que llegue y no se pase
 * del techo.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { completeEffectParams, effectPresets, type EffectKind, type EffectPreset } from '@orbit/core';
import { createEffect } from '../src/dsp/effects';
import { analyzeMix } from '../src/render/analysis';

const SR = 48000;
const BLOCK = 128;
const FACTORY = '../../sound-library/factory';
const lin = (db: number): number => 10 ** (db / 20);

/** Un WAV de 16 bits, por su canal izquierdo y a 48 kHz. */
function load(path: string): Float32Array {
  const bytes = readFileSync(new URL(path, import.meta.url));
  let channels = 1;
  let rate = SR;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const id = bytes.toString('ascii', at, at + 4);
    const size = bytes.readUInt32LE(at + 4);
    if (id === 'fmt ') {
      expect(bytes.readUInt16LE(at + 22), path).toBe(16);
      channels = bytes.readUInt16LE(at + 10);
      rate = bytes.readUInt32LE(at + 12);
    }
    if (id === 'data') {
      const sample = (i: number): number => bytes.readInt16LE(at + 8 + 2 * channels * i) / 32768;
      const step = rate / SR;
      return Float32Array.from({ length: Math.floor((size / (2 * channels) - 1) / step) }, (_, i) => {
        const j = Math.floor(i * step);
        return sample(j) + (sample(j + 1) - sample(j)) * (i * step - j);
      });
    }
    at += 8 + size + (size & 1);
  }
  throw new Error(`sin datos: ${path}`);
}

const peak = (x: Float32Array): number => x.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
const scaled = (x: Float32Array, db: number): Float32Array => {
  const gain = lin(db) / peak(x);
  return x.map((v) => v * gain);
};

/** Dos compases en semicorcheas. */
function pattern(bpm: number, hits: readonly [file: string, steps: readonly number[], db: number][]): Float32Array {
  const step = (15 / bpm) * SR;
  const out = new Float32Array(Math.ceil((32 * step) / BLOCK) * BLOCK);
  for (const [file, steps, db] of hits) {
    const sound = scaled(load(`${FACTORY}/${file}`), db);
    for (const s of steps.flatMap((n) => [n, n + 16])) {
      const at = Math.round(s * step);
      for (let i = 0; i < sound.length && at + i < out.length; i++) out[at + i]! += sound[i]!;
    }
  }
  return out;
}

const BOOM = 'drums/boombap';
const TRAP = 'drums/trap';
const SOUNDS = {
  voz: () => scaled(load('./golden/corpus/voz-sintetica.wav'), -6),
  bateria: () => pattern(90, [[`${BOOM}/kick-01.wav`, [0, 7, 10], -4], [`${BOOM}/snare-01.wav`, [4, 12], -5], [`${BOOM}/hat-01.wav`, [0, 2, 4, 6, 8, 10, 12, 14], -16]]),
  trap: () => pattern(140, [[`${TRAP}/kick-01.wav`, [0, 6, 10], -3], [`${TRAP}/clap-01.wav`, [8], -6], [`${TRAP}/hat-01.wav`, [0, 2, 4, 6, 8, 10, 12, 13, 14, 15], -14]]),
  '808': () => pattern(140, [['808s/808-F-long.wav', [0], -5], ['808s/808-F-short.wav', [10], -5]]),
  caja: () => pattern(90, [[`${BOOM}/snare-01.wav`, [4, 12], -5]]),
  bombo: () => pattern(140, [[`${TRAP}/kick-01.wav`, [0, 4, 8, 12], -4]]),
  teclas: () => scaled(load(`${FACTORY}/melodic-loops/boombap-90-cm.wav`).slice(0, 6 * SR), -8),
  melodia: () => scaled(load(`${FACTORY}/melodic-loops/trap-140-fm.wav`).slice(0, 6 * SR), -8),
};
type Sound = keyof typeof SOUNDS;

const cache = new Map<Sound, Float32Array>();
const sound = (name: Sound): Float32Array => {
  const ready = cache.get(name) ?? SOUNDS[name]();
  cache.set(name, ready);
  return ready;
};

/** Con qué se usa cada uno. */
const FOR: Record<string, readonly Sound[]> = {
  'comp-voz-pareja': ['voz'],
  'comp-voz-al-frente': ['voz'],
  'comp-808-firme': ['808'],
  'comp-bateria-con-golpe': ['bateria', 'trap'],
  'limit-red-de-seguridad': ['trap', 'voz'],
  'limit-empujon': ['trap'],
  'limit-fuerte': ['trap'],
  'limit-bateria': ['bateria', 'trap'],
  'clip-master-trap': ['trap'],
  'clip-808-bombo': ['808', 'bombo'],
  'clip-caja': ['caja'],
  'clip-bateria-redonda': ['bateria'],
  'clip-bombo-almacen': ['bombo'],
  'deesser-trap': ['voz'],
  'deesser-autotune': ['voz'],
  'deesser-rap-grave': ['voz'],
  'deesser-voz-aguda': ['voz'],
  'deesser-hats': ['trap', 'bateria'],
  'bombeo-808-bajo-el-bombo': ['808'],
  'bombeo-dembow': ['teclas', 'melodia'],
  'bombeo-sample': ['teclas', 'melodia'],
  'bombeo-cuatro': ['teclas', 'melodia'],
  'bombeo-graves': ['808'],
  'tiempo-melodia': ['melodia', 'teclas'],
  'tiempo-caida': ['melodia', 'bateria'],
  'tiempo-redoble': ['bateria', 'trap'],
  'tiempo-frenazo': ['melodia', 'bateria'],
  'tiempo-puerta': ['melodia', 'bateria'],
  'eq-voz-clara': ['voz'],
  'eq-telefono': ['voz'],
  'eq-808-sin-barro': ['808'],
  'eq-caja-con-cuerpo': ['caja'],
  'eq-hueco-para-la-voz': ['teclas', 'melodia'],
  'reverb-voz-corta': ['voz'],
  'reverb-voz-amplia': ['voz'],
  'reverb-caja': ['caja'],
  'reverb-cuarto-oscuro': ['teclas', 'melodia'],
  'reverb-retorno': ['voz', 'caja'],
  'delay-rebote': ['voz'],
  'delay-perreo': ['voz'],
  'delay-voz-negra': ['voz'],
  'delay-final-de-frase': ['voz'],
  'delay-dub': ['teclas'],
  'drive-808-con-armonicos': ['808'],
  'drive-filo-de-voz': ['voz'],
  'drive-bateria-sucia': ['bateria'],
  'drive-bombo-rave': ['bombo'],
  'drive-acido': ['melodia'],
  'filter-bajo-el-agua': ['teclas', 'melodia'],
  'filter-barrido-lento': ['teclas', 'melodia'],
  'filter-wah': ['teclas', 'melodia'],
  'filter-solo-aire': ['bateria'],
};

/** Lo que sale de la pista: el efecto y la señal limpia, cada una con su parte de la mezcla. */
function through({ kind, params, mix = 1 }: EffectPreset, input: Float32Array): [Float32Array, Float32Array] {
  const unit = createEffect(kind, SR);
  unit.setTempo?.(90);
  // Los que van con el tema: el reloj a 90, un golpe por tiempo, y sin esperar al final de sus compases.
  const clock = new Float64Array([0, 90 / 60 / SR, 1, 0, 0, 4]);
  unit.bindTransport?.(clock);
  unit.setParams({ ...completeEffectParams(kind, params), ...(kind === 'timefx' ? { when: 0 } : null) });
  const out: [Float32Array, Float32Array] = [input.slice(), input.slice()];
  for (let at = 0; at < input.length; at += BLOCK) {
    const end = Math.min(input.length, at + BLOCK);
    clock[0] = at * clock[1]!;
    if (Math.floor(clock[0]) !== Math.floor((at - BLOCK) * clock[1]!)) unit.hit?.(0);
    unit.process(out[0].subarray(at, end), out[1].subarray(at, end), end - at, null, null);
  }
  return out.map((side) => side.map((wet, i) => wet * mix + input[i]! * (1 - mix))) as [Float32Array, Float32Array];
}

const KINDS: readonly EffectKind[] = ['compressor', 'limiter', 'clipper', 'deesser', 'pump', 'timefx', 'eq', 'reverb', 'delay', 'distortion', 'autofilter'];
const CASES = KINDS.flatMap((kind) => effectPresets(kind).map((preset) => [preset.id, preset] as const));

describe('cuánto sube cada preajuste', () => {
  it.each(CASES)('%s', (id, preset) => {
    expect(FOR[id], 'sin sonido con el que medirlo').toBeDefined();
    for (const name of FOR[id]!) {
      const input = sound(name);
      const [l, r] = through(preset, input);
      const was = analyzeMix(input, input, SR);
      const now = analyzeMix(l, r, SR);
      const up = now.lufsIntegrated - was.lufsIntegrated;
      if (preset.kind === 'limiter') {
        expect(now.peakDb, name).toBeLessThanOrEqual(preset.params['ceiling']! + 0.05);
        expect(up, name).toBeGreaterThan((preset.params['gain'] ?? 0) * 0.4 - 0.5);
      } else if (id === 'clip-master-trap') {
        // Es volumen lo que se le pide: 3 dB, y sin pasar del techo.
        expect(now.peakDb, name).toBeLessThanOrEqual(-0.25);
        expect(up, name).toBeGreaterThan(2);
      } else {
        expect(up, name).toBeLessThanOrEqual(1.5);
      }
    }
  });
});
