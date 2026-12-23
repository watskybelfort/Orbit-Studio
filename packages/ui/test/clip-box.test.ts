/** Las partes de un clip de la Playlist, y su título cuando no cabe (DIS-20). */

import { describe, expect, it } from 'vitest';
import { clipBox, fitTitle, noteThickness } from '../src/editors/playlist/clip-box';

describe('clipBox', () => {
  it('«Clásico» sigue donde estaba: franja de 13 px y el mismo hueco para las notas', () => {
    expect(clipBox(100, 56, false)).toEqual({ y: 101.5, h: 52, r: 3, titleH: 13, titleY: 111, top: 116.5, contentH: 34 });
  });

  it.each([30, 40, 56, 120, 420])('en «Suave», a %i px de alto, el clip no toca las rayas de su fila y todo cabe dentro', (rowH) => {
    const box = clipBox(0, rowH, true);
    expect(box.y).toBeGreaterThanOrEqual(2);
    expect(box.y + box.h).toBeLessThanOrEqual(rowH - 2);
    expect(box.titleY).toBeLessThan(box.y + box.h);
    expect(box.top + box.contentH).toBeLessThan(box.y + box.h);
    // Las notas se pintan con más de 4 px: también en la pista más baja.
    expect(box.contentH).toBeGreaterThan(4);
  });

  it('una fila mínima no da alturas negativas', () => {
    for (const rowH of [4, 8, 12, 18]) {
      const box = clipBox(0, rowH, true);
      expect(box.h).toBeGreaterThanOrEqual(0);
      expect(box.r).toBeGreaterThanOrEqual(0);
      expect(box.titleH).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('noteThickness', () => {
  it('un bombo se pinta a 3 px y un acorde de dos octavas a 2', () => {
    expect(noteThickness(29, 1, 1)).toBe(3);
    expect(noteThickness(29, 24, 1)).toBe(2);
  });

  it.each([1, 1.25, 1.5, 2])('a escala %f son píxeles enteros de la pantalla', (scale) => {
    for (const span of [1, 7, 12, 40]) {
      const device = noteThickness(29, span, scale) * scale;
      expect(device).toBeCloseTo(Math.round(device), 6);
    }
  });
});

describe('fitTitle', () => {
  // Una letra, 6 px: basta para ver dónde corta.
  const measure = (text: string) => text.length * 6;

  it('entero si cabe', () => {
    expect(fitTitle('Bombo · Verso', 78, measure)).toBe('Bombo · Verso');
  });

  it('si no cabe, acaba en «…» y no se pasa', () => {
    const title = fitTitle('Bombo · Verso', 60, measure);
    expect(title).toBe('Bombo · V…');
    expect(measure(title)).toBeLessThanOrEqual(60);
  });

  it('no deja un espacio delante de los puntos', () => {
    expect(fitTitle('Bombo · Verso', 42, measure)).toBe('Bombo…');
  });

  it('sin sitio ni para una letra, nada', () => {
    expect(fitTitle('Bombo', 8, measure)).toBe('');
    expect(fitTitle('Bombo', -5, measure)).toBe('');
  });
});
