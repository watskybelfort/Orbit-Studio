/**
 * Los clips de la Playlist se leen en los tres temas de «Suave» (DIS-20 y 92 §3.1):
 * el título a 4,5:1 y las notas a 3:1, en reposo y elegidos, con cualquier color.
 *
 * La auditoría midió las notas en claro entre 1,28 y 2,57. El papel se lee de las hojas
 * de estilo, así que cambiar el fondo de la fila también pasa por aquí.
 */

import { describe, expect, it } from 'vitest';
import { hexToOklch, mixOklab, oklchToHex, paintedOver } from '../src/theme/oklch';
import { TRACK_COLOR_PRESETS } from '../src/theme/track-palette';
import { clipInk, ClipInkCache, type ClipPaper, type ClipState, readableOn } from '../src/editors/playlist/clip-ink';
import { contrastRatio } from '../src/editors/playlist/color-tools';
import { THEMES, paint, styleOf, type Rgba, type Theme } from './painted';

const PLAYLIST = ['.workspace', 'section.iw.popup', '.iw-body', '.playlist'];
const hex = ([r, g, b]: Rgba) => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** El papel de un tema, tal como lo lee el lienzo. */
function paperOf(theme: Theme): ClipPaper {
  const read = (name: string) => {
    const value = styleOf(theme, PLAYLIST, name);
    // Literal: a un lienzo, `var(--window)` le llega como texto.
    expect(value, `${theme} ${name}`).toMatch(/^#[0-9a-f]{6}$/);
    return value!;
  };
  return { ground: read('--pl-ground'), ink: read('--pl-ink'), dim: read('--pl-ink-dim') };
}

const body = (color: string, paper: ClipPaper, state: ClipState) => paintedOver(color, paper.ground, clipInk(color, paper, state).fill);

/** Un cubo de colores: quien elige el color de una pista puede poner cualquiera. */
const ANY: string[] = [];
for (const r of ['00', '40', '80', 'c0', 'ff']) for (const g of ['00', '40', '80', 'c0', 'ff']) for (const b of ['00', '40', '80', 'c0', 'ff']) ANY.push(`#${r}${g}${b}`);

describe.each(THEMES)('clips en %s', (theme) => {
  const paper = paperOf(theme);
  const dark = theme !== 'light';

  it.each([
    ['en reposo', {}],
    ['elegido', { selected: true }],
  ])('%s: título a 4,5:1 y notas a 3:1 con los catorce colores y con cualquier otro', (_, state) => {
    for (const color of [...TRACK_COLOR_PRESETS.map((p) => p.value), ...ANY]) {
      const ink = clipInk(color, paper, state);
      const under = body(color, paper, state);
      expect(contrastRatio(ink.title, under), `${color} título`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(ink.marks, under), `${color} notas`).toBeGreaterThanOrEqual(3);
    }
  });

  it('callado, el título se sigue leyendo, y las notas pesan menos que sonando', () => {
    for (const { value } of TRACK_COLOR_PRESETS) {
      for (const selected of [false, true]) {
        const quiet = clipInk(value, paper, { muted: true, selected });
        const under = body(value, paper, { muted: true, selected });
        expect(contrastRatio(quiet.title, under), value).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(quiet.marks, under), value).toBeLessThan(contrastRatio(clipInk(value, paper).marks, body(value, paper, {})));
      }
    }
  });

  it('elegir un clip cambia su cuerpo: no depende solo del anillo', () => {
    for (const { value } of TRACK_COLOR_PRESETS) {
      expect(body(value, paper, { selected: true })).not.toBe(body(value, paper, {}));
    }
  });

  it('las notas guardan el tono de su pista', () => {
    for (const { value } of TRACK_COLOR_PRESETS) {
      const from = hexToOklch(value);
      const to = hexToOklch(clipInk(value, paper).marks);
      if (from.c < 0.03) continue; // el grafito no tiene tono
      const turn = Math.abs(((((to.h - from.h) * 180) / Math.PI + 540) % 360) - 180);
      expect(turn, value).toBeLessThan(6);
      if (dark) expect(to.l).toBeGreaterThanOrEqual(0.735);
      else expect(to.l).toBeLessThanOrEqual(0.545);
    }
  });

  // En acrílico la ventana sale del tinte que elija cada uno: el papel es el de fábrica.
  it('el papel es el fondo de la ventana y la letra del tema', () => {
    const { fill, ink } = paint(theme, PLAYLIST);
    expect(contrastRatio(paper.ground, hex(fill))).toBeLessThan(1.03);
    expect(contrastRatio(paper.ink, hex(ink))).toBeLessThan(1.03);
  });
});

describe('las cuentas de color', () => {
  it('ida y vuelta por OKLCH deja el color igual', () => {
    for (const color of ANY) expect(oklchToHex(hexToOklch(color))).toBe(color);
  });

  it('un color que la pantalla no da pierde croma, no luz', () => {
    const out = hexToOklch(oklchToHex({ l: 0.54, c: 0.4, h: 2.5 }));
    expect(out.l).toBeCloseTo(0.54, 2);
    expect(out.c).toBeLessThan(0.4);
  });

  it('mezclar a partes iguales negro y blanco da el gris medio de OKLab', () => {
    expect(mixOklab('#000000', '#ffffff', 0.5)).toBe('#636363');
  });
});

describe('la caché de tintas', () => {
  const paper = paperOf('dark');

  it('devuelve la misma tinta sin recalcular, y otra al cambiar de tema o de estado', () => {
    const cache = new ClipInkCache();
    const a = cache.get('#5aa9e6', paper, {});
    expect(cache.get('#5aa9e6', { ...paper }, {})).toBe(a);
    expect(cache.get('#5aa9e6', paper, { selected: true })).not.toBe(a);
    expect(cache.get('#5aa9e6', paper, { muted: true })).not.toBe(a);
    expect(cache.get('#5aa9e6', paperOf('light'), {})).not.toEqual(a);
  });
});

describe('la onda del Editor de audio', () => {
  it.each(['#1c1e23', '#f1f2f5'])('se ve a 3:1 sobre %s con cualquier color de pista', (ground) => {
    for (const { value } of TRACK_COLOR_PRESETS) expect(contrastRatio(readableOn(value, ground), ground), value).toBeGreaterThanOrEqual(3);
  });

  it('un fondo que no es un color liso deja el color como está', () => {
    expect(readableOn('#aabbcc', 'color-mix(in srgb, red, blue)')).toBe('#aabbcc');
  });
});
