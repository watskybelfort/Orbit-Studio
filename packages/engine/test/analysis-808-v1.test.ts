/**
 * V24-08: la tónica de un bucle de solo 808, de Sol0 a Fa1 y con notas de negra,
 * corchea y semicorchea a 140. Por debajo de 30 Hz no acertaba casi nunca: el
 * análisis empezaba a mirar ahí. De esa lectura salen la tonalidad del tema y la
 * del Autotune.
 *
 * Límite conocido: la semicorchea bajo 30 Hz dura menos de tres ciclos y todo lo
 * que se puede medir de ella lleva dentro el ataque, que nace agudo.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyCommand, createChannel, createEmptyProject, newId, type Channel } from '@orbit/core';
import { compileProject } from '../src/compile';
import { renderProject } from '../src/render/offline';
import { analyzeStereo } from '../src/analysis/index';

const RATE = 44100;
type Samples = Map<string, { left: Float32Array; right: Float32Array; rate: number }>;

/** La tónica que se lee en cuatro compases de 808, una nota por negra. */
function rootOf(channel: Channel, key: number, duration: number, samples?: Samples): number | undefined {
  const project = createEmptyProject();
  project.tempo = 140;
  const patternId = project.patternOrder[0]!;
  applyCommand(project, { type: 'addChannel', channel });
  const notes = Array.from({ length: 16 }, (_, start) => ({ id: newId(), start, duration, key, velocity: 0.8, pan: 0, slide: false }));
  applyCommand(project, { type: 'addNotes', patternId, channelId: channel.id, notes });
  const { left, right } = renderProject(compileProject(project, { mode: 'pattern', patternId }), {
    sampleRate: RATE,
    tailSeconds: 0.2,
    endBeat: 16,
    samples,
  });
  return analyzeStereo(left, right, RATE).key?.root;
}

/** Sol0, Sol#0, La0 y La#0, por debajo de 30 Hz; Si0, Do1, Re1 y Fa1, por encima. */
const LOW = [19, 20, 21, 22];
const HIGH = [23, 24, 26, 29];
const hits = (keys: number[], duration: number): number =>
  keys.filter((key) => rootOf(createChannel('sub808', 0, '808'), key, duration) === key % 12).length;

// Cada caso son siete segundos de motor y un análisis entero: hasta 8 por test.
const TIMEOUT = 30_000;

describe('V24-08: la tónica de un 808', () => {
  it.each([
    ['negra', 1],
    ['corchea', 0.5],
  ])('%s: las ocho, también bajo 30 Hz', { timeout: TIMEOUT }, (_name, duration) => {
    expect(hits(LOW, duration)).toBe(4);
    expect(hits(HIGH, duration)).toBe(4);
  });

  it('semicorchea: 5 de 8 como poco (eran 2)', { timeout: TIMEOUT }, () => {
    expect(hits(HIGH, 0.25)).toBeGreaterThanOrEqual(3);
    expect(hits([...LOW, ...HIGH], 0.25)).toBeGreaterThanOrEqual(5);
  });

  it('un 808 grabado tocado en La0 (27,5 Hz): La, no otra', { timeout: TIMEOUT }, () => {
    for (const file of ['808-C-long', '808-C-sucio', '808-C-hard']) {
      const bytes = readFileSync(new URL(`../../sound-library/factory/808s/${file}.wav`, import.meta.url));
      const at = bytes.indexOf('data', 12, 'ascii') + 8;
      const pcm = Float32Array.from({ length: (bytes.length - at) >> 1 }, (_, i) => bytes.readInt16LE(at + 2 * i) / 32768);
      const channel = createChannel('sampler', 0, file);
      channel.sampleId = file;
      const samples: Samples = new Map([[file, { left: pcm, right: pcm, rate: RATE }]]);
      expect(rootOf(channel, 57, 0.5, samples), file).toBe(9);
    }
  });
});
