import { describe, expect, it } from 'vitest';
import type { Clip } from '@orbit/core';
import {
  TAKE_LANE_MIN_H,
  chooseTakePatches,
  classifyOverlap,
  clipsOverlap,
  compactTakeLanePatches,
  heightForTakeLanes,
  laneBand,
  recordedTakeSegments,
  takeLaneCount,
  takeRows,
  takesAfterRemoval,
} from '../src/state/take-stack';

function clip(id: string, start: number, length: number, lane?: number, muted = false): Clip {
  return {
    id,
    kind: 'audio',
    playlistTrackId: 'track',
    start,
    length,
    muted,
    ...(lane === undefined ? null : { lane }),
  };
}

describe('carriles de toma', () => {
  it('sin tomas apiladas todo sigue en un carril', () => {
    expect(takeLaneCount([])).toBe(1);
    expect(takeLaneCount([clip('a', 0, 4)])).toBe(1);
    expect(takeLaneCount([clip('a', 0, 4, 0)])).toBe(1);
  });

  it('cada carril ocupa su franja exacta de la pista', () => {
    expect(laneBand(90, 3, 0)).toEqual({ top: 0, height: 30 });
    expect(laneBand(90, 3, 1)).toEqual({ top: 30, height: 30 });
    expect(laneBand(90, 3, 2)).toEqual({ top: 60, height: 30 });
  });

  it('un carril fuera de rango no se sale de la pista', () => {
    expect(laneBand(60, 2, 9)).toEqual({ top: 30, height: 30 });
    expect(laneBand(60, 2, -1)).toEqual({ top: 0, height: 30 });
    expect(laneBand(0, 0, 0)).toEqual({ top: 0, height: 0 });
  });

  it('el carril más alto manda, aunque falte el del medio', () => {
    expect(takeLaneCount([clip('a', 0, 4, 0), clip('b', 0, 4, 2)])).toBe(3);
  });

  it('un carril negativo o roto no inventa carriles de más', () => {
    expect(takeLaneCount([clip('a', 0, 4, -3), clip('b', 0, 4, 1.9)])).toBe(2);
  });

  it('un clip de patrón o automatización no cuenta como toma', () => {
    const pattern = { ...clip('p', 0, 8, 4), kind: 'pattern' as const };
    expect(takeLaneCount([clip('a', 0, 4, 0), pattern])).toBe(1);
  });
});

describe('alto para las tomas', () => {
  it('una pista baja crece hasta que cada carril es legible', () => {
    expect(heightForTakeLanes(56, 3)).toBe(3 * TAKE_LANE_MIN_H);
    expect(heightForTakeLanes(56, 4)).toBe(4 * TAKE_LANE_MIN_H);
  });

  it('dos carriles crecen lo justo por encima de la pista de fábrica', () => {
    expect(heightForTakeLanes(56, 2)).toBe(2 * TAKE_LANE_MIN_H);
  });

  it('nunca encoge una pista que ya es más alta', () => {
    expect(heightForTakeLanes(160, 2)).toBe(160);
    expect(heightForTakeLanes(30, 1)).toBe(30);
  });

  it('un número de carriles absurdo no produce un alto inválido', () => {
    expect(heightForTakeLanes(56, 0)).toBe(56);
    expect(heightForTakeLanes(56, Number.NaN)).toBe(56);
  });
});

describe('elegir toma', () => {
  const clips = [
    clip('t1', 0, 4, 0, true),
    clip('t2', 0, 4, 1, false),
    clip('t3', 0, 4, 2, true),
    clip('otra', 8, 4, 0, false),
  ];

  it('desmutea la elegida y mutea solo las que pisa', () => {
    expect(chooseTakePatches(clips, 't1')).toEqual([
      { id: 't1', muted: false },
      { id: 't2', muted: true },
    ]);
  });

  it('elegir la que ya suena no emite patches redundantes', () => {
    expect(chooseTakePatches(clips, 't2')).toEqual([]);
  });

  it('no toca un clip que no se pisa', () => {
    const patches = chooseTakePatches(clips, 'otra');
    expect(patches).toEqual([]);
  });

  it('una toma que no existe se distingue de un patch vacío', () => {
    expect(chooseTakePatches(clips, 'fantasma')).toBeNull();
  });

  it('el solape es estricto en los bordes', () => {
    expect(clipsOverlap({ start: 0, length: 4 }, { start: 4, length: 4 })).toBe(false);
    expect(clipsOverlap({ start: 0, length: 4 }, { start: 3.999, length: 4 })).toBe(true);
  });

  it('elegir una toma no mutea un patrón que suena encima', () => {
    const pattern = { ...clip('pat', 0, 4), kind: 'pattern' as const, muted: false };
    expect(chooseTakePatches([clip('t1', 0, 4, 0, true), pattern], 't1')).toEqual([
      { id: 't1', muted: false },
    ]);
  });
});

