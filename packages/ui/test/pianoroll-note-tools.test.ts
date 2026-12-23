/**
 * Los botones de la toolbar del Piano Roll que no vienen ya de `@orbit/core`:
 * a qué notas afecta cada uno (selección viva, o todo si no hay o si murió
 * con un deshacer) y qué escriben Cuantizar/Transponer.
 *
 * `arpeggiate`, `strum`, `humanize` y `chop` son de `@orbit/core` y ya tienen
 * sus tests en `packages/core/test/note-tools.test.ts` y `arp-full.test.ts` —
 * no se repiten aquí.
 */

import { describe, expect, it } from 'vitest';
import type { Note } from '@orbit/core';
import {
  affectedNoteIds,
  duplicateShift,
  grabbedNotes,
  lengthToFit,
  nudgeStartPatches,
  quantizePatches,
  resizeDurations,
  shiftKeyPatches,
  slideRampBeats,
  slideSource,
  transposePatches,
} from '../src/editors/pianoroll/note-tools';
import { readSource } from './read-source';

const nota = (id: string, over: Partial<Note> = {}): Note => ({
  id,
  start: 0,
  duration: 1,
  key: 60,
  velocity: 0.8,
  pan: 0,
  slide: false,
  ...over,
});

describe('a qué notas afecta un botón de la toolbar', () => {
  const notes = [nota('a'), nota('b'), nota('c')];

  it('con selección, son solo las seleccionadas', () => {
    expect(affectedNoteIds(notes, new Set(['b']))).toEqual(['b']);
  });

  it('sin selección, son todas — nunca un botón que no hace nada', () => {
    expect(affectedNoteIds(notes, new Set())).toEqual(['a', 'b', 'c']);
  });

  it('una selección de ids que ya no existen (deshecho de por medio) cae a todas', () => {
    // El escenario real: se aplicó una herramienta, se deshizo, y `selection`
    // se quedó con los ids del resultado — que ya no están en `notes`.
    expect(affectedNoteIds(notes, new Set(['fantasma-1', 'fantasma-2']))).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  it('una selección MIXTA (vivas y muertas) se poda, no se descarta entera', () => {
    expect(affectedNoteIds(notes, new Set(['b', 'fantasma']))).toEqual(['b']);
  });
});

describe('Cuantizar: redondea el inicio a la rejilla', () => {
  it('cuadra cada nota afectada a la rejilla, deja las demás fuera del parche', () => {
    const notes = [nota('a', { start: 0.31 }), nota('b', { start: 0.9 }), nota('c', { start: 2.1 })];
    const patches = quantizePatches(notes, new Set(['a', 'b']), 0.25);
    expect(patches).toEqual([
      { id: 'a', start: 0.25 },
      { id: 'b', start: 1 },
    ]);
  });
});

describe('Transponer: mueve semitonos y recorta al rango MIDI de la rejilla', () => {
  it('sube y baja lo pedido', () => {
    const notes = [nota('a', { key: 60 })];
    expect(transposePatches(notes, new Set(['a']), 12, 127)).toEqual([{ id: 'a', key: 72 }]);
    expect(transposePatches(notes, new Set(['a']), -12, 127)).toEqual([{ id: 'a', key: 48 }]);
  });

  it('no se sale del teclado por ninguno de los dos lados', () => {
    // Un teclado de 88 (maxKey más bajo que 127): recorta ahí, no a 127.
    expect(transposePatches([nota('a', { key: 5 })], new Set(['a']), -12, 87)).toEqual([
      { id: 'a', key: 0 },
    ]);
    expect(transposePatches([nota('a', { key: 80 })], new Set(['a']), 12, 87)).toEqual([
      { id: 'a', key: 87 },
    ]);
  });
});

describe('estirar varias notas (03-H7)', () => {
  const orig = new Map([
    ['a', nota('a', { start: 0, duration: 0.25 })],
    ['b', nota('b', { start: 1, duration: 0.25 })],
    ['c', nota('c', { start: 2, duration: 0.5 })],
  ]);

  it('todas reciben el mismo delta que la agarrada, no «acabar en el cursor»', () => {
    // Se agarra «a» (fin 0,25) y se lleva a 0,5: +0,25 para todas.
    const d = resizeDurations(orig, 0.25, 0.5, 0.0625);
    expect(d.get('a')).toBe(0.5);
    expect(d.get('b')).toBe(0.5);
    expect(d.get('c')).toBe(0.75);
  });

  it('encoger no baja de la duración mínima', () => {
    const d = resizeDurations(orig, 0.25, 0, 0.0625);
    expect(d.get('a')).toBe(0.0625);
    expect(d.get('c')).toBe(0.25);
  });
});

describe('flechas sobre la selección (03-H11)', () => {
  const notes = [nota('a', { start: 0.5, key: 60 }), nota('b', { start: 1, key: 67 }), nota('c', { start: 0, key: 10 })];

  it('← → mueven la selección un paso y no tocan lo demás', () => {
    expect(nudgeStartPatches(notes, new Set(['a', 'b']), 0.25)).toEqual([
      { id: 'a', start: 0.75 },
      { id: 'b', start: 1.25 },
    ]);
  });

  it('el grupo se frena en bloque contra el beat 0', () => {
    expect(nudgeStartPatches(notes, new Set(['a', 'b']), -1)).toEqual([
      { id: 'a', start: 0 },
      { id: 'b', start: 0.5 },
    ]);
    expect(nudgeStartPatches(notes, new Set(['c']), -0.25)).toEqual([]);
  });

  it('↑ ↓ transponen el grupo y se frenan en bloque en el borde del teclado', () => {
    expect(shiftKeyPatches(notes, new Set(['a', 'b']), 1, 119)).toEqual([
      { id: 'a', key: 61 },
      { id: 'b', key: 68 },
    ]);
    // 67 + 12 = 79 cabe; con tope 70 solo sube 3 y el intervalo se conserva.
    expect(shiftKeyPatches(notes, new Set(['a', 'b']), 12, 70)).toEqual([
      { id: 'a', key: 63 },
      { id: 'b', key: 70 },
    ]);
    expect(shiftKeyPatches(notes, new Set(['c']), -12, 119)).toEqual([{ id: 'c', key: 0 }]);
  });

  it('sin selección no hay parches', () => {
    expect(nudgeStartPatches(notes, new Set(), 1)).toEqual([]);
    expect(shiftKeyPatches(notes, new Set(), 1, 119)).toEqual([]);
  });
});

describe('a qué notas afecta un gesto sobre una', () => {
  const notes = [nota('a'), nota('b'), nota('c')];
  const ids = (selection: string[], hit: string) => grabbedNotes(notes, new Set(selection), notes.find((n) => n.id === hit)!).map((n) => n.id);

  it('si es de las elegidas, a todas; si no, solo a ella', () => {
    expect(ids(['a', 'c'], 'c')).toEqual(['a', 'c']);
    expect(ids(['a', 'c'], 'b')).toEqual(['b']);
    expect(ids([], 'b')).toEqual(['b']);
  });

  it('una elegida que ya no existe no cuenta', () => {
    expect(ids(['a', 'borrada'], 'a')).toEqual(['a']);
  });
});

describe('PianoRoll.tsx cablea la nota agarrada (03-H7, 03-H18)', () => {
  const source = readSource('editors/pianoroll/PianoRoll.tsx');

  it('el estirado usa resizeDurations con el fin de la nota agarrada', () => {
    expect(source).toContain('resizeDurations(d.orig, grabbed.start + grabbed.duration');
  });

  it('la pre-escucha al mover suena la agarrada, no la última del bucle', () => {
    expect(source).toContain('if (id === d.grabbedId || previewKey === undefined) previewKey = key;');
  });

  it('las flechas llaman a nudgeSelection desde el atajo del editor activo', () => {
    expect(source).toContain('nudgeSelection(dir, e.shiftKey)');
  });
});

describe('rampa del slide del 808 (C-13)', () => {
  it('sale de la nota que sigue sonando cuando empieza el slide (la regla del motor)', () => {
    const c = nota('c', { start: 0, duration: 1, key: 36 });
    const g = nota('g', { start: 1, duration: 1, key: 43, slide: true });
    // «c» acaba justo donde empieza «g»: ya no suena, no hay glide.
    expect(slideSource([c, g], g)).toBeNull();
    const larga = { ...c, duration: 1.5 };
    expect(slideSource([larga, g], g)?.id).toBe('c');
  });

  it('con dos sonando, la más reciente', () => {
    const a = nota('a', { start: 0, duration: 4, key: 36 });
    const b = nota('b', { start: 1, duration: 4, key: 38 });
    const s = nota('s', { start: 2, duration: 1, key: 41, slide: true });
    expect(slideSource([a, b, s], s)?.id).toBe('b');
  });

  it('una nota que empieza a la vez no es el origen', () => {
    const a = nota('a', { start: 2, duration: 4, key: 36 });
    const s = nota('s', { start: 2, duration: 1, key: 41, slide: true });
    expect(slideSource([a, s], s)).toBeNull();
  });

  it('el largo de la rampa es 3 constantes del glide, acotado a la nota', () => {
    // 0,06 s · 3 a 120 BPM = 0,18 s = 0,36 beats.
    expect(slideRampBeats(0.06, 120, 4)).toBeCloseTo(0.36, 9);
    expect(slideRampBeats(2, 140, 0.5)).toBe(0.5);
  });
});

describe('Ctrl+B repite en compases enteros', () => {
  const at = (...spans: [number, number][]) => spans.map(([start, duration]) => ({ start, duration }));

  it('un ritmo que no llega al final del compás cae igual en el siguiente', () => {
    expect(duplicateShift(at([0, 0.25], [1.5, 0.25], [2.5, 0.25]), 4)).toBe(4);
    expect(duplicateShift(at([5, 0.5], [6, 0.5]), 4)).toBe(4);
    expect(duplicateShift(at([0, 0.5]), 3)).toBe(3);
  });

  it('dos compases se repiten de dos en dos', () => {
    expect(duplicateShift(at([0, 1], [6, 1]), 4)).toBe(8);
    expect(duplicateShift(at([0, 8]), 4)).toBe(8);
  });

  it('una cola corta o una nota tocada antes de tiempo no piden otro compás', () => {
    expect(duplicateShift(at([0, 1], [3.5, 1]), 4)).toBe(4);
    expect(duplicateShift(at([3.98, 0.5], [7, 1]), 4)).toBe(4);
  });

  it('si la copia no cabe, el patrón crece en compases enteros', () => {
    expect(lengthToFit(at([4, 1], [6.5, 1]), 4, 4)).toBe(8);
    expect(lengthToFit(at([4, 1], [7.5, 2]), 8, 4)).toBeNull();
    expect(lengthToFit(at([3, 1]), 3, 3)).toBe(6);
  });
});
