/** El slide que se exporta en el .mid y el que se dibuja son el que suena (PRO-03). */

import { describe, expect, it } from 'vitest';
import { createChannel, createEmptyProject, encodeMidi, keyNearMiddle, newId, slideShape, type InstrumentKind, type Note } from '../src';

/** Los pitch bend de la primera pista de notas: [tick, valor de 14 bits]. */
function bends(bytes: Uint8Array): [number, number][] {
  const out: [number, number][] = [];
  let at = 14;
  while (at < bytes.length) {
    const len = new DataView(bytes.buffer, bytes.byteOffset).getUint32(at + 4);
    let i = at + 8;
    const end = i + len;
    let tick = 0;
    while (i < end) {
      let d = 0;
      do d = (d << 7) | (bytes[i]! & 0x7f);
      while (bytes[i++]! & 0x80);
      tick += d;
      const status = bytes[i++]!;
      if (status === 0xff) i += 2 + bytes[i + 1]!;
      else {
        if ((status & 0xf0) === 0xe0) out.push([tick, bytes[i]! | (bytes[i + 1]! << 7)]);
        i += 2;
      }
    }
    at = end;
  }
  return out;
}

function song(kind: InstrumentKind, params: Record<string, number>, first = 1): Uint8Array {
  const project = createEmptyProject();
  project.tempo = 120;
  const channel = createChannel(kind, 0);
  Object.assign(channel.params, params);
  channel.sampleId = 's';
  project.samples['s'] = { id: 's', name: 's', path: 'factory:s', hash: 's', duration: 2 };
  project.channels[channel.id] = channel;
  project.channelOrder.push(channel.id);
  const n = (start: number, duration: number, key: number, slide: boolean): Note => ({ id: newId(), start, duration, key, velocity: 1, pan: 0, slide }) as Note;
  const patternId = project.patternOrder[0]!;
  project.patterns[patternId]!.notes[channel.id] = [n(0, first, 60, false), n(1, 1, 67, true)];
  return encodeMidi(project, { mode: 'pattern', patternId });
}

describe('el slide en el .mid', () => {
  it.each([
    ['sampler', {}],
    ['sub808', { slideLen: 1 }],
  ] as [InstrumentKind, Record<string, number>][])('%s: dura lo que su nota, con la curva del motor, y aterriza exacto', (kind, params) => {
    const ramp = bends(song(kind, params)).filter(([t, v]) => t >= 96 && v !== 8192);
    // De 1 a 2 beats (96 ticks); el rango declarado es de 7 semitonos.
    const semis = ramp.map(([t, v]) => [t - 96, ((v - 8192) / 8192) * 7] as const);
    for (const [t, s] of semis) expect(s).toBeCloseTo(7 * slideShape(t / 96), 2);
    expect(semis.at(-1)![0]).toBeGreaterThan(85);
    expect(semis.at(-1)![1]).toBeCloseTo(7, 2);
  });

  it('Orbit Sub de fábrica, y con el glide corto, sigue como estaba', () => {
    const last = bends(song('sub808', { glide: 0.01 })).filter(([t, v]) => t >= 96 && v !== 8192).at(-1)!;
    expect(last[0] - 96).toBeLessThan(20);
  });

  it('un sample que suena entero se puede agarrar después de su nota; si no, la slide es una nota nueva', () => {
    expect(bends(song('sampler', { oneShot: 1 }, 0.25)).length).toBeGreaterThan(10);
    expect(bends(song('sampler', {}, 0.25))).toEqual([]);
  });
});

it('la nota más cercana al do central', () => {
  expect([0, 5, 6, 7, 11, 24, 29, 72].map(keyNearMiddle)).toEqual([60, 65, 54, 55, 59, 60, 65, 60]);
});
