/**
 * Pilas de tomas y nombres de toma (`state/take-stack.ts`).
 *
 * Las tomas se llamaban por la hora («Toma 15.51.51 Voz») y el clip suelto del
 * compás 109 se rotulaba «Toma 1 de 2 · Sonando» porque se contaban los
 * carriles de la PISTA. Ahora:
 *
 *  1. «Toma X de N» cuenta solo los clips que se solapan (su pila).
 *  2. Las tomas se llaman «Voz · toma N», N por las tomas de su pista.
 *  3. La hora sigue en el archivo y se lee para el tooltip.
 */

import { createEmptyProject, type Clip, type Project } from '@orbit/core';
import { describe, expect, it } from 'vitest';
import { nextTakeNumber, takeClockFromPath, takeLaneLabel, takeName, takeStacks } from '../src/state/take-stack';

function clip(id: string, start: number, length: number, lane = 0, extra: Partial<Clip> = {}): Clip {
  return { id, kind: 'audio', playlistTrackId: 't', start, length, muted: false, sampleId: `s-${id}`, lane, ...extra };
}

describe('takeStacks: «Toma X de N» por pila, no por carril de la pista', () => {
  it('dos tomas apiladas en el compás 9 y una suelta en el 109: la suelta no es «Toma 1 de 2»', () => {
    const stacks = takeStacks([
      clip('a', 32, 8, 0, { muted: true }),
      clip('b', 32, 8, 1),
      clip('c', 432, 8, 0),
    ]);
    expect(stacks.get('c')).toBeUndefined();
    const a = stacks.get('a')!;
    const b = stacks.get('b')!;
    expect([a.lane, a.total, b.lane, b.total]).toEqual([0, 2, 1, 2]);
    expect(a.stackId).toBe(b.stackId);
    expect([a.start, a.end]).toEqual([32, 40]);
    expect(takeLaneLabel(b.lane, b.total, false)).toBe('Toma 2 de 2 · Sonando');
  });

  it('dos pilas distintas en la misma pista tienen ids distintos y cuentan por separado', () => {
    const stacks = takeStacks([
      clip('a', 0, 4, 0), clip('b', 1, 4, 1), clip('c', 2, 4, 2),
      clip('d', 16, 4, 0), clip('e', 16, 4, 1),
    ]);
    expect(stacks.get('a')!.total).toBe(3);
    expect(stacks.get('d')!.total).toBe(2);
    expect(stacks.get('a')!.stackId).not.toBe(stacks.get('d')!.stackId);
  });

  it('tocarse en el borde no es apilar; un patrón tampoco cuenta', () => {
    const stacks = takeStacks([
      clip('a', 0, 4), clip('b', 4, 4, 1),
      { id: 'p', kind: 'pattern', playlistTrackId: 't', start: 0, length: 8, muted: false, patternId: 'x' } as Clip,
    ]);
    expect(stacks.size).toBe(0);
  });
});

function withTakes(names: string[]): Project {
  const p = createEmptyProject('Tomas');
  names.forEach((name, i) => {
    const id = `s${i}`;
    p.samples[id] = { id, name, path: `recording:Toma 15.51.5${i} Voz h${i}.wav`, hash: `h${i}`, duration: 1 };
    p.clips[`c${i}`] = { id: `c${i}`, kind: 'audio', playlistTrackId: 'voz', start: i * 4, length: 4, muted: false, sampleId: id };
  });
  return p;
}

describe('nombres de toma: «Voz · toma N»', () => {
  it('N = tomas de la pista + 1; un sample partido por el loop es UNA toma', () => {
    const p = withTakes(['Voz · toma 1', 'Voz · toma 2']);
    p.clips['loop'] = { id: 'loop', kind: 'audio', playlistTrackId: 'voz', start: 20, length: 4, muted: true, sampleId: 's1', lane: 1 };
    expect(nextTakeNumber(p, 'voz')).toBe(3);
    expect(takeName('Voz', 3)).toBe('Voz · toma 3');
    expect(nextTakeNumber(p, 'otra')).toBe(1);
  });

  it('tras borrar la toma 2 de 3, la siguiente es la 4 (no otra «toma 3»)', () => {
    const p = withTakes(['Voz · toma 1', 'Voz · toma 3']);
    expect(nextTakeNumber(p, 'voz')).toBe(4);
  });

  it('un audio importado (no grabado) no cuenta como toma', () => {
    const p = withTakes(['Voz · toma 1']);
    p.samples['beat'] = { id: 'beat', name: 'beat.wav', path: 'C:/beats/beat.wav', hash: 'b', duration: 9 };
    p.clips['b'] = { id: 'b', kind: 'audio', playlistTrackId: 'voz', start: 40, length: 4, muted: false, sampleId: 'beat' };
    expect(nextTakeNumber(p, 'voz')).toBe(2);
  });

  it('sin nombre de pista, la base es «Toma»', () => {
    expect(takeName('  ', 1)).toBe('Toma · toma 1');
  });

  it('la hora sale del archivo para el tooltip', () => {
    expect(takeClockFromPath('recording:Toma 15.51.51 Voz 0a1b.wav')).toBe('15:51:51');
    expect(takeClockFromPath('recording:Toma recuperada 09.02.03 Voz 0a1b.wav')).toBe('09:02:03');
    expect(takeClockFromPath('C:\\grab\\Toma 10.11.12 abc.wav')).toBe('10:11:12');
    expect(takeClockFromPath('recording:beat.wav')).toBeNull();
  });
});
