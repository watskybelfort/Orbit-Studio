/**
 * La barra superior cabe en una fila a 1280×720 (C-18 del crítico): los menús
 * se recogen en «≡ Menú» antes de partir el transporte. Y Alt+Tab no abre el
 * menú Archivo al volver (H9).
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { rowNaturalWidth, toolbarFit } from '../src/shell/toolbar-fit';

const src = (rel: string) => readFileSync(join(__dirname, '../src', rel), 'utf8');

describe('toolbarFit', () => {
  const base = { fullMenus: 420, compactMenus: 76, transport: 980, gap: 16 };

  it('en ancho, los siete menús y el transporte en una fila', () => {
    expect(toolbarFit({ ...base, inner: 3400 })).toBe('full');
    expect(toolbarFit({ ...base, inner: 420 + 16 + 980 })).toBe('full');
  });

  it('a 1280 los menús se recogen y el transporte sigue en la fila', () => {
    expect(toolbarFit({ ...base, inner: 1280 - 24 })).toBe('compact');
  });

  it('si ni así cabe, se apila', () => {
    expect(toolbarFit({ ...base, inner: 900 })).toBe('stacked');
  });

  it('el ancho natural suma hijos y huecos, sin los vacíos', () => {
    expect(rowNaturalWidth([100, 0, 50, 30], 12)).toBe(100 + 50 + 30 + 24);
    expect(rowNaturalWidth([], 12)).toBe(0);
  });
});

describe('MenuBar y CSS', () => {
  it('MenuBar mide la barra, marca data-fit y ofrece el menú recogido', () => {
    const menu = src('shell/MenuBar.tsx');
    expect(menu).toContain('data-fit={fit}');
    expect(menu).toContain('menubar-compact');
    expect(menu).toContain("submenu: m.items");
  });

  it('el CSS enseña uno u otro según data-fit, y el apilado ya no va por ancho fijo', () => {
    const shell = src('shell/shell.css');
    expect(shell).toMatch(/\.menubar\[data-fit='compact'\] > \.menu:not\(\.menubar-compact\)\s*\{\s*display: none;/);
    const native = src('theme/native.css');
    expect(native).not.toMatch(/@media \(max-width: 1180px\) \{\s*html\[data-style='soft'\] \.toolbar \{/);
    expect(native).toContain(".toolbar:has(> .menubar[data-fit='stacked'])");
  });

  it('H9: perder el foco cancela el Alt a secas (Alt+Tab no abre Archivo al volver)', () => {
    const menu = src('shell/MenuBar.tsx');
    expect(menu).toContain("window.addEventListener('blur', cancel)");
    expect(menu).toContain("window.removeEventListener('blur', cancel)");
  });
});
