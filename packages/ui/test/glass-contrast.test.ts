/**
 * El cristal de los menús se lee, tenga lo que tenga debajo.
 *
 * Un menú se abre casi siempre encima de clips de colores o del teclado del Piano
 * Roll. Se compone lo que pinta el navegador —lo de detrás, desenfocado y saturado,
 * y el velo encima— con cada color de pista de la paleta y con las dos teclas.
 */
import { describe, expect, it } from 'vitest';
import { TRACK_COLOR_PRESETS } from '../src/theme/track-palette';
import { contrast, over, styleOf, THEMES, token, type Path, type Rgba, type Theme } from './painted';
import { readSource } from './read-source';

const hex = (value: string): Rgba => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16)).concat(1) as Rgba;

/** `saturate(s)` de CSS, tal como lo define la norma. Sobre un color liso, `blur()` no cambia nada. */
function saturate([r, g, b, a]: Rgba, s: number): Rgba {
  const mix = (kr: number, kg: number, kb: number) => Math.min(255, Math.max(0, kr * r + kg * g + kb * b));
  return [
    mix(0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s),
    mix(0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s),
    mix(0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s),
    a,
  ];
}

const MENU: Path = ['.popup.menu-dropdown'];

/** Lo que de verdad se ve detrás de la letra. */
function glass(theme: Theme, behind: Rgba): Rgba {
  const filter = styleOf(theme, MENU, 'backdrop-filter')!;
  const amount = Number(/saturate\(([\d.]+)\)/.exec(filter)![1]);
  return over(token(theme, '--mat-popup'), saturate(behind, amount));
}

/** Lo peor que puede haber debajo: los catorce colores de clip y las dos teclas. */
const behind = (theme: Theme): [string, Rgba][] => [
  ...TRACK_COLOR_PRESETS.map((p): [string, Rgba] => [p.name, hex(p.value)]),
  ['tecla blanca', token(theme, '--piano-key-white')],
  ['tecla negra', token(theme, '--piano-key-black')],
];

describe.each(THEMES)('menús de cristal, tema %s', (theme) => {
  it.each(['--text', '--text-dim', '--danger-ink'])('%s pasa 4,5:1 sobre cualquier clip y sobre las teclas', (ink) => {
    for (const [name, color] of behind(theme)) {
      expect(contrast(token(theme, ink), glass(theme, color)), name).toBeGreaterThanOrEqual(4.5);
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
