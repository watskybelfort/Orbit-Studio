/** Orbit Tiempo (DSP-01): el tiempo se dobla sin clics, a compás, y se exporta como se oye. */

import {
  EFFECT_PARAMS, applyCommand, createChannel, createEmptyProject, createPattern, defaultEffectParams, type EffectSlot, type Project,
} from '@orbit/core';
import { describe, expect, it } from 'vitest';
import { compileProject } from '../src/compile';
import type { EffectUnit } from '../src/dsp/effects';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';
import { renderProject } from '../src/render/offline';
import { drums, firstGap, makeFx, peak, rms, runFx, sine, SR, toDb } from './fx-rig';

const BPM = 120;
const BEAT = (60 / BPM) * SR;
const BAR = 4 * BEAT;
const HAND = 6;
const step = (y: Float32Array, from = 1): number => {
  let m = 0;
  for (let i = from; i < y.length; i++) m = Math.max(m, Math.abs(y[i]! - y[i - 1]!));
  return m;
};
type Before = (at: number, set: (p: Record<string, number>) => void) => void;
/** Lo corre con el reloj rodando; `loop` en beats. */
function run(params: Record<string, number>, x: Float32Array, { loop = 0, before, mix = 1, block = 128 }: { loop?: number; before?: Before; mix?: number; block?: number } = {}): Float32Array {
  const t = new Float64Array([0, 1 / BEAT, 1, 0, loop, 4]);
  const unit = makeFx('timefx', params);
  unit.bindTransport!(t);
  unit.blend!(mix);
  let now = { ...defaultEffectParams('timefx'), ...params };
  return runFx(unit, x, {
    block,
    before: (at) => {
      t[0] = loop > 0 ? (at / BEAT) % loop : at / BEAT;
      before?.(at, (p) => { now = { ...now, ...p }; unit.setParams(now); });
    },
  })[0];
}
/** Más que el fundido con el que entra y sale. */
const FADE = 1000;
/** Los compases en los que hace algo. */
const busy = (y: Float32Array, x: Float32Array): number[] =>
  Array.from({ length: Math.floor(y.length / BAR) }, (_, b) => b).filter((b) => firstGap(y.subarray(b * BAR + FADE, (b + 1) * BAR - FADE), x.subarray(b * BAR + FADE, (b + 1) * BAR - FADE), 0.05) >= 0);

describe('Tiempo', () => {
  it('a la mitad suena una octava abajo', () => {
    const y = run({ mode: 0 }, sine(440, -6, BAR));
    let turns = 0;
    for (let i = 4800; i < BAR - 4800; i++) if (y[i - 1]! < 0 && y[i]! >= 0) turns++;
    expect((turns * SR) / (BAR - 9600)).toBeCloseTo(220, -1);
  });

  it('ningún modo hace clic, tampoco con un loop raro ni cambiándolo todo', () => {
    const x = sine(440, -6, 2 * BAR);
    const own = step(x);
    for (let mode = 0; mode < 8; mode++) for (const loop of [0, 4.01]) expect(step(run({ mode }, x, { loop })) / own, `modo ${mode}, loop ${loop}`).toBeLessThan(2.5);
    for (const lowKeep of [20, 120]) {
      let k = 0;
      const y = run({ lowKeep }, x, { before: (at, set) => { if (at % 6400 === 0) { k++; set({ mode: (k * 3) % 8, chunk: k % 8, span: k % 6, when: k % 7, fire: k % 2 }); } } });
      expect(step(y) / own, `grave ${lowKeep}`).toBeLessThan(2.5);
    }
  });

  it('repite el trozo clavado', () => {
    const x = drums(4, SR, BPM);
    const y = run({ mode: 3, chunk: 4 }, x);
    const slice = BEAT / 4;
    expect(firstGap(y.subarray(slice + 1000, 2 * slice - 700), x.subarray(1000, slice - 700), 1e-5)).toBe(-1);
  });

  it.each([[1, 1], [2, 2], [3, 4], [4, 8], [5, 16]])('«final de…» (opción %s) toca cada %s compases, también con un patrón de uno', (when, bars) => {
    const x = sine(440, -6, 17 * BAR);
    const want = Array.from({ length: 17 }, (_, b) => b).filter((b) => (b + 1) % bars === 0);
    expect(busy(run({ when }, x), x)).toEqual(want);
    expect(busy(run({ when }, x, { loop: 4 }), x)).toEqual(want);
  });

  it('a mano entra a compás, el frenazo se queda parado hasta soltar, y al soltar vuelve limpio', () => {
    const x = sine(440, -6, 5 * BAR);
    const down = Math.round((8.05 * BEAT) / 128) * 128;
    const up = down + 1500 * 128;
    const y = run({ mode: 4, span: 2, when: HAND }, x, { before: (at, set) => { if (at === down) set({ fire: 1 }); if (at === up) set({ fire: 0 }); } });
    expect(firstGap(y.subarray(0, down), x.subarray(0, down), 1e-6)).toBe(-1);
    expect((firstGap(y, x, 0.02) - down) / SR).toBeLessThan(0.05);
    expect(peak(y, down + Math.round(2.2 * BEAT), up)).toBeLessThan(1e-3);
    expect(firstGap(y.subarray(up + 20 * 128), x.subarray(up + 20 * 128), 1e-6)).toBe(-1);
    expect(step(y) / step(x)).toBeLessThan(2.5);
  });

  it('con «Grave intacto», media mezcla no cancela en el corte, y el grave no se dobla', () => {
    const x = sine(120, -6, 2 * BAR);
    expect(Math.abs(toDb(rms(run({ mode: 7, chunk: 7, open: 0.9, lowKeep: 120, when: HAND }, x, { mix: 0.5 }), BAR) / rms(x, BAR)))).toBeLessThan(0.1);
    const low = sine(45, -6, 2 * BAR);
    const y = run({ mode: 7, lowKeep: 120 }, low);
    expect(Math.abs(toDb(rms(y, BAR) / rms(low, BAR)))).toBeLessThan(0.5);
  });

  it('las listas, completas: no se pueden ampliar sin mover lo automatizado', () => {
    expect(Object.fromEntries(EFFECT_PARAMS.timefx.filter((p) => p.options).map((p) => [p.key, p.options!.length]))).toEqual({ mode: 8, chunk: 8, span: 6, when: 7, fire: 2 });
  });

  it('igual en cualquier bloque', () => {
    const x = drums(4, SR, BPM);
    for (const mode of [0, 3, 6]) expect(firstGap(run({ mode }, x), run({ mode }, x, { block: 37 }), 1e-4), `modo ${mode}`).toBe(-1);
  });
});

