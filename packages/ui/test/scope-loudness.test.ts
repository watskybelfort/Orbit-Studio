/** Las cifras del Analizador (DIS-28): el silencio no es una medida, y el color dice la distancia al objetivo. */
import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '@orbit/core';
import { barPosition, lufsFigure, peakFigure } from '../src/scope/loudness-view';
import { THEMES, inkContrast } from './painted';

afterEach(() => setLocale('es'));

describe('las cifras del Analizador', () => {
  it('en silencio, «—» en gris: ni −120,7 LUFS ni −240 dB', () => {
    for (const v of [null, -120.7, -70, -Infinity]) expect(lufsFigure(v)).toEqual({ text: '—', look: 'none' });
    for (const v of [-240, -Infinity, Number.NaN]) expect(peakFigure(v)).toEqual({ text: '—', look: 'none' });
    expect(barPosition(-120.7)).toBe(0);
  });

  it.each([[-20, 'plain'], [-15.1, 'plain'], [-15, 'good'], [-14, 'good'], [-13, 'good'], [-12.9, 'over'], [-6, 'over']] as const)('%s LUFS: %s', (v, look) => {
    expect(lufsFigure(v).look).toBe(look);
  });

  it.each([[-6, 'plain'], [-1, 'plain'], [-0.9, 'over'], [0, 'clip'], [1.2, 'clip']] as const)('pico de %s dB: %s', (v, look) => {
    expect(peakFigure(v).look).toBe(look);
  });

  it('la barra va de −30 a 0', () => {
    expect([-40, -30, -15, 0, 3].map(barPosition)).toEqual([0, 0, 0.5, 1, 1]);
  });

  it.each(THEMES)('se lee en cualquier estado, tema %s', (theme) => {
    for (const look of ['none', 'plain', 'good', 'over', 'clip']) {
      expect(inkContrast(theme, ['.workspace', 'section.iw.popup', '.iw-body', '.scope', '.scope-lufs', `.scope-lufs-val[data-look=${look}]`]), look).toBeGreaterThanOrEqual(4.5);
    }
  });
});
