/**
 * El cristal de los menús se lee, tenga lo que tenga debajo.
 *
 * Un menú se abre casi siempre encima de clips de colores o del teclado del Piano
 * Roll. Se compone lo que pinta el navegador —lo de detrás, desenfocado y saturado,
 * y el velo encima— con cada color de pista de la paleta y con las dos teclas.
 */
import { describe, expect, it } from 'vitest';
import { throughGlass } from './glass';
import { contrast, styleOf, THEMES, token, type Path } from './painted';
import { readSource } from './read-source';

const MENU: Path = ['.popup.menu-dropdown'];

describe.each(THEMES)('menús de cristal, tema %s', (theme) => {
  it.each(['--text', '--text-dim', '--danger-ink'])('%s pasa 4,5:1 sobre cualquier clip y sobre las teclas', (ink) => {
    for (const [name, fill] of throughGlass(theme, MENU)) {
      expect(contrast(token(theme, ink), fill), name).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('el velo es el 86 %', () => {
    expect(token(theme, '--mat-popup')[3]).toBeCloseTo(0.86, 5);
  });

  it('apagado, no queda ni filtro ni alfa', () => {
    const off = { root: { 'data-glass-menus': 'off' } };
    expect(styleOf(theme, MENU, 'backdrop-filter', off)).toBe('none');
    expect(token(theme, '--mat-popup', off)[3]).toBe(1);
  });

  it('no asoma nítido lo que hay debajo, ni donde la ventana es translúcida', () => {
    // Lo desenfocado se pinta encima de lo nítido, con el alfa que tenga: lo que no tape,
    // se lee a través del velo. Una sombra sin difuminar vuelve a tapar con ese mismo alfa.
    const filter = styleOf(theme, MENU, 'backdrop-filter')!;
    let sharp = 1 - token(theme, '--bg')[3];
    for (const _ of filter.matchAll(/drop-shadow\(0 0 0 /g)) sharp *= sharp;
    expect(sharp * (1 - token(theme, '--mat-popup')[3]) * 255).toBeLessThan(3);
  });

  it.each(['.popup.iw', 'dialog.popup.name-dialog', 'dialog.popup.about'])('%s es opaco y sin filtro', (selector) => {
    expect(styleOf(theme, [selector], 'backdrop-filter') ?? 'none').toBe('none');
    expect(token(theme, '--window')[3]).toBe(1);
    expect(styleOf(theme, [selector], 'background')).toBe(styleOf(theme, ['.popup.iw'], 'background'));
  });
});

it('ningún velo desenfoca la app', () => {
  const css = readSource('theme/suave/14-nombre.css') + readSource('theme/suave/12-dialogos.css') + readSource('theme/material.css');
  expect(css).not.toMatch(/backdrop[^{]*\{[^}]*blur\(/);
});
