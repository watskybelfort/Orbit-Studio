/**
 * Los stems suman la mezcla. Pasando cada uno solo por el limitador del Master, un reggaetón perdía el balance (la resta
 * contra la mezcla quedaba a −5 dB), y un canal de Prisma sonaba distinto según lo que tocaran los demás.
 */

import { applyCommand, createChannel, createEmptyProject, defaultEffectParams, freshEffectParams, type Note, type Project } from '@orbit/core';
import { describe, expect, it } from 'vitest';
import { compileProject } from '../src/compile';
import type { CompiledProject } from '../src/protocol';
import { renderChannelStems, renderProject, renderStems, withoutMasterDynamics, type RenderOptions } from '../src/render/offline';
import { openCorpus } from './golden/corpus';

/** Lo que queda al restarle los stems a la mezcla, en dB. */
function rest(mix: Float32Array, stems: Float32Array[]): number {
  let left = 0;
  let all = 0;
  for (let i = 0; i < mix.length; i++) {
    let sum = 0;
    for (const s of stems) sum += s[i] ?? 0;
    left += (mix[i]! - sum) ** 2;
    all += mix[i]! ** 2;
  }
  return 10 * Math.log10(left / all + 1e-30);
}
const tracksOf = (c: CompiledProject): number[] => [...new Set(c.channels.map((ch) => ch.mixerTrack))];

describe('los stems suman la mezcla de antes de la dinámica del Master', () => {
  it.each(['genero-trap', 'genero-reggaeton', 'genero-techno'])('%s', (name) => {
    const { project, samples } = openCorpus(name);
    const compiled = compileProject(project, { mode: 'song' });
    const opts: RenderOptions = { samples, sampleRate: 22050, startBeat: 32, endBeat: 40, tailSeconds: 0.5 };
    const mix = renderProject(withoutMasterDynamics(compiled), opts);
    const { results, errors } = renderStems(compiled, tracksOf(compiled), opts);
    expect(errors.size).toBe(0);
    expect(rest(mix.left, [...results.values()].map((r) => r.left))).toBeLessThan(-60);
  }, 60_000);
});

/** Dos Prisma en el Máster, con limitador y ensanchador en él. */
function duo(): Project {
  const p = createEmptyProject('Dúo');
  const patternId = p.patternOrder[0]!;
  ['Uno', 'Dos'].forEach((name, i) => {
    const ch = createChannel('prisma', i, name);
    ch.mixerTrack = 0;
    applyCommand(p, { type: 'addChannel', channel: ch });
    const notes: Note[] = [0, 0.75, 1.5, 2.25].map((start) => ({ id: `${name}${start}`, start: start + i * 0.25, duration: 0.6, key: 48 + i * 7, velocity: 0.9, pan: 0, slide: false }));
    applyCommand(p, { type: 'addNotes', patternId, channelId: ch.id, notes });
  });
  p.mixer[0]!.slots[0] = { id: 'ancho', kind: 'stereo', enabled: true, mix: 1, params: defaultEffectParams('stereo') };
  p.mixer[0]!.slots[1] = { id: 'lim', kind: 'limiter', enabled: true, mix: 1, params: { ...freshEffectParams('limiter'), gain: 9 } };
  return p;
}
const play = (p: Project): CompiledProject => compileProject(p, { mode: 'pattern', patternId: p.patternOrder[0]! });
const OPTS: RenderOptions = { sampleRate: 22050, tailSeconds: 0.3 };

describe('por canal', () => {
  it('dos Prisma en el Máster también suman', () => {
    const c = play(duo());
    const mix = renderProject(withoutMasterDynamics(c), OPTS);
    const { results } = renderChannelStems(c, [0, 1], OPTS);
    expect(rest(mix.left, [...results.values()].map((r) => r.left))).toBeLessThan(-60);
  });

  it('solo se quita la dinámica del Máster: su color y la de las pistas se quedan', () => {
    const p = duo();
    p.mixer[3]!.slots[0] = { id: 'comp', kind: 'compressor', enabled: true, mix: 1, params: defaultEffectParams('compressor') };
    const c = play(p);
    const flat = withoutMasterDynamics(c);
    expect(flat.mixer[0]!.slots.filter((s) => s !== null).map((s) => [s.kind, s.enabled])).toEqual([['stereo', true], ['limiter', false]]);
    expect(flat.mixer[3]).toBe(c.mixer[3]);
    // La mezcla sigue con su limitador, y sin dinámica no se copia nada.
    expect(c.mixer[0]!.slots[1]!.enabled).toBe(true);
    expect(withoutMasterDynamics(flat)).toBe(flat);
  });
});
