/**
 * Rejilla al milisegundo: lo que necesita «Cuadrar al proyecto».
 *
 * `analysis-v1.test.ts` comprueba que el tempo y la tonalidad se LEEN bien
 * (±1,5 BPM, el pulso a menos de 60 ms). Para estirar un loop contra la
 * rejilla del proyecto eso no basta: a 140 BPM, 0,3 BPM de error son 25 ms de
 * deriva al final de ocho compases, un flam que se oye. Aquí se mide lo que
 * pide el cuadre:
 *
 * - el periodo con ±0,05 BPM y el 1 del compás a menos de 2 ms en un tren de
 *   clicks (92 y 140 BPM, con y sin silencio delante);
 * - el 1 correcto en patrones de trap y boom bap rotados 0-3 pulsos y con un
 *   pulso de anacrusa, al menos en el 90 % de los casos y con error < 10 ms;
 * - el dembow, que tiene bombo en cada pulso y se repite cada medio compás,
 *   se acepta módulo dos pulsos: desde la señal, el 1 y el 3 son el mismo
 *   compás, y prometer otra cosa sería mentir;
 * - la sonoridad integrada, que propone la ganancia de entrada.
 *
 * Señales deterministas (PRNG con semilla), sin archivos.
 */

import { describe, expect, it } from 'vitest';
import { analyzeAudio } from '../src/analysis/index';
import { analyzeMix } from '../src/render/analysis';

const SR = 44100;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function addKick(out: Float32Array, at: number, amp = 0.95): void {
  const len = Math.floor(0.12 * SR);
  for (let i = 0; i < len && at + i < out.length; i++) {
    if (at + i < 0) continue;
    const t = i / SR;
    const hz = 48 + 90 * Math.exp(-t * 30);
    out[at + i] = out[at + i]! + amp * Math.exp(-t * 18) * Math.sin(2 * Math.PI * hz * t);
  }
}

function addSnare(out: Float32Array, at: number, rnd: () => number, amp = 0.55): void {
  const len = Math.floor(0.09 * SR);
  for (let i = 0; i < len && at + i < out.length; i++) {
    if (at + i < 0) continue;
    const env = Math.exp(-i / (0.025 * SR));
    const body = Math.sin((2 * Math.PI * 190 * i) / SR);
    out[at + i] = out[at + i]! + amp * env * (0.75 * (rnd() * 2 - 1) + 0.25 * body);
  }
}

function addHat(out: Float32Array, at: number, rnd: () => number, amp = 0.16): void {
  const len = Math.floor(0.03 * SR);
  for (let i = 0; i < len && at + i < out.length; i++) {
    if (at + i < 0) continue;
    out[at + i] = out[at + i]! + amp * Math.exp(-i / (0.006 * SR)) * (rnd() * 2 - 1);
  }
}

function addClick(out: Float32Array, at: number, amp: number): void {
  for (let i = 0; i < 200 && at + i < out.length; i++) {
    out[at + i] = out[at + i]! + amp * Math.exp(-i / 30) * (i % 2 ? 1 : -1);
  }
}

/** Tren de clicks: bombo en el 1, click en los otros pulsos. */
function clickTrain(bpm: number, beats: number, leadSec: number): Float32Array {
  const per = (60 / bpm) * SR;
  const out = new Float32Array(Math.ceil(leadSec * SR + beats * per + 0.5 * SR));
  for (let b = 0; b < beats; b++) {
    const at = Math.round(leadSec * SR + b * per);
    if (b % 4 === 0) addKick(out, at);
    else addClick(out, at, 0.5);
  }
  return out;
}

type Style = 'trap' | 'dembow' | 'boombap';

/** Golpes de una semicorchea del compás (0..15) en cada estilo. */
function hits(style: Style, step: number): { k?: number; s?: number; h?: number } {
  const out: { k?: number; s?: number; h?: number } = {};
  if (style === 'trap') {
    if ([0, 3, 6, 8, 11, 14].includes(step)) out.k = 0.9;
    if (step === 8) out.s = 0.65;
    out.h = step % 2 === 0 ? 0.16 : 0.09;
  } else if (style === 'dembow') {
    if (step % 4 === 0) out.k = 0.9;
    if ([3, 6, 11, 14].includes(step)) out.s = 0.5;
    if (step % 2 === 0) out.h = 0.12;
  } else {
    if ([0, 7, 10].includes(step)) out.k = 0.9;
    if (step === 4 || step === 12) out.s = 0.65;
    if (step % 2 === 0) out.h = 0.12;
  }
  return out;
}

/**
 * Un loop de `bars` compases que empieza en el pulso `rot` del patrón, con un
 * pulso de anacrusa opcional (caja y hats, sin bombo). Devuelve dónde cae de
 * verdad el primer 1.
 */
function pattern(
  style: Style,
  bpm: number,
  bars: number,
  rot: number,
  pickup: boolean,
): { pcm: Float32Array; downbeatSec: number } {
  const per = (60 / bpm) * SR;
  const rnd = rng(3);
  const pickBeats = pickup ? 1 : 0;
  const totalBeats = bars * 4 + pickBeats;
  const pcm = new Float32Array(Math.ceil(totalBeats * per + 0.3 * SR));
  for (let j = 0; j < totalBeats; j++) {
    const beatInPattern = (((j - pickBeats + rot) % 4) + 4) % 4;
    for (let q = 0; q < 4; q++) {
      const at = Math.round((j + q / 4) * per);
      const h = hits(style, beatInPattern * 4 + q);
      if (h.k && j >= pickBeats) addKick(pcm, at, h.k);
      if (h.s) addSnare(pcm, at, rnd, h.s);
      if (h.h) addHat(pcm, at, rnd, h.h);
    }
  }
  return { pcm, downbeatSec: ((pickBeats + ((4 - rot) % 4)) * 60) / bpm };
}

