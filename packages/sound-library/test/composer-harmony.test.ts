/**
 * Armonía del compositor: préstamos con función, ninguna tríada rota y voces
 * que se mueven poco.
 */
import { describe, expect, it } from 'vitest';
import { SCALES } from '@orbit/core';
import { buildHarmony, chordAtBeat, harmonyScale, loopFits, scaleUnder, sectionHarmony, voiceLead, type HarmonyTaste } from '../src/composer/harmony';
import { createRng } from '../src/composer/rng';

const MINOR = SCALES['Menor natural']!;
const ALL: HarmonyTaste = { dominant: 1, turnaround: 1, sevenths: 0, ninths: 0 };
const PLAIN: HarmonyTaste = { dominant: 0, turnaround: 0, sevenths: 0, ninths: 0 };

describe('armonía', () => {
  it('el v que vuelve a la tónica toma la sensible, y el que no, no', () => {
    const h = buildHarmony(MINOR, [0, 5, 3, 4], { ...ALL, turnaround: 0 }, createRng(1), false);
    expect(h.chords.at(-1)).toMatchObject({ degree: 4, color: 'mayor', tones: [7, 11, 14] });
    expect(scaleUnder(MINOR, h.chords.at(-1)!)).toContain(11);
    const away = buildHarmony(MINOR, [0, 4, 5, 3], { ...ALL, turnaround: 0 }, createRng(1), false);
    expect(away.chords[1]).not.toHaveProperty('color');
  });

  it('el ii° de una escala menor se toca como napolitano y pasa a ser estable', () => {
    const h = buildHarmony(MINOR, [0, 1, 0, 1], PLAIN, createRng(1), false);
    expect(h.chords[1]).toMatchObject({ color: 'b2', tones: [1, 5, 8] });
  });

  it('el giro entra en el último medio compás y solo si el bucle vuelve a la tónica', () => {
    const h = buildHarmony(MINOR, [0, 0, 5, 5], ALL, createRng(1), false);
    expect(chordAtBeat(h, 13.75).degree).toBe(5);
    expect(chordAtBeat(h, 14)).toMatchObject({ degree: 4, beat: 2, color: 'mayor' });
    expect(chordAtBeat(h, 16).degree).toBe(0); // el bucle da la vuelta
    expect(buildHarmony(MINOR, [5, 5, 0, 0], ALL, createRng(1), false).chords).toHaveLength(4);
  });

  it('la progresión que pide el usuario se toca tal cual', () => {
    const h = buildHarmony(MINOR, [0, 1, 3, 4], ALL, createRng(1), true);
    expect(h.chords.map((c) => c.color)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('un bucle con una tríada rota no cabe en la escala', () => {
    expect(loopFits(MINOR, [0, 5, 3, 4])).toBe(true);
    expect(loopFits(SCALES['Menor armónica']!, [0, 5, 2, 6])).toBe(false);
  });

  it('en blues y pentatónicas los acordes salen del modo de siete notas: el iv es el iv, no la b5', () => {
    const blues = SCALES['Blues']!;
    const h = buildHarmony(blues, [3, 3, 0, 0], PLAIN, createRng(1), false);
    expect(h.chords.map((c) => c.tones)).toEqual([[5, 8, 12], [5, 8, 12], [0, 3, 7], [0, 3, 7]]);
    // Un bucle que en menor sonaría roto tampoco cabe en blues: antes se daba por bueno sin mirarlo.
    expect(loopFits(blues, [0, 1, 0, 1])).toBe(loopFits(MINOR, [0, 1, 0, 1]));
    expect(harmonyScale(SCALES['Pent. mayor']!)).toEqual(SCALES['Mayor']!);
    for (const s of ['Dórico', 'Frigio', 'Menor armónica']) expect(harmonyScale(SCALES[s]!)).toBe(SCALES[s]);
  });

  it('el Final acaba en la tónica aunque el bucle pida otra vuelta; las demás secciones no se tocan', () => {
    const h = buildHarmony(MINOR, [5, 6, 0, 4], PLAIN, createRng(1), false);
    expect(sectionHarmony(h, MINOR, 'hook', 8)).toBe(h);
    const end = sectionHarmony(h, MINOR, 'outro', 4);
    expect(end.chords.map((c) => c.degree)).toEqual([5, 6, 0, 0]);
    // También si el bucle no pasa nunca por la tónica.
    expect(sectionHarmony(buildHarmony(MINOR, [5, 6], PLAIN, createRng(1), false), MINOR, 'outro', 4).chords.at(-1)).toMatchObject({ bar: 3, degree: 0, tones: [0, 3, 7] });
  });

  it('las voces se mueven poco de un acorde al siguiente', () => {
    const chords = [[0, 3, 7], [8, 12, 15], [3, 7, 10], [10, 14, 17]];
    let prev = voiceLead(null, chords[0]!, 0, 60);
    for (const c of [...chords.slice(1), chords[0]!]) {
      const next = voiceLead(prev, c, 0, 60);
      const move = next.reduce((s, k) => s + Math.min(...prev.map((p) => Math.abs(p - k))), 0) / next.length;
      expect(move).toBeLessThanOrEqual(2);
      expect(new Set(next.map((k) => k % 12))).toEqual(new Set(c.map((t) => t % 12)));
      prev = next;
    }
  });
});
