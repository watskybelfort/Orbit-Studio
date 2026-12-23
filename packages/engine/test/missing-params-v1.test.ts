/**
 * Un parámetro que el proyecto no trae (DSP-35, 07 §7.3). Le pasa a todo proyecto viejo en cuanto un efecto o un
 * instrumento gana uno, y hay dos cosas que cumplir:
 *
 * 1. Lo que el DSP supone cuando le falta es el valor de fábrica de su ficha. Si no coinciden, el proyecto viejo suena
 *    distinto según quién rellene el hueco. Se comprueba quitándolos TODOS del proyecto ya compilado.
 * 2. Un LFO y una curva sobre él suenan igual que si estuviera guardado.
 */

import {
  EFFECT_PARAMS,
  INSTRUMENT_PARAMS,
  createChannel,
  createEmptyProject,
  createPattern,
  defaultEffectParams,
  type Channel,
  type EffectKind,
  type EffectSlot,
  type InstrumentKind,
  type ParamRef,
  type Project,
} from '@orbit/core';
import { describe, expect, it } from 'vitest';
import { compileProject } from '../src/compile';
import type { CompiledProject } from '../src/protocol';
import { renderProject } from '../src/render/offline';

const SR = 44100;
const EFFECTS = (Object.keys(EFFECT_PARAMS) as EffectKind[]).filter((k) => k !== 'plugin');

const slot = (kind: EffectKind, params: Record<string, number>): EffectSlot => ({ id: `fx-${kind}`, kind, enabled: true, mix: 0.7, params });

/** Dos notas y un golpe de `kind`, que da para que hable cualquier efecto. */
function project(kind: InstrumentKind, setup: (p: Project, ch: Channel) => void = () => {}): Project {
  const p = createEmptyProject();
  const ch = createChannel(kind, 0, 'Fuente');
  ch.id = 'ch';
  ch.mixerTrack = 1;
  ch.volume = 0.5;
  p.channels[ch.id] = ch;
  p.channelOrder = [ch.id];
  const pat = createPattern(1, 'P');
  pat.id = 'pat';
  pat.length = 4;
  const key = kind === 'drums' ? 36 : 57;
  pat.notes[ch.id] = [0, 1, 2.5].map((start, i) => ({ id: `n${i}`, start, duration: 0.9, key: kind === 'drums' ? key + i * 2 : key + i * 3, velocity: 0.8, pan: 0, slide: false }));
  p.patterns = { pat };
  p.patternOrder = ['pat'];
  setup(p, ch);
  return p;
}

const compile = (p: Project): CompiledProject => compileProject(p, { mode: 'pattern', patternId: 'pat' });
/** Un sample cualquiera, para el sampler y el Slicer. */
const samples = new Map([['s', { left: Float32Array.from({ length: SR }, (_, i) => 0.4 * Math.sin(i * 0.05) * Math.exp(-i / 20000)), right: new Float32Array(0), rate: SR }]]);
samples.get('s')!.right = samples.get('s')!.left;
const render = (c: CompiledProject): Float32Array => {
  const r = renderProject(c, { sampleRate: SR, tailSeconds: 0.2, samples });
  const out = new Float32Array(r.left.length * 2);
  out.set(r.left);
  out.set(r.right, r.left.length);
  return out;
};
const same = (a: Float32Array, b: Float32Array): boolean => a.length === b.length && a.every((x, i) => Object.is(x, b[i]!));
const rms = (x: Float32Array): number => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);

describe('lo que el DSP supone cuando falta un parámetro es su valor de fábrica', () => {
  it.each(EFFECTS)('%s', (kind) => {
    const c = compile(project('synth', (p) => { p.mixer[1]!.slots[0] = slot(kind, {}); }));
    expect(c.mixer[1]!.slots[0]!.params).toEqual(defaultEffectParams(kind));
    const full = render(c);
    c.mixer[1]!.slots[0]!.params = {};
    expect(same(render(c), full)).toBe(true);
  });

  it.each(Object.keys(INSTRUMENT_PARAMS) as InstrumentKind[])('%s', (kind) => {
    const c = compile(project(kind, (_p, ch) => { ch.params = {}; ch.sampleId = 's'; }));
    const full = render(c);
    expect(rms(full)).toBeGreaterThan(0.001);
    c.channels[0]!.params = {};
    expect(same(render(c), full)).toBe(true);
  });
});

