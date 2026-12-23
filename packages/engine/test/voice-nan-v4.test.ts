/**
 * Una voz que da algo que no es un número no calla la mezcla (V4 §8.2).
 *
 * Los efectos y el ecualizador de la pista ya se defendían (`FxSlot.recover`). Una voz de la casa, no: un sample con un NaN
 * dentro, o un parámetro roto en el archivo, dejaba la pista muda hasta el final del bloque… y todo lo que tuviera memoria
 * detrás, para siempre.
 */

import { describe, expect, it } from 'vitest';
import {
  INSTRUMENT_PARAMS, completeInstrumentParams, createChannel, createEmptyProject, createPattern, type InstrumentKind, type Project,
} from '@orbit/core';
import { compileProject } from '../src/compile';
import { renderProject } from '../src/render/offline';

const SR = 44100;

function project(kinds: InstrumentKind[]): Project {
  const p = createEmptyProject();
  const pat = createPattern(1, 'P');
  pat.id = 'pat';
  pat.length = 4;
  p.patterns = { pat };
  p.patternOrder = ['pat'];
  kinds.forEach((kind, i) => {
    const ch = createChannel(kind, i, kind);
    ch.id = `c${i}`;
    ch.mixerTrack = 1;
    ch.sampleId = 's';
    p.channels[ch.id] = ch;
    p.channelOrder.push(ch.id);
    pat.notes[ch.id] = [0, 1, 2, 3].map((start) => ({ id: `${i}-${start}`, start, duration: 0.9, key: 57, velocity: 0.8, pan: 0, slide: false }));
  });
  p.channelOrder = kinds.map((_, i) => `c${i}`);
  return p;
}
const rms = (x: Float32Array): number => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);

it('un sample con un NaN corta su voz, y lo demás sigue sonando', () => {
  const left = Float32Array.from({ length: SR }, (_, i) => 0.3 * Math.sin(i * 0.05));
  left[3000] = NaN;
  const samples = new Map([['s', { left, right: left, rate: SR }]]);
  const both = renderProject(compileProject(project(['sampler', 'synth']), { mode: 'pattern', patternId: 'pat' }), { sampleRate: SR, samples });
  const alone = renderProject(compileProject(project(['synth']), { mode: 'pattern', patternId: 'pat' }), { sampleRate: SR, samples });
  expect(both.left.every(Number.isFinite) && both.right.every(Number.isFinite)).toBe(true);
  // El último golpe del sinte, con el sampler ya muerto en su bloque.
  const tail = Math.floor(((60 / 140) * 2) * SR); // los dos últimos beats
  expect(rms(both.left.subarray(tail, tail * 2))).toBeGreaterThan(rms(alone.left.subarray(tail, tail * 2)) * 0.9);
});

describe('un parámetro roto en el archivo vale lo de fábrica', () => {
  it.each(Object.keys(INSTRUMENT_PARAMS) as InstrumentKind[])('%s', (kind) => {
    const broken = Object.fromEntries(INSTRUMENT_PARAMS[kind].map((s, i) => [s.key, i % 2 ? NaN : ('x' as unknown as number)]));
    expect(completeInstrumentParams(kind, broken)).toEqual(completeInstrumentParams(kind, {}));
  });

  it('y un selector, la opción más cercana; lo que está fuera del rango de una perilla se respeta', () => {
    expect(completeInstrumentParams('synth', { wave: 1.4, cutoff: 21000 })).toMatchObject({ wave: 1, cutoff: 21000 });
  });
});
