import { describe, expect, it } from 'vitest';
import { isVeil } from '../src/shell/window-buttons';

const el = (tag: string, matches = '', box = { left: 100, right: 300, top: 100, bottom: 300 }) =>
  ({
    tagName: tag.toUpperCase(),
    matches: (sel: string) => sel.split(',').map((s) => s.trim()).some((s) => s === tag || s === matches),
    getBoundingClientRect: () => box,
  }) as unknown as Element;

describe('qué deja pasar el clic a los botones de la ventana', () => {
  it('el velo de un diálogo, no el diálogo', () => {
    expect(isVeil(el('dialog'), 10, 10)).toBe(true);
    expect(isVeil(el('dialog'), 150, 150)).toBe(false);
  });

  it('lo inerte y el velo de la paleta', () => {
    expect(isVeil(el('html'), 10, 10)).toBe(true);
    expect(isVeil(el('div', '.ov-full'), 10, 10)).toBe(true);
  });

  it('un panel que está encima se queda su clic', () => {
    expect(isVeil(el('div', '.popup'), 10, 10)).toBe(false);
    expect(isVeil(el('button'), 10, 10)).toBe(false);
    expect(isVeil(null, 10, 10)).toBe(false);
  });
});