describe('filas del menú de tomas', () => {
  it('ordena por carril y numera desde 1', () => {
    const rows = takeRows([clip('b', 8, 4, 1), clip('a', 0, 4, 0), clip('c', 0, 4, 2, true)]);
    expect(rows.map((row) => row.clip.id)).toEqual(['a', 'b', 'c']);
    expect(rows.map((row) => row.number)).toEqual([1, 2, 3]);
    expect(rows.map((row) => row.active)).toEqual([true, true, false]);
  });

  it('no lista clips que no son tomas', () => {
    const pattern = { ...clip('p', 0, 4, 0), kind: 'pattern' as const };
    expect(takeRows([pattern, clip('a', 0, 4, 0)]).map((row) => row.clip.id)).toEqual(['a']);
  });
});

describe('partir la toma en las vueltas del loop', () => {
  it('sin loop es una sola pieza', () => {
    expect(recordedTakeSegments(2, 8)).toEqual([{ start: 2, length: 8, offsetBeats: 0 }]);
  });

  it('con loop de 0..8 y 20 beats salen tres piezas', () => {
    expect(recordedTakeSegments(0, 20, { start: 0, end: 8 })).toEqual([
      { start: 0, length: 8, offsetBeats: 0 },
      { start: 0, length: 8, offsetBeats: 8 },
      { start: 0, length: 4, offsetBeats: 16 },
    ]);
  });

  it('empezando dentro de la región, la primera pieza acaba en loop.end', () => {
    expect(recordedTakeSegments(6, 6, { start: 0, end: 8 })).toEqual([
      { start: 6, length: 2, offsetBeats: 0 },
      { start: 0, length: 4, offsetBeats: 2 },
    ]);
  });

  it('empezar fuera de la región no inventa un wrap', () => {
    expect(recordedTakeSegments(12, 4, { start: 0, end: 8 })).toEqual([
      { start: 12, length: 4, offsetBeats: 0 },
    ]);
  });

  it('una región inválida se ignora', () => {
    expect(recordedTakeSegments(1, 4, { start: 8, end: 8 })).toEqual([
      { start: 1, length: 4, offsetBeats: 0 },
    ]);
  });
});

describe('renumerar carriles al borrar una toma', () => {  it('cierra el hueco sin reordenar ni tocar otras pistas', () => {
    const clips = [
      clip('t1', 0, 4, 0),
      clip('t2', 0, 4, 1),
      clip('t3', 0, 4, 2),
      { ...clip('auto', 0, 4), kind: 'automation' as const, lane: 2 },
    ];
    // Borrar t2 deja 0 y 2: el 2 baja a 1.
    expect(compactTakeLanePatches(clips.filter((c) => c.id !== 't2'))).toEqual([
      { id: 't3', lane: 1 },
    ]);
  });

  it('si ya está compacto no emite nada', () => {
    expect(compactTakeLanePatches([clip('t1', 0, 4, 0), clip('t2', 0, 4, 1)])).toEqual([]);
  });
});

