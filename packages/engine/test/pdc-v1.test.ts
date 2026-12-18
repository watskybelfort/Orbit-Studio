/**
 * 02-H3 (auditoría 2026-12-17): sin compensación de latencia, una pista con
 * Autotune sonaba 5 ms (Directo, 240 muestras) o 17 ms (Formantes, 832) tarde
 * respecto al beat, en la reproducción y EN EL EXPORT. Contra un doble sin
 * afinar, eso es un filtro peine en la voz. El limitador (64) igual.
 *
 * Ahora el kernel retrasa las ramas más rápidas hasta la más lenta en cada
 * punto de suma, y el render recorta la latencia que queda en el master.
 */

import { describe, expect, it } from 'vitest';
import { createEmptyProject, defaultEffectParams } from '@orbit/core';
import { compileProject } from '../src/compile';
import { renderProject } from '../src/render/offline';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';
import type { CompiledEffect, CompiledProject } from '../src/protocol';
import type { SampleData } from '../src/dsp/voices';

const SR = 48000;
/** 120 BPM: 24 000 muestras por beat. */
const SPB = 24000;

/** Dónde cae el impulso dentro del sample: lejos del fundido anti-clic del arranque del clip. */
const AT = 1000;

function impulse(sign: number): SampleData {
  const x = new Float32Array(SR);
  x[AT] = 0.5 * sign;
  return { left: x, right: x.slice(), rate: SR } as SampleData;
}

function slot(kind: 'autotune' | 'limiter'): CompiledEffect {
  return { id: `fx-${kind}`, kind, enabled: true, mix: 1, params: { ...defaultEffectParams(kind) } };
}

/** Un impulso en la pista 1 (con `fx`) y el mismo, invertido, en la pista 2, en el beat 1. */
function project(fx: CompiledEffect | null, where: 1 | 0 = 1): CompiledProject {
  const p = createEmptyProject('pdc');
  p.tempo = 120;
  const c = compileProject(p, { mode: 'pattern', patternId: p.patternOrder[0]! });
  c.lengthBeats = 2;
  c.audioClips = [
    { start: 1, length: 0.5, sampleId: 'pos', offset: 0, gain: 1, mixerTrack: 1, stretch: false },
    { start: 1, length: 0.5, sampleId: 'neg', offset: 0, gain: 1, mixerTrack: 2, stretch: false },
  ];
  if (fx) c.mixer[where]!.slots[0] = fx;
  return c;
}

function render(c: CompiledProject): Float32Array {
  const samples = new Map([['pos', impulse(1)], ['neg', impulse(-1)]]);
  return renderProject(c, { sampleRate: SR, tailSeconds: 0.2, samples }).left;
}

function peak(x: Float32Array): number {
  let m = 0;
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]!));
  return m;
}

function firstNonZero(x: Float32Array): number {
  for (let i = 0; i < x.length; i++) if (Math.abs(x[i]!) > 1e-6) return i;
  return -1;
}

describe('pdc-v1: compensación de latencia de los inserts', () => {
  it('sanity: cada impulso suena solo, y sin efectos los dos se cancelan', () => {
    const one = project(null);
    one.audioClips = [one.audioClips[0]!];
    expect(peak(render(one))).toBeGreaterThan(0.3);
    expect(peak(render(project(null)))).toBeLessThan(1e-6);
  });

  it('Autotune en una pista: su impulso llega a la vez que el de la pista seca (antes, 240 muestras tarde)', () => {
    // Sin compensación, la suma eran dos impulsos separados 5 ms: pico ~0,35.
    expect(peak(render(project(slot('autotune'))))).toBeLessThan(0.02);
  });

  it('limitador en una pista (64 muestras): igual', () => {
    expect(peak(render(project(slot('limiter'))))).toBeLessThan(0.02);
  });

  it('la pista con Autotune pasa por un bus: la ruta también se compensa', () => {
    const c = project(slot('autotune'));
    c.mixer[1]!.routeTo = 3;
    c.mixer[3]!.routeTo = 0;
    expect(peak(render(c))).toBeLessThan(0.02);
  });

  it('un limitador al 50 % de mix: el seco va retrasado igual que el mojado (si no, un peine)', () => {
    // Pista 1: impulso por un limitador a mix 0,5 → 0,5·seco + 0,5·mojado, los
    // dos alineados = el impulso entero; pista 2: el inverso. Se cancelan.
    const fx = slot('limiter');
    fx.mix = 0.5;
    expect(peak(render(project(fx)))).toBeLessThan(0.02);
  });

  it('el export queda alineado con el timeline: el beat 1 cae en la muestra del beat 1', () => {
    // Solo la pista seca y un limitador en el MASTER: toda la mezcla sale 64
    // muestras tarde, y el render las recorta del principio.
    const c = project(slot('limiter'), 0);
    c.audioClips = [c.audioClips[1]!];
    const out = render(c);
    expect(firstNonZero(out)).toBe(SPB + AT);
  });
});

describe('pdc-v1: la latencia de la mezcla viaja en los medidores', () => {
  it('MeterFrame.mixLatency dice las muestras que el master va tarde (0 sin efectos con latencia)', () => {
    const run = (c: CompiledProject): number => {
      const k = new KernelCore(SR);
      k.handleMessage({ type: 'snapshot', project: c });
      const l = new Float32Array(MAX_BLOCK);
      const r = new Float32Array(MAX_BLOCK);
      k.process(l, r, MAX_BLOCK);
      const lat = k.meterFrame().mixLatency!;
      k.dispose();
      return lat;
    };
    expect(run(project(null))).toBe(0);
    expect(run(project(slot('limiter'), 0))).toBe(64);
    expect(run(project(slot('autotune')))).toBe(240);
  });
});
