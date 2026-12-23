/** Un paso de un 808 nuevo sale en la tónica; en todo lo demás, donde salía. */

import { describe, expect, it } from 'vitest';
import { createChannel, createEmptyProject, createPattern, type Channel, type InstrumentKind, type Note, type Project } from '@orbit/core';
import { stepKey } from '../src/editors/rack/step-key';

const note = (key: number, start: number, duration = 0.25): Note => ({ id: `${key}-${start}`, start, duration, key, velocity: 0.8, pan: 0, slide: false });

function project(root?: number): Project {
  const p = createEmptyProject('t');
  if (root !== undefined) p.key = { root, scale: 'Menor natural', source: 'manual', confidence: 1 };
  return p;
}

function add(p: Project, kind: InstrumentKind, patch: Partial<Channel> = {}): Channel {
  const channel = { ...createChannel(kind, 0), ...patch };
  p.channels[channel.id] = channel;
  p.channelOrder.push(channel.id);
  return channel;
}

/** Un sampler con este audio, con las perillas con las que entra un 808. */
function sampler(p: Project, name: string, path: string, params: Record<string, number>): Channel {
  p.samples['s'] = { id: 's', name, path, hash: 'h', duration: 1 };
  return add(p, 'sampler', { sampleId: 's', params: { ...createChannel('sampler', 0).params, ...params } });
}

describe('stepKey', () => {
  it('el 808 nuevo escribe la tónica, en la octava del do central', () => {
    const p = project(5);
    expect(stepKey(p, add(p, 'sub808'))).toBe(65);
    p.key!.root = 9;
    expect(stepKey(p, add(p, 'sub808'))).toBe(57);
    expect(stepKey(p, add(p, 'prisma', { prismaPreset: 'bass/808-altavoz' }))).toBe(57);
  });

  it('sin tonalidad, y en lo que no es un 808, donde siempre', () => {
    const none = project();
    expect(stepKey(none, add(none, 'sub808'))).toBe(60);
    const p = project(5);
    expect(stepKey(p, add(p, 'drums'))).toBe(36);
    expect(stepKey(p, add(p, 'synth'))).toBe(60);
    expect(stepKey(p, add(p, 'prisma'))).toBe(60);
    expect(stepKey(p, sampler(p, 'Kick C', 'factory:kicks/k.wav', {}))).toBe(60);
  });

  it('un 808 grabado, solo si se sabe su nota y sigue la tecla', () => {
    const p = project(5);
    expect(stepKey(p, sampler(p, '808 C long', 'factory:808s/808-C-long.wav', { voiceMode: 1 }))).toBe(65);
    expect(stepKey(p, sampler(p, 'mi 808', 'C:/x.wav', { voiceMode: 1, root: 63 }))).toBe(65);
    expect(stepKey(p, sampler(p, '808 C', 'C:/x.wav', { voiceMode: 1 }))).toBe(65);
    expect(stepKey(p, sampler(p, 'mi 808', 'C:/x.wav', { voiceMode: 1 }))).toBe(60);
    expect(stepKey(p, sampler(p, '808 C', 'C:/x.wav', { voiceMode: 1, keytrack: 0 }))).toBe(60);
  });

  it('el que ya se usaba sigue en su nota', () => {
    const p = project(5);
    const channel = add(p, 'sub808');
    const pattern = createPattern(0);
    p.patterns[pattern.id] = pattern;
    pattern.notes[channel.id] = [note(60, 0), note(60, 1), note(67, 2)];
    expect(stepKey(p, channel)).toBe(60);
    pattern.notes[channel.id] = [note(53, 0, 2)];
    expect(stepKey(p, channel)).toBe(60);
    pattern.notes[channel.id] = [];
    expect(stepKey(p, channel)).toBe(65);
  });
});
