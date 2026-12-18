/**
 * Menús con teclado (03-H16) y Esc que no se escapa al editor de debajo
 * (03-H15: cerraba el menú Y vaciaba la selección de clips).
 */

import { describe, expect, it } from 'vitest';
import { nextMenuIndex } from '../src/widgets/menu-keys';
import { readSource } from './read-source';

describe('nextMenuIndex', () => {
  it('↓/↑ recorren y dan la vuelta; sin foco dentro, al primero o al último', () => {
    expect(nextMenuIndex('ArrowDown', -1, 3)).toBe(0);
    expect(nextMenuIndex('ArrowDown', 2, 3)).toBe(0);
    expect(nextMenuIndex('ArrowUp', -1, 3)).toBe(2);
    expect(nextMenuIndex('ArrowUp', 0, 3)).toBe(2);
  });

  it('Inicio/Fin a los extremos; otras teclas no son suyas; menú vacío, nada', () => {
    expect(nextMenuIndex('Home', 1, 3)).toBe(0);
    expect(nextMenuIndex('End', 0, 3)).toBe(2);
    expect(nextMenuIndex('Enter', 0, 3)).toBeNull();
    expect(nextMenuIndex('ArrowDown', -1, 0)).toBeNull();
  });
});

describe('MenuPortal.tsx', () => {
  const src = readSource('widgets/MenuPortal.tsx');

  it('escucha el teclado en CAPTURA y el Esc no sigue su camino', () => {
    expect(src).toContain("view.addEventListener('keydown', onKey, true);");
    expect(src).toContain("view.removeEventListener('keydown', onKey, true);");
    expect(src).toMatch(/if \(e\.key === 'Escape'\) \{[\s\S]{0,200}e\.stopPropagation\(\);[\s\S]{0,40}onClose\(\);/);
  });

  it('es un menú, lleva el foco dentro al verse y lo devuelve al cerrar', () => {
    expect(src).toContain('role="menu"');
    expect(src).toMatch(/if \(!measured \|\| !el \|\| el\.contains\(doc\.activeElement\)\) return;/);
    expect(src).toContain('before.focus({ preventScroll: true });');
  });

  it('las flechas dentro de un campo de texto del menú son del campo', () => {
    expect(src).toContain("target.tagName === 'INPUT'");
  });
});
