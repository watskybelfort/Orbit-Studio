/**
 * La barra superior cabe en una fila a 1280×720 (C-18 del crítico): los menús
 * se recogen en «≡ Menú» antes de partir el transporte. Y Alt+Tab no abre el
 * menú Archivo al volver (H9).
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CAPTION_MAX, CAPTION_TIGHT, captionWidths, rowNaturalWidth, toolbarFit, toolbarLayout, transportNaturalWidth } from '../src/shell/toolbar-fit';
import { readSuave } from './read-source';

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
    const native = readSuave();
    expect(native).not.toMatch(/@media \(max-width: 1180px\) \{\s*html\[data-style='soft'\] \.toolbar \{/);
    expect(native).toContain(".toolbar:has(> .menubar[data-fit='stacked'])");
  });

  it('H9: perder el foco cancela el Alt a secas (Alt+Tab no abre Archivo al volver)', () => {
    const menu = src('shell/MenuBar.tsx');
    expect(menu).toContain("window.addEventListener('blur', cancel)");
    expect(menu).toContain("window.removeEventListener('blur', cancel)");
  });
});

/**
 * C-18, segunda ronda: con una pista de voz, la línea «Próxima toma · compás
 * 2 · Voz» hacía que a 1280 el transporte no cupiera junto a «≡ Menú» y la
 * barra se iba a tres filas. Antes de apilar, se aprieta esa línea.
 */
describe('toolbarLayout: apretar antes de apilar', () => {
  const base = { fullMenus: 420, compactMenus: 76, gap: 16, inner: 1280 - 24 };

  it('sin la línea de la próxima toma no aprieta nada', () => {
    expect(toolbarLayout({ ...base, transport: 1000, saving: 0 })).toEqual({ fit: 'compact', squeeze: false });
  });

  it('con la línea, si apretada cabe, queda en una fila apretada', () => {
    const cap = captionWidths(200, 200);
    expect(cap.saving).toBe(200 - CAPTION_TIGHT);
    expect(toolbarLayout({ ...base, transport: 1000 + 200, saving: cap.saving })).toEqual({ fit: 'compact', squeeze: true });
  });

  it('si ni apretada cabe, se apila sin apretar', () => {
    expect(toolbarLayout({ ...base, transport: 1600, saving: 120 })).toEqual({ fit: 'stacked', squeeze: false });
  });

  it('mide la línea sin apretar aunque ya esté apretada (no oscila)', () => {
    // Apretada ocupa 110 pero su contenido mide 200: el transporte natural suma 90 más.
    expect(captionWidths(200, CAPTION_TIGHT)).toEqual({ natural: 200, extra: 200 - CAPTION_TIGHT, saving: 200 - CAPTION_TIGHT });
    expect(captionWidths(500, 230).natural).toBe(CAPTION_MAX);
  });

  it('el CSS aprieta a CAPTION_TIGHT y MenuBar marca data-squeeze', () => {
    expect(src('shell/shell.css')).toMatch(new RegExp(`data-squeeze='on'\\]\\) \\.rec-split__caption \\{\\s*max-width: ${CAPTION_TIGHT}px;`));
    expect(src('shell/MenuBar.tsx')).toContain("data-squeeze={squeeze ? 'on' : undefined}");
    expect(src('shell/record-menu.css')).toContain(`max-width: ${CAPTION_MAX}px;`);
  });
});

describe('transportNaturalWidth', () => {
  it('el espaciador se lleva su hueco aunque mida 0 (si no, faltan 12 px y la CPU cae de línea)', () => {
    expect(transportNaturalWidth([513, 367, 54, 18, 153], 12, 1)).toBe(513 + 367 + 54 + 18 + 153 + 5 * 12);
    expect(transportNaturalWidth([100, 50], 12, 0)).toBe(162);
    expect(transportNaturalWidth([], 12, 1)).toBe(0);
  });
});
