/**
 * C-12 (crítico externo): el Piano Roll para batería. Con Orbit Drums o un
 * one-shot salía un teclado Do0–Do9 sin nombres y un patrón de un compás en
 * 140 de 2600 px. La regla de los carriles y del zoom inicial vive en
 * `drum-lanes.ts`; el cableado se mira sobre el texto del componente.
 */

import { describe, expect, it } from 'vitest';
import { DRUM_MAP } from '@orbit/core';
import {
  clampRowDelta,
  drumLanes,
  fitPatternZoom,
  ghostVisible,
  keyByRows,
  keySpace,
  pianoRows,
  rowIndex,
} from '../src/editors/pianoroll/drum-lanes';
import { readSource } from './read-source';

describe('drumLanes', () => {
  it('Orbit Drums: una fila con nombre por pieza del kit, de agudo a grave', () => {
    const lanes = drumLanes('drums', 'Drums', true, [])!;
    expect(lanes.map((l) => l.key)).toEqual(Object.keys(DRUM_MAP).map(Number).sort((a, b) => b - a));
    const kick = lanes.find((l) => l.key === 36)!;
    expect(kick.label).toMatch(/Bombo|Kick/);
    expect(lanes.at(-1)!.key).toBe(36);
  });

  it('una nota fuera del mapa tiene carril (suena a bombo) y no se pierde', () => {
    const lanes = drumLanes('drums', 'Drums', true, [60])!;
    const extra = lanes.find((l) => l.key === 60)!;
    expect(extra.label).toMatch(/Bombo|Kick/);
  });

  it('un one-shot de batería: un carril con el nombre del canal', () => {
    expect(drumLanes('sampler', 'Kick', true, [60, 60])).toEqual([{ key: 60, label: 'Kick' }]);
    expect(drumLanes('sampler', 'Kick', true, [])).toEqual([{ key: 60, label: 'Kick' }]);
  });

  it('un one-shot con notas en otras teclas: un carril más por tecla', () => {
    const lanes = drumLanes('sampler', 'Hat', true, [60, 62])!;
    expect(lanes.map((l) => l.key)).toEqual([62, 60]);
    expect(lanes[1]!.label).toBe('Hat');
    expect(lanes[0]!.label).toContain('Hat ·');
  });

  it('lo melódico sigue con teclado', () => {
    expect(drumLanes('sampler', 'Piano', false, [60])).toBeNull();
    expect(drumLanes('sub808', '808', false, [36])).toBeNull();
    expect(drumLanes('synth', 'Lead', false, [])).toBeNull();
  });
});

describe('mover por filas', () => {
  const rows = [49, 46, 42, 39, 38, 36];
  const rowOf = rowIndex(rows);

  it('una fila abajo es la pieza de al lado, aunque su tecla esté lejos', () => {
    expect(keyByRows(rows, rowOf, 42, 1)).toBe(39);
    expect(keyByRows(rows, rowOf, 46, -1)).toBe(49);
  });

  it('el grupo se frena en bloque en los bordes', () => {
    expect(clampRowDelta(rowOf, rows.length, [38, 36], 3)).toBe(0);
    expect(clampRowDelta(rowOf, rows.length, [46, 42], -5)).toBe(-1);
  });

  it('en el teclado de siempre, una fila es un semitono', () => {
    const piano = pianoRows(120);
    const pr = rowIndex(piano);
    expect(piano[0]).toBe(119);
    expect(keyByRows(piano, pr, 60, -1)).toBe(61);
    expect(clampRowDelta(pr, piano.length, [118, 60], -5)).toBe(-1);
  });
});

describe('fitPatternZoom', () => {
  it('un compás en una vista de 2600 px se acerca hasta llenarla (con tope)', () => {
    expect(fitPatternZoom(4, 2600, 35, 12, 320)).toBe(320);
    expect(fitPatternZoom(16, 2600, 35, 12, 320)).toBeCloseTo(2600 / (16 * 1.04), 9);
  });

  it('si el patrón ya ocupa media vista o más, no se toca', () => {
    expect(fitPatternZoom(4, 400, 60, 12, 320)).toBeNull();
    expect(fitPatternZoom(64, 1200, 35, 12, 320)).toBeNull();
  });

  it('nunca aleja', () => {
    expect(fitPatternZoom(4, 1000, 300, 12, 320)).toBeNull();
  });
});

describe('PianoRoll.tsx cablea los carriles', () => {
  const src = readSource('editors/pianoroll/PianoRoll.tsx');

  it('decide por drumLanes con la familia del rack y deja volver al teclado', () => {
    expect(src).toContain('drumLanes(channel.kind, channel.name, isDrumFamily');
    expect(src).toContain('family = channel && channelFamily(channel, channel.sampleId ? project.samples[channel.sampleId] : undefined)');
    expect(src).toContain("isDrumFamily = family === 'drums'");
    expect(src).toContain("tr('Carriles', 'Lanes')");
  });

  it('el arrastre vertical va por filas y en carriles no estampa acordes', () => {
    expect(src).toContain('clampRowDelta(rowOf, rows.length, keysNow, yToRow(y) - yToRow(d.startY))');
    expect(src).toContain('const chordDef = drumView ? undefined : CHORDS[chordIdx];');
  });

  it('ajusta el zoom y coloca la vista al cambiar de proyecto, de patrón, de canal o de carriles a teclado', () => {
    const place = src.slice(src.indexOf('const placeView = useCallback('), src.indexOf('}, [placeView, project.id, place, drumView]);'));
    expect(place).toContain('fitPatternZoom(v.beats,');
    expect(place).toContain('openingScroll(v.notes, roll, {');
    expect(place).toMatch(/useLayoutEffect\(\(\) => \{\s*placeView\(\);\s*$/);
  });
});

/**
 * C-12, segunda ronda: en el Piano Roll del 808 las ghost notes del bombo, la
 * palmada y los hats (one-shots, todos en la tecla 60) salían apiladas en la
 * fila Do5, una altura que no tocan.
 */
describe('ghost notes: solo las que tienen fila útil', () => {
  it('cada canal dice qué significa su tecla', () => {
    expect(keySpace('sampler', true)).toBe('one-shot');
    expect(keySpace('sampler', false)).toBe('pitch');
    expect(keySpace('drums', true)).toBe('drum-map');
  });

  it('en el teclado del 808 no se pintan los one-shots de batería ni Orbit Drums', () => {
    expect(ghostVisible('pitch', 'one-shot')).toBe(false);
    expect(ghostVisible('pitch', 'drum-map')).toBe(false);
    expect(ghostVisible('pitch', 'pitch')).toBe(true);
  });

  it('en carriles: Orbit Drums ve a otro Orbit Drums; un one-shot no ve a nadie', () => {
    expect(ghostVisible('drum-map', 'drum-map')).toBe(true);
    expect(ghostVisible('one-shot', 'one-shot')).toBe(false);
    expect(ghostVisible('one-shot', 'pitch')).toBe(false);
  });

  it('el lienzo filtra las ghost notes con esa regla', () => {
    const src = readSource('editors/pianoroll/PianoRoll.tsx');
    expect(src).toContain('ghostVisible(mine, keySpace(other.kind, otherDrums))');
    expect(src).toContain("if (cid === channelId || !ghostChannels.has(cid)) continue;");
  });
});
