/**
 * C-15 (crítico externo), parte Claro de los lienzos: las notas del Piano
 * Roll (verde menta translúcido sobre filas lavanda) y los clips de la
 * Playlist (su color al 24 % sobre fila casi blanca) apenas se leían.
 *
 * Las paletas de canvas son literales por tema (CLAUDE.md, regla 4); se
 * comprueba que cada tema declara los tokens nuevos y que Claro sube el
 * contraste, y que el dibujo los usa.
 */

import { describe, expect, it } from 'vitest';
import { readSource } from './read-source';

function themeBlock(css: string, selector: string): string {
  const at = css.indexOf(selector);
  expect(at, selector).toBeGreaterThan(-1);
  return css.slice(at, css.indexOf('}', at));
}

function num(block: string, name: string): number {
  const m = block.match(new RegExp(`${name}: ([0-9.]+);`));
  expect(m, name).not.toBeNull();
  return Number(m![1]);
}

describe('Piano Roll', () => {
  const css = readSource('editors/pianoroll/pianoroll.css');
  const dark = themeBlock(css, '.pianoroll {');
  const light = themeBlock(css, "html[data-theme='light'] .pianoroll {");
  const acrylic = themeBlock(css, "html[data-theme='acrylic'] .pianoroll {");

  it('los tres temas declaran borde y opacidad mínima de las notas', () => {
    for (const b of [dark, light, acrylic]) {
      expect(b).toContain('--pr-note-edge:');
      expect(b).toContain('--pr-note-alpha-min:');
    }
  });

  it('en Claro las notas son más opacas y la fila de escala ya no es lavanda', () => {
    expect(num(light, '--pr-note-alpha-min')).toBeGreaterThan(num(dark, '--pr-note-alpha-min'));
    expect(light).not.toContain('--pr-row-scale: #e2e8f2;');
  });

  it('el dibujo usa los tokens y perfila cada nota', () => {
    const src = readSource('editors/pianoroll/PianoRoll.tsx');
    expect(src).toContain("Number.parseFloat(col('--pr-note-alpha-min'))");
    expect(src).toContain('ctx.strokeStyle = noteEdge;');
    expect(src).not.toContain('ctx.globalAlpha = 0.35 + n.velocity * 0.6;');
  });
});

describe('Playlist', () => {
  const css = readSource('editors/playlist/playlist.css');
  const dark = themeBlock(css, '.playlist {');
  const light = themeBlock(css, "html[data-theme='light'] .playlist {");
  const acrylic = themeBlock(css, "html[data-theme='acrylic'] .playlist {");

  it('los tres temas declaran la opacidad del cuerpo del clip y Claro la sube', () => {
    for (const b of [dark, light, acrylic]) expect(b).toContain('--pl-clip-fill-alpha:');
    expect(num(light, '--pl-clip-fill-alpha')).toBeGreaterThan(num(dark, '--pl-clip-fill-alpha'));
  });

  it('el dibujo la usa', () => {
    expect(readSource('editors/playlist/Playlist.tsx')).toContain("Number.parseFloat(col('--pl-clip-fill-alpha'))");
  });
});
