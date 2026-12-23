/**
 * Dónde abre el Piano Roll (DIS-05).
 *
 * Abría siempre con la misma tecla arriba, así que del bajo de un verso —58
 * notas entre las teclas 27 y 50— se veía una. La regla es pura y aquí se mide
 * lo que importa: cuántas notas se ven al abrir.
 */
import { describe, expect, it } from 'vitest';
import type { Note } from '@orbit/core';
import { COMPOSER_GENRES, composeBeat } from '@orbit/sound-library';
import { pianoRows, rowIndex } from '../src/editors/pianoroll/drum-lanes';
import { allOutOfSight, homeKey, nearEdge, noteInView, openingScroll, type RollView } from '../src/editors/pianoroll/scroll-to-notes';

const KEYS = 120;
const rowOf = rowIndex(pianoRows(KEYS));
/** Un Piano Roll de `height` px de filas y `beats` a lo ancho. */
const roll = (height: number, beats = 16): RollView => ({ rowOf, rowH: 14, height, beats });
const note = (key: number, start = 0, duration = 1) => ({ key, start, duration });
const first = { remembered: null, emptyKey: 60, bar: 4 };

type Placed = Pick<Note, 'key' | 'start' | 'duration'>;
const seen = (notes: readonly Placed[], at: { x: number; y: number }, view: RollView) =>
  notes.filter((n) => noteInView(n, at, view)).length;

describe('el Piano Roll abre donde están las notas', () => {
  it('si el rango cabe, se ven todas y quedan centradas', () => {
    const view = roll(420);
    const bass = [27, 30, 33, 34, 39, 50].map((key, i) => note(key, i));
    const at = openingScroll(bass, view, first);
    expect(seen(bass, at, view)).toBe(6);
    // Teclas 27 a 50 son 24 filas (336 px) en 420: 42 px libres arriba y abajo.
    expect(at).toEqual({ x: 0, y: (119 - 50) * 14 - 42 });
  });

  it('si el patrón entero no cabe en alto pero lo que se ve al principio sí, manda lo que se ve', () => {
    const view = roll(280, 8);
    const verse = [note(30, 0), note(34, 2), note(37, 6)];
    const at = openingScroll([...verse, note(84, 20), note(90, 24)], view, first);
    expect(at.x).toBe(0);
    expect(seen(verse, at, view)).toBe(3);
  });

  it('si ni eso cabe, va a la mediana: a una nota de verdad, no al hueco del medio', () => {
    const view = roll(140);
    const low = [24, 24, 25, 26].map((key, i) => note(key, i));
    const at = openingScroll([...low, note(80, 5), note(84, 6), note(86, 7)], view, first);
    expect(seen(low, at, view)).toBe(4);
  });

  it('un patrón que empieza tarde abre en el compás de su primera nota', () => {
    const view = roll(280, 8);
    const late = [note(60, 17.5), note(64, 19)];
    const at = openingScroll(late, view, first);
    expect(at.x).toBe(16);
    expect(seen(late, at, view)).toBe(2);
  });

  it('con tanto zoom que no se ve ni un compás, abre en la nota y no en un compás vacío', () => {
    const view = roll(140, 2.6);
    const offbeat = [note(40, 7.5, 0.5), note(52, 9), note(90, 10)];
    const at = openingScroll(offbeat, view, first);
    expect(seen(offbeat, at, view)).toBeGreaterThan(0);
    // Y una nota sin duración (un MIDI raro) no deja la vista en ninguna parte.
    const flat = [note(20, 1, 0), note(100, 2, 0)];
    expect(seen(flat, openingScroll(flat, view, first), view)).toBeGreaterThan(0);
  });

  it('sin notas, los bajos y el 808 abren dos octavas por debajo del resto', () => {
    const view = roll(280);
    const middle = (y: number) => 119 - (y + 140) / 14 + 0.5;
    expect(middle(openingScroll([], view, { ...first, emptyKey: homeKey(true) }).y)).toBe(36);
    expect(middle(openingScroll([], view, { ...first, emptyKey: homeKey(false) }).y)).toBe(60);
  });

  it('un 808 de sampler abre en su raíz, y lo que pinta el rack no queda en el borde', () => {
    const view = roll(280);
    const at = openingScroll([], view, { ...first, emptyKey: homeKey(true, 65) });
    expect(nearEdge([note(65)], at, view)).toBe(false);
    expect(nearEdge([note(60)], at, view)).toBe(false);
  });

  it('una nota pegada al borde cuenta como mal vista; con otra en medio, no', () => {
    const view = roll(280);
    const at = { x: 0, y: (119 - 60) * 14 };
    expect(nearEdge([note(60)], at, view)).toBe(true);
    expect(nearEdge([note(59)], at, view)).toBe(true);
    expect(nearEdge([note(58)], at, view)).toBe(false);
    expect(nearEdge([note(60), note(50)], at, view)).toBe(false);
  });

  it('no se sale del teclado por ninguno de los dos lados', () => {
    const view = roll(280);
    expect(openingScroll([note(119)], view, first).y).toBe(0);
    expect(openingScroll([note(0)], view, first).y).toBe(120 * 14 - 280);
  });

  it('en los carriles de batería que caben enteros no se mueve nada', () => {
    const lanes = rowIndex([51, 46, 42, 39, 38, 36]);
    const view: RollView = { rowOf: lanes, rowH: 24, height: 300, beats: 16 };
    expect(openingScroll([note(36), note(42, 1)], view, first)).toEqual({ x: 0, y: 0 });
  });
});

