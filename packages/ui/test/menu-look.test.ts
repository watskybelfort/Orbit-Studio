/**
 * Todos los menús se ven igual (92 §3.4), los haya escrito quien los haya escrito:
 * una lista de la barra, el clic derecho de una perilla o las colecciones del
 * Navegador. Y con el puntero encima se siguen leyendo, tengan lo que tengan debajo.
 */
import { describe, expect, it } from 'vitest';
import { TRACK_COLOR_PRESETS } from '../src/theme/track-palette';
import { contrast, over, parseColor, styleOf, THEMES, token, type Path, type Rgba, type Theme } from './painted';

const ROWS = ['menu-item', 'param-menu-item', 'browser-menu-item', 'prisma-menu-item'];
const inMenu = (el: string): Path => ['.ov[data-kind=menu]', '.ov-surface.popup.menu-portal', el];

describe('las filas de todos los menús', () => {
  it.each(ROWS)('.%s mide, se redondea y se señala como las demás', (row) => {
    const look = (state: string, property: string) => styleOf('dark', inMenu(`.${row}${state}`), property);
    expect(look('', 'min-height')).toBe('28px');
    expect(look('', 'height')).toBe('auto');
    expect(look('', 'border-radius')).toBe(styleOf('dark', inMenu('.menu-item'), 'border-radius'));
    expect(look('', 'transition')).toBe('none');
    for (const state of [':hover', ':focus', '[aria-expanded=true]']) {
      expect(look(state, 'background'), state).toBe(styleOf('dark', [], '--fill-1'));
    }
  });

  it.each(ROWS)('.%s no cambia en Clásico', (row) => {
    expect(styleOf('dark', inMenu(`.${row}`), 'min-height', { style: 'classic' })).toBeNull();
  });

  it('una fila apagada no se señala como si se pudiera pulsar', () => {
    const lit = styleOf('dark', [], '--fill-1');
    expect(styleOf('dark', inMenu('.menu-item[aria-disabled=true]:hover'), 'background')).not.toBe(lit);
    expect(styleOf('dark', inMenu('.menu-item[aria-disabled=true]:focus:focus-visible'), 'background')).not.toBe(lit);
  });
});

/** El velo del menú encima de un color de clip. Desenfocar un color liso no lo cambia. */
const veil = (theme: Theme, behind: string): Rgba => over(token(theme, '--mat-popup'), parseColor(behind));

describe.each(THEMES)('se lee con el puntero encima, tema %s', (theme) => {
  it.each(['.menu-item', '.param-menu-item', '.menu-item.danger', '.param-menu-item.danger'])('%s', (row) => {
    for (const state of [':hover', ':focus', ':hover:active']) {
      const color = (property: string) => parseColor(styleOf(theme, inMenu(row + state), property)!);
      for (const { name, value } of TRACK_COLOR_PRESETS) {
        expect(contrast(color('color'), over(color('background'), veil(theme, value))), `${state} ${name}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
