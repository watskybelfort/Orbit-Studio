import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { INSTRUMENT_LABELS, type InstrumentKind } from '@orbit/core';
import { instrumentMenuItems, isKeyboardClick } from '../src/editors/rack/instrument-menu';

const ALL = Object.keys(INSTRUMENT_LABELS) as InstrumentKind[];

describe('menú «+ Añadir canal» (C-29 y C-21)', () => {
  it('cada instrumento lleva una línea que dice qué es', () => {
    const items = instrumentMenuItems(ALL);
    expect(items.map((i) => i.kind).sort()).toEqual([...ALL].sort());
    for (const item of items) expect(item.blurb.length).toBeGreaterThan(10);
  });

  it('el 808 sale primero y dice que es el 808', () => {
    const [first] = instrumentMenuItems(ALL);
    expect(first?.kind).toBe('sub808');
    expect(first?.blurb).toMatch(/808/);
  });

  it('un instrumento nuevo que no esté en el orden sale igual, al final', () => {
    const items = instrumentMenuItems([...ALL, 'theremin' as InstrumentKind]);
    expect(items.at(-1)?.kind).toBe('theremin');
  });

  it('Enter/Espacio (click con detail 0) abren; el clic de ratón ya lo atendió pointerdown', () => {
    expect(isKeyboardClick({ detail: 0 })).toBe(true);
    expect(isKeyboardClick({ detail: 1 })).toBe(false);
  });

  it('el botón se abre también con onClick, no solo con pointerdown', () => {
    const src = readFileSync(new URL('../src/editors/rack/ChannelRack.tsx', import.meta.url), 'utf8');
    const start = src.indexOf('aria-haspopup="menu"');
    expect(start).toBeGreaterThan(0);
    const btn = src.slice(start, src.indexOf("tr('+ Añadir canal'", start));
    expect(btn).toContain('onPointerDown');
    expect(btn).toMatch(/onClick=\{\(e\) => \{[\s\S]*isKeyboardClick\(e\)[\s\S]*toggleAddMenu/);
  });

  it('con el rack vacío solo hay un «Añadir canal»: el del hueco', () => {
    const src = readFileSync(new URL('../src/editors/rack/ChannelRack.tsx', import.meta.url), 'utf8');
    expect(src).toMatch(/project\.channelOrder\.length === 0 && soft && \(\s*<EmptyState/);
    expect(src).toMatch(/\(project\.channelOrder\.length > 0 \|\| !soft\) && \(\s*<button\s+className="rack-add-btn"\s+aria-haspopup="menu"/);
  });
});
