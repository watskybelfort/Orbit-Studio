/**
 * La mezcla de fábrica, oída (PLG-03): qué queda del sonido al poner un efecto.
 *
 * La regla vive en `core` (`model/effect-mix.ts`) y allí se prueba qué número
 * sale. Aquí, que ese número hace lo que promete en el motor: sobre una caja, la
 * caja sigue delante; en un retorno, lo que se suma es solo el efecto.
 */

import { describe, expect, it } from 'vitest';
import {
  addSendCommand,
  applyCommand,
  createEmptyProject,
  defaultEffectParams,
  effectMixAt,
  type EffectKind,
  type Project,
} from '@orbit/core';
import { compileProject } from '../src/compile';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';

const SR = 48000;
const SOUND = 1;
const RETURN = 8;

/** Una caja sintética: un golpe de ruido que cae en 40 ms, cada medio segundo. */
const snare = (() => {
  const x = new Float32Array(3 * SR);
  let seed = 1;
  for (let i = 0; i < x.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    x[i] = (seed / 2 ** 31 - 1) * 0.6 * Math.exp(-(i % (SR / 2)) / SR / 0.04);
  }
  return x;
})();

/** Tres segundos de la caja en la pista 1, con el proyecto tal como está. */
function play(project: Project): Float32Array {
  const compiled = compileProject(project, { mode: 'pattern', patternId: project.patternOrder[0]! });
  compiled.lengthBeats = 64;
  compiled.audioClips = [{ start: 0, length: 60, sampleId: 's', offset: 0, gain: 1, mixerTrack: SOUND, stretch: false }];
  const core = new KernelCore(SR);
  core.handleMessage({ type: 'loadSample', sampleId: 's', left: snare, right: snare.slice(), sampleRate: SR });
  core.handleMessage({ type: 'snapshot', project: compiled });
  core.handleMessage({ type: 'play', fromBeat: 0 });
  const out = new Float32Array(Math.floor(snare.length / MAX_BLOCK) * MAX_BLOCK);
  const l = new Float32Array(MAX_BLOCK);
  const r = new Float32Array(MAX_BLOCK);
  for (let at = 0; at < out.length; at += MAX_BLOCK) {
    core.process(l, r, MAX_BLOCK);
    out.set(l, at);
  }
  core.dispose();
  return out;
}

/** Pone el efecto como lo pone la interfaz: con la mezcla que diga la regla. */
function insert(project: Project, trackIndex: number, kind: EffectKind): void {
  const mix = effectMixAt(project, { chain: 'insert', trackIndex }, kind);
  applyCommand(project, {
    type: 'setEffect', trackIndex, slotIndex: 0, slot: { id: 'fx', kind, enabled: true, mix, params: defaultEffectParams(kind) },
  });
}

const dot = (a: Float32Array, b: Float32Array): number => a.reduce((sum, v, i) => sum + v * b[i]!, 0);
const correlation = (a: Float32Array, b: Float32Array): number => dot(a, b) / Math.sqrt(dot(a, a) * dot(b, b));
const levelDb = (a: Float32Array, b: Float32Array): number => 10 * Math.log10(dot(a, a) / dot(b, b));

const dry = play(createEmptyProject());

describe('poner un efecto sobre un sonido no lo hace desaparecer', () => {
  it.each(['reverb', 'convolver', 'delay'] as const)('%s: baja 2,5 dB como mucho y sigue siendo la misma caja', (kind) => {
    const project = createEmptyProject();
    insert(project, SOUND, kind);
    const wet = play(project);
    expect(levelDb(wet, dry)).toBeGreaterThan(-2.5);
    expect(levelDb(wet, dry)).toBeLessThan(0);
    expect(correlation(wet, dry)).toBeGreaterThan(0.9);
  });
});

describe('en un retorno suena solo el efecto', () => {
  it.each(['antes', 'después'] as const)('con la reverb puesta %s que el envío', (order) => {
    const project = createEmptyProject();
    if (order === 'antes') insert(project, RETURN, 'reverb');
    applyCommand(project, addSendCommand(project, SOUND, RETURN));
    if (order === 'después') insert(project, RETURN, 'reverb');
    const total = play(project);
    // La caja suena en su pista; lo que añade el retorno no puede traerla otra vez.
    const added = total.map((v, i) => v - dry[i]!);
    expect(levelDb(added, dry)).toBeGreaterThan(-20);
    expect(Math.abs(correlation(added, dry))).toBeLessThan(0.05);
  });
});