describe('el sitio se recuerda, pero no para enseñar un hueco', () => {
  const view = roll(280, 8);
  const notes = [note(60, 0), note(62, 9), note(64, 12)];

  it('vuelve a donde se dejó si desde ahí se ve alguna nota', () => {
    const remembered = { x: 8, y: (119 - 68) * 14 };
    expect(openingScroll(notes, view, { ...first, remembered })).toEqual(remembered);
  });

  it('si desde ahí ya no se ve ninguna, va a las notas', () => {
    for (const remembered of [{ x: 40, y: (119 - 68) * 14 }, { x: 0, y: 0 }]) {
      const at = openingScroll(notes, view, { ...first, remembered });
      expect(seen(notes, at, view), JSON.stringify(remembered)).toBeGreaterThan(0);
    }
  });

  it('en un canal sin notas se respeta el sitio', () => {
    const remembered = { x: 8, y: 100 };
    expect(openingScroll([], view, { ...first, remembered })).toEqual(remembered);
  });

  it('un sitio guardado con otra altura de ventana no deja filas en blanco debajo', () => {
    const remembered = { x: 0, y: 120 * 14 - 100 };
    expect(openingScroll([], view, { ...first, remembered }).y).toBe(120 * 14 - 280);
  });
});

describe('un canal vacío que se llena', () => {
  // De la fila 20 (cortada: se ven 4 px) a la 40 (cortada: se ven 10).
  const view = roll(280);
  const at = { x: 0, y: 20 * 14 + 10 };
  const key = (row: number) => 119 - row;

  it('dibujar no mueve la vista, tampoco en una fila cortada por el borde', () => {
    for (const row of [20, 21, 30, 39, 40]) expect(allOutOfSight([note(key(row))], at, view), `fila ${row}`).toBe(false);
  });

  it('lo que llega de fuera y cae lejos, sí', () => {
    expect(allOutOfSight([note(key(15)), note(key(60))], at, view)).toBe(true);
    expect(allOutOfSight([note(key(30), 64)], at, view)).toBe(true);
    expect(allOutOfSight([note(key(15)), note(key(30))], at, view)).toBe(false);
  });
});

describe('con beats de verdad', () => {
  it.each(COMPOSER_GENRES)('%s: ninguna parte abre sin notas a la vista, y si su rango cabe se ve entero', (genre) => {
    for (let seed = 1; seed <= 4; seed++) {
      for (const part of composeBeat({ genre, seed }).parts) {
        for (const pattern of part.patterns.filter((p) => p.notes.length > 0)) {
          for (const view of [roll(180, 1.5), roll(180, 6), roll(300, 16), roll(700, 34)]) {
            const at = openingScroll(pattern.notes, view, { ...first, emptyKey: homeKey(part.role === 'bass') });
            const keys = pattern.notes.map((n) => n.key);
            const fits = (Math.max(...keys) - Math.min(...keys) + 1) * view.rowH <= view.height;
            const inSight = pattern.notes.filter((n) => n.start < at.x + view.beats && n.start + n.duration > at.x);
            const label = `semilla ${seed}, ${part.role}, ${view.height} px`;
            expect(seen(pattern.notes, at, view), label).toBeGreaterThan(0);
            if (fits) expect(seen(pattern.notes, at, view), label).toBe(inSight.length);
          }
        }
      }
    }
  });
});