describe('un LFO o una curva sobre un parámetro que el proyecto no trae', () => {
  const CASES: [name: string, target: ParamRef, missing: (p: Project, ch: Channel) => Record<string, number>][] = [
    ['un efecto de pista', { kind: 'effect', trackIndex: 1, slotIndex: 0, param: 'cutoff' }, (p) => p.mixer[1]!.slots[0]!.params],
    ['un efecto de canal', { kind: 'channelFx', channelId: 'ch', slotIndex: 0, param: 'cutoff' }, (_p, ch) => ch.fx![0]!.params],
    ['un instrumento', { kind: 'channel', channelId: 'ch', param: 'cutoff' }, (_p, ch) => ch.params],
  ];
  const build = (missing: (typeof CASES)[number][2], drop: boolean, modulate: (p: Project) => void): Float32Array =>
    render(
      compile(
        project('synth', (p, ch) => {
          p.mixer[1]!.slots[0] = slot('autofilter', defaultEffectParams('autofilter'));
          ch.fx = [{ ...slot('autofilter', defaultEffectParams('autofilter')), id: 'fx-ch' }, null, null, null];
          if (drop) delete missing(p, ch)['cutoff'];
          modulate(p);
        }),
      ),
    );

  it.each(CASES)('LFO sobre %s: suena, y como si estuviera guardado', (_name, target, missing) => {
    // Con la fase en 0,25 el LFO está arriba cuando entra cada nota, que es cuando el sinte lee sus parámetros.
    const lfo = (p: Project): void => { p.lfos['l'] = { id: 'l', target, shape: 'sine', rateBeats: 1, amount: 0.4, phase: 0.25, enabled: true }; };
    const old = build(missing, true, lfo);
    expect(same(old, build(missing, false, lfo))).toBe(true);
    const still = build(missing, true, () => {});
    expect(rms(old.map((x, i) => x - still[i]!))).toBeGreaterThan(0.1 * rms(still));
  });

  it.each(CASES)('curva sobre %s: suena, y como si estuviera guardado', (_name, target, missing) => {
    const curve = (p: Project): void => {
      p.clips['c'] = {
        id: 'c', kind: 'automation', playlistTrackId: Object.keys(p.playlistTracks)[0]!, start: 0, length: 4, muted: false, target,
        points: [{ id: 'a', time: 0, value: 0.2, tension: 0 }, { id: 'b', time: 4, value: 0.9, tension: 0 }],
      };
      p.clips['n'] = { id: 'n', kind: 'pattern', playlistTrackId: Object.keys(p.playlistTracks)[1]!, start: 0, length: 4, muted: false, patternId: 'pat' };
    };
    const song = (drop: boolean): Float32Array => {
      const p = project('synth', (q, ch) => {
        q.mixer[1]!.slots[0] = slot('autofilter', defaultEffectParams('autofilter'));
        ch.fx = [{ ...slot('autofilter', defaultEffectParams('autofilter')), id: 'fx-ch' }, null, null, null];
        if (drop) delete missing(q, ch)['cutoff'];
        curve(q);
      });
      return render(compileProject(p, { mode: 'song' }));
    };
    expect(same(song(true), song(false))).toBe(true);
  });
});

it('un efecto que esta versión no conoce no impide compilar: pasa el audio limpio', () => {
  const clean = render(compile(project('synth')));
  const withUnknown = render(compile(project('synth', (p) => { p.mixer[1]!.slots[0] = slot('del-futuro' as EffectKind, { x: 1 }); p.mixer[1]!.slots[0]!.mix = 1; })));
  expect(same(withUnknown, clean)).toBe(true);
});
