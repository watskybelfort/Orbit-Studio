/**
 * Un selector automatizado cambia de opción en su sitio y sin pasar por las de en medio (DSP-33).
 *
 * La curva se muestrea cada octavo de beat y se interpola. En una perilla no se nota; en un selector, ir de paso bajo a
 * paso banda sonaba un instante a paso alto, y el cambio caía hasta un octavo de beat antes o después del punto.
 */

import { describe, expect, it } from 'vitest';
import {
  createChannel, createEmptyProject, createLfo, createPattern, defaultEffectParams, effectSpecs,
  type AutomationPoint, type Clip, type ParamRef, type Project,
} from '@orbit/core';
import { compileProject } from '../src/compile';
import type { EffectUnit } from '../src/dsp/effects';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';
import { packForKernel } from '../src/snapshot-pack';

const SR = 48000;
const BLOCK_BEATS = (MAX_BLOCK * 120) / 60 / SR;
const TARGET: ParamRef = { kind: 'effect', trackIndex: 1, slotIndex: 0, param: 'type' };
const LAST = effectSpecs('autofilter').find((s) => s.key === 'type')!.max;

function project(setup: (p: Project) => void): Project {
  const p = createEmptyProject();
  p.tempo = 120;
  const ch = createChannel('synth', 0, 'Sinte');
  ch.id = 'ch';
  ch.mixerTrack = 1;
  p.channels = { ch };
  p.channelOrder = ['ch'];
  const pat = createPattern(1, 'P');
  pat.id = 'pat';
  p.patterns = { pat };
  p.patternOrder = ['pat'];
  p.mixer[1]!.slots[0] = { id: 'fx', kind: 'autofilter', enabled: true, mix: 1, params: { ...defaultEffectParams('autofilter'), type: 0 } };
  setup(p);
  return p;
}
const curve = (points: [time: number, value: number][], start = 0) => (p: Project): void => {
  p.clips['a'] = {
    id: 'a', kind: 'automation', playlistTrackId: Object.keys(p.playlistTracks)[0]!, start, length: 4, muted: false, target: TARGET,
    points: points.map(([time, value], i): AutomationPoint => ({ id: `p${i}`, time, value, tension: 0 })),
  } as Clip;
};

/** Cada cambio de `type` que le llega al efecto: [beat, valor]. `packed`: por el mismo camino que en la app. */
function changes(p: Project, beats: number, packed = false): [number, number][] {
  const k = new KernelCore(SR);
  const compiled = compileProject(p, { mode: 'song' });
  k.handleMessage({ type: 'snapshot', project: packed ? packForKernel(compiled).project : compiled });
  const unit = (k as unknown as { effects: Map<string, EffectUnit> }).effects.get('fx')!;
  const seen: [number, number][] = [];
  const real = unit.setParams.bind(unit);
  let beat = 0;
  unit.setParams = (params) => {
    if (seen.at(-1)?.[1] !== params['type']) seen.push([beat, params['type']!]);
    real(params);
  };
  k.handleMessage({ type: 'play', fromBeat: 0 });
  const l = new Float32Array(MAX_BLOCK);
  const r = new Float32Array(MAX_BLOCK);
  for (; beat < beats; beat += BLOCK_BEATS) k.process(l, r, MAX_BLOCK);
  return seen;
}
const near = (seen: [number, number][], want: [number, number][]): void => {
  expect(seen.map(([, v]) => v)).toEqual(want.map(([, v]) => v));
  seen.forEach(([beat], i) => {
    expect(beat).toBeGreaterThanOrEqual(want[i]![0] - 1e-6);
    expect(beat).toBeLessThan(want[i]![0] + BLOCK_BEATS + 1e-6);
  });
};

describe('una curva sobre un selector', () => {
  it.each([false, true])('salta de la primera opción a la última en su beat (empaquetada: %s)', (packed) => {
    near(changes(project(curve([[0, 0], [1.3, 0], [1.3, 1], [4, 1]])), 3, packed), [[1.3, LAST]]);
  });

  it('en rampa, cada opción empieza donde la curva la cruza', () => {
    // De 0 a 1 en 4 beats: la opción k entra en (k − 0,5) / última.
    const want = Array.from({ length: LAST }, (_, k): [number, number] => [(4 * (k + 0.5)) / LAST, k + 1]);
    near(changes(project(curve([[0, 0], [4, 1]])), 4), want);
  });

  it('cuenta desde donde empieza el clip', () => {
    near(changes(project(curve([[0, 0], [0.7, 0], [0.7, 1]], 1)), 3), [[1.7, LAST]]);
  });
});

it('un LFO sobre un selector cae siempre en una opción', () => {
  const seen = changes(project((p) => {
    curve([[0, 0]])(p);
    p.clips = {};
    p.mixer[1]!.slots[0]!.params['type'] = 1;
    p.lfos['l'] = { ...createLfo(TARGET), id: 'l', shape: 'sine', rateBeats: 1, amount: 0.5 };
  }), 2);
  expect(seen.length).toBeGreaterThan(2);
  for (const [, v] of seen) expect(Number.isInteger(v)).toBe(true);
});