describe('classifyOverlap: un solape pequeño ya no es comping', () => {
  const pattern: Clip = { id: 'pat', kind: 'pattern', playlistTrackId: 'track', start: 0, length: 16, muted: false };

  it('0.25 beat contra un clip de 8: continuación en el carril 0, la cabeza se recorta hasta prev.end', () => {
    const d = classifyOverlap({ start: 7.75, end: 15.75 }, [clip('a', 0, 8)], 'cursor');
    expect(d).toEqual({ stack: false, lane: 0, mute: [], headTrim: 0.25, tailLimit: null });
  });

  it('6 de 8 beats en modo cursor: es otra toma — carril nuevo y calla lo que pisa', () => {
    const d = classifyOverlap({ start: 2, end: 10 }, [clip('a', 0, 8)], 'cursor');
    expect(d).toMatchObject({ stack: true, lane: 1, mute: ['a'] });
  });

  it('modo toma: un solape de 0.1 ya apila', () => {
    const d = classifyOverlap({ start: 7.9, end: 12 }, [clip('a', 0, 8), clip('b', 0, 8, 1, true)], 'toma');
    expect(d).toMatchObject({ stack: true, lane: 2, mute: ['a'] });
  });

  it('modo continuar: nunca apila, aunque el solape sea grande; se ajusta al hueco', () => {
    const d = classifyOverlap({ start: 12, end: 22 }, [clip('a', 0, 8), clip('b', 16, 8)], 'continuar');
    expect(d).toEqual({ stack: false, lane: 0, mute: [], headTrim: 0, tailLimit: 16 });
  });

  it('un clip de patrón solapado no se mutea nunca ni cuenta como solape', () => {
    for (const policy of ['toma', 'cursor', 'continuar'] as const) {
      const d = classifyOverlap({ start: 0, end: 8 }, [pattern], policy);
      expect(d).toEqual({ stack: false, lane: 0, mute: [], headTrim: 0, tailLimit: null });
    }
    expect(classifyOverlap({ start: 0, end: 8 }, [pattern, clip('a', 0, 8)], 'toma').mute).toEqual(['a']);
  });

  it('la cabeza se encadena: dos clips por delante que se pisan entre sí', () => {
    const d = classifyOverlap({ start: 6, end: 20 }, [clip('a', 0, 7), clip('b', 6.5, 1)], 'continuar');
    expect(d.headTrim).toBeCloseTo(1.5);
  });

  it('las tomas ya calladas no se vuelven a mutear', () => {
    const d = classifyOverlap({ start: 0, end: 8 }, [clip('a', 0, 8, 0, true), clip('b', 0, 8, 1)], 'toma');
    expect(d.mute).toEqual(['b']);
  });
});

describe('carriles de comping que se entienden (tanda 2)', () => {
  it('takeLaneLabel: «Toma 2 de 3 · Sonando» / «· Callada», nunca «T2»', async () => {
    const { takeLaneLabel } = await import('../src/state/take-stack');
    expect(takeLaneLabel(1, 3, false)).toBe('Toma 2 de 3 · Sonando');
    expect(takeLaneLabel(0, 3, true)).toBe('Toma 1 de 3 · Callada');
    // Con un solo carril no hay comping que explicar.
    expect(takeLaneLabel(0, 1, false)).toBe('Toma');
    // Un carril fuera de rango no inventa «Toma 5 de 3».
    expect(takeLaneLabel(7, 3, false)).toBe('Toma 3 de 3 · Sonando');
  });

  it('takeBadgeText: la insignia sale también en pistas bajas, compacta', async () => {
    const { takeBadgeText } = await import('../src/state/take-stack');
    expect(takeBadgeText(1, 120)).toBeNull();
    expect(takeBadgeText(3, 56)).toBe('3 tomas');
    expect(takeBadgeText(3, 30)).toBe('3');
  });
});

describe('al borrar la toma que suena', () => {
  const take = (id: string, start: number, length: number, lane: number, muted = true): Clip => ({ ...clip(id, start, length, lane), muted });
  const now = (clips: Clip[], ...ids: string[]) => takesAfterRemoval(clips, new Set(ids)).map((c) => c.id);
  const three = [take('a', 0, 8, 0), take('b', 0, 8, 1), take('c', 0, 8, 2, false)];

  it('pasa a sonar la anterior; sin anterior, la siguiente', () => {
    expect(now(three, 'c')).toEqual(['b']);
    expect(now([take('a', 0, 8, 0, false), take('b', 0, 8, 1), take('c', 0, 8, 2)], 'a')).toEqual(['b']);
    expect(now(three, 'b', 'c')).toEqual(['a']);
  });

  it('borrar una callada, o todas, no enciende nada', () => {
    expect(now(three, 'b')).toEqual([]);
    expect(now(three, 'a', 'b', 'c')).toEqual([]);
  });

  it('no enciende otra pista, otro compás, ni nada encima de un audio que ya suena', () => {
    expect(now([{ ...take('a', 0, 8, 0), playlistTrackId: 'otra' }, take('c', 0, 8, 1, false)], 'c')).toEqual([]);
    expect(now([take('a', 8, 8, 0), take('c', 0, 8, 1, false)], 'c')).toEqual([]);
    expect(now([take('a', 0, 8, 0), take('b', 4, 8, 1, false), take('c', 0, 4, 2, false)], 'c')).toEqual([]);
  });

  it('una toma en varios trozos vuelve entera', () => {
    expect(now([take('a1', 0, 4, 0), take('a2', 4, 4, 0), take('c', 0, 8, 1, false)], 'c')).toEqual(['a1', 'a2']);
  });
});