describe('en el tema', () => {
  const slot = (params: Record<string, number>, id = 'tiempo'): EffectSlot => ({ id, kind: 'timefx', enabled: true, mix: 1, params: { ...defaultEffectParams('timefx'), ...params } });
  /** Una melodía de un compás; en canción, cuatro veces. */
  function song(setup: (p: Project) => void): Project {
    const p = createEmptyProject();
    p.tempo = BPM;
    const ch = { ...createChannel('synth', 0, 'Melodía'), id: 'melo', mixerTrack: 1 };
    p.channels = { melo: ch };
    p.channelOrder = ['melo'];
    const pat = { ...createPattern(1, 'P'), id: 'pat', length: 4 };
    pat.notes = { melo: [0, 0.5, 1, 1.75, 2.5, 3].map((start, i) => ({ id: `n${i}`, start, duration: 0.4, key: 60 + ((i * 5) % 12), velocity: 0.8, pan: 0, slide: false })) };
    p.patterns = { pat };
    p.patternOrder = ['pat'];
    const track = Object.values(p.playlistTracks)[0]!.id;
    applyCommand(p, { type: 'addClips', clips: [0, 4, 8, 12].map((start) => ({ id: `c${start}`, kind: 'pattern', patternId: 'pat', playlistTrackId: track, start, length: 4, muted: false })) as never });
    setup(p);
    return p;
  }
  /** Lo que oye quien está delante: el kernel en vivo, desde `from` beats. */
  function heard(p: Project, seconds: number, from = 0): Float32Array {
    const k = new KernelCore(SR);
    k.handleMessage({ type: 'snapshot', project: compileProject(p, { mode: 'song' }) });
    // Lleva un rato abierta y parada: el Play no cae en el primer bloque.
    const l = new Float32Array(MAX_BLOCK);
    const r = new Float32Array(MAX_BLOCK);
    for (let b = 0; b < 100; b++) k.process(l, r, MAX_BLOCK);
    k.handleMessage({ type: 'play', fromBeat: from });
    const out = new Float32Array(Math.floor((seconds * SR) / MAX_BLOCK) * MAX_BLOCK);
    for (let at = 0; at < out.length; at += MAX_BLOCK) {
      k.process(l, r, MAX_BLOCK);
      out.set(l, at);
    }
    return out;
  }
  const curve = (p: Project, param: string, points: [number, number][]): void => {
    applyCommand(p, {
      type: 'addClips',
      clips: [{
        id: `auto-${param}`, kind: 'automation', playlistTrackId: Object.values(p.playlistTracks)[1]!.id, start: 0, length: 16, muted: false,
        target: { kind: 'effect', trackIndex: 1, slotIndex: 0, param },
        points: points.map(([time, value], i) => ({ id: `${param}${i}`, time, value, tension: 0 })),
      }] as never,
    });
  };

  it('un compás automatizado se exporta igual que se oye', () => {
    // Repetir en el tercer compás, disparado por una curva, y a 1/32 desde su mitad.
    const p = song((x) => {
      x.mixer[1]!.slots[0] = slot({ mode: 3, when: HAND, chunk: 4 });
      curve(x, 'fire', [[0, 0], [7.99, 0], [8, 1], [11.99, 1], [12, 0], [16, 0]]);
      curve(x, 'chunk', [[0, 4 / 7], [9.99, 4 / 7], [10, 2 / 7], [16, 2 / 7]]);
    });
    const live = heard(p, 8);
    const file = renderProject(compileProject(p, { mode: 'song' }), { sampleRate: SR, tailSeconds: 0.5 }).left;
    expect(firstGap(live, file.subarray(0, live.length), 1e-6)).toBe(-1);
    // Y actúa ahí y solo ahí.
    const plain = heard(song(() => {}), 8);
    expect(busy(live, plain).filter((b) => b < 4)).toEqual([2]);
  });

  it('dándole al Play a mitad, ese compás suena igual', () => {
    const p = song((x) => { x.mixer[1]!.slots[0] = slot({ mode: 0, when: 2 }); });
    const whole = heard(p, 8);
    const half = heard(p, 4, 8);
    // Los primeros instantes son la cola de la nota de antes, que al empezar ahí no suena.
    const a = whole.subarray(3 * BAR + 9600, 4 * BAR - 9600);
    const b = half.subarray(BAR + 9600, 2 * BAR - 9600);
    expect(rms(b)).toBeGreaterThan(1e-3);
    expect(firstGap(a, b, 0.02)).toBe(-1);
  });

  it.each([['solo', false], ['detrás de un limitador', true]])('en modo patrón de un compás, «final de 4» toca el cuarto: %s', (_name, limited) => {
    const make = (on: boolean): Project => song((x) => {
      const chain: EffectSlot[] = [];
      if (limited) chain.push({ id: 'lim', kind: 'limiter', enabled: true, mix: 1, params: { ...defaultEffectParams('limiter'), ceiling: 0 } });
      chain.push({ ...slot({ mode: 7, chunk: 6, when: 3 }), enabled: on });
      chain.forEach((s, i) => { x.mixer[1]!.slots[i] = s; });
    });
    const play = (p: Project): Float32Array => {
      const k = new KernelCore(SR);
      k.handleMessage({ type: 'snapshot', project: compileProject(p, { mode: 'pattern', patternId: 'pat' }) });
      k.handleMessage({ type: 'setLoop', enabled: true, start: 0, end: 4 });
      k.handleMessage({ type: 'play', fromBeat: 0 });
      const out = new Float32Array(Math.ceil((8 * BAR) / MAX_BLOCK) * MAX_BLOCK);
      const r = new Float32Array(MAX_BLOCK);
      for (let at = 0; at < out.length; at += MAX_BLOCK) k.process(out.subarray(at, at + MAX_BLOCK), r, MAX_BLOCK);
      return out;
    };
    const on = play(make(true));
    const off = play(make(false));
    const bars = Array.from({ length: 8 }, (_, b) => b).filter((b) => firstGap(on.subarray(b * BAR + 1000, (b + 1) * BAR - 1000), off.subarray(b * BAR + 1000, (b + 1) * BAR - 1000), 0.01) >= 0);
    expect(bars).toEqual([3, 7]);
  });

  it('el hueco le deja la mezcla a él', () => {
    const p = song((x) => { x.mixer[1]!.slots[0] = { ...slot({ mode: 0, when: HAND, lowKeep: 120 }), mix: 0.5 }; });
    const k = new KernelCore(SR);
    k.handleMessage({ type: 'snapshot', project: compileProject(p, { mode: 'song' }) });
    const unit = (k as unknown as { effects: Map<string, EffectUnit> }).effects.get('tiempo')!;
    let told = -1;
    const own = unit.blend!.bind(unit);
    unit.blend = (mix) => { told = mix; own(mix); };
    k.handleMessage({ type: 'play', fromBeat: 0 });
    k.process(new Float32Array(MAX_BLOCK), new Float32Array(MAX_BLOCK), MAX_BLOCK);
    expect(told).toBe(0.5);
  });
});