/** Error del 1 medido, módulo `moduloBeats` pulsos, en segundos. */
function downbeatError(measured: number, truth: number, bpm: number, moduloBeats: number): number {
  const span = (moduloBeats * 60) / bpm;
  let err = (((measured - truth) % span) + span) % span;
  if (err > span / 2) err -= span;
  return err;
}

/** Ruido rosa (Paul Kellet) con semilla. */
function pinkNoise(seconds: number, seed: number): Float32Array {
  const rnd = rng(seed);
  const out = new Float32Array(Math.floor(seconds * SR));
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < out.length; i++) {
    const w = rnd() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
  }
  return out;
}

describe('rejilla al milisegundo (cuadrar al proyecto)', () => {
  it('tren de clicks a 92 y 140: ±0,05 BPM y el 1 a menos de 2 ms', () => {
    for (const bpm of [92, 140]) {
      for (const lead of [0, 0.3]) {
        const tempo = analyzeAudio(clickTrain(bpm, 16, lead), SR).tempo!;
        expect(tempo, `${bpm} BPM`).not.toBeNull();
        const label = `${bpm} BPM con ${lead} s delante`;
        expect(tempo.grid.phaseRefined, label).toBe(true);
        expect(Math.abs(60 / tempo.grid.beatPeriodSec - bpm), label).toBeLessThan(0.05);
        expect(Math.abs(tempo.bpm - bpm), label).toBeLessThan(0.05);
        expect(Math.abs(tempo.grid.downbeatSec - lead), label).toBeLessThan(0.002);
        // Todos los pulsos con golpe sobre su golpe, no solo el primero (la
        // rejilla puede seguir un pulso más por la cola, donde no hay nada).
        tempo.grid.beatTimes.slice(0, 16).forEach((t, i) => {
          const truth = lead + (i * 60) / bpm;
          expect(Math.abs(t - truth), `${label}, pulso ${i}`).toBeLessThan(0.002);
        });
      }
    }
  });

  it(
    'el 1 del compás en trap y boom bap rotados y con anacrusa: ≥ 90 % y < 10 ms',
    // 32 análisis de 4-5 compases: ~4 s en local. El margen es para la CI de
    // Windows, que va al doble; no es un test que se esté acercando a nada.
    { timeout: 30_000 },
    () => {
      let total = 0;
      let good = 0;
      const misses: string[] = [];
      for (const style of ['trap', 'boombap'] as const) {
        for (const bpm of [92, 140]) {
          for (const rot of [0, 1, 2, 3]) {
            for (const pickup of [false, true]) {
              const { pcm, downbeatSec } = pattern(style, bpm, 4, rot, pickup);
              const grid = analyzeAudio(pcm, SR).tempo!.grid;
              const err = downbeatError(grid.downbeatSec, downbeatSec, bpm, 4);
              total++;
              if (Math.abs(err) < 0.01) good++;
              else misses.push(`${style} ${bpm} rot ${rot}${pickup ? ' +anacrusa' : ''}: ${(err * 1000).toFixed(1)} ms`);
            }
          }
        }
      }
      expect(good / total, `fallos: ${misses.join('; ')}`).toBeGreaterThanOrEqual(0.9);
    },
  );

  it('dembow: el 1 módulo medio compás, siempre al milisegundo', { timeout: 30_000 }, () => {
    for (const bpm of [92, 140]) {
      for (const rot of [0, 1, 2, 3]) {
        for (const pickup of [false, true]) {
          const { pcm, downbeatSec } = pattern('dembow', bpm, 4, rot, pickup);
          const grid = analyzeAudio(pcm, SR).tempo!.grid;
          const err = downbeatError(grid.downbeatSec, downbeatSec, bpm, 2);
          expect(Math.abs(err), `dembow ${bpm} rot ${rot} anacrusa ${pickup}`).toBeLessThan(0.01);
        }
      }
    }
  });

  it('el 1 trae su confianza (0..1)', () => {
    const grid = analyzeAudio(pattern('boombap', 92, 4, 0, false).pcm, SR).tempo!.grid;
    expect(grid.downbeatConfidence).toBeGreaterThanOrEqual(0);
    expect(grid.downbeatConfidence).toBeLessThanOrEqual(1);
    expect(grid.downbeatConfidence!).toBeGreaterThan(0.3);
  });
});

describe('sonoridad del análisis', () => {
  it('mide el LUFS de un ruido rosa a -8 y a -24 con ±0,3 dB', () => {
    const base = pinkNoise(6, 11);
    // Referencia: el mismo medidor del export, con el mono en los dos canales.
    const ref = analyzeMix(base, base, SR).lufsIntegrated;
    for (const target of [-8, -24]) {
      const gain = Math.pow(10, (target - ref) / 20);
      const scaled = base.map((v) => v * gain);
      const loud = analyzeAudio(scaled, SR).loudness!;
      expect(Math.abs(loud.lufs - target), `objetivo ${target}`).toBeLessThan(0.3);
      expect(Number.isFinite(loud.peakDb)).toBe(true);
    }
  });

  it('el silencio no tiene sonoridad que corregir', () => {
    expect(analyzeAudio(new Float32Array(SR * 2), SR).loudness).toBeUndefined();
  });
});
