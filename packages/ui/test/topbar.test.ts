/** La barra de arriba (DIS-12): lo que se encoge, lo que se lee grabando y las miniaturas. */
import { describe, expect, it } from 'vitest';
import { BAR_BREAKPOINTS } from '../src/shell/compact-layout';
import { DESK, deskPreview } from '../src/shell/desk-preview';
import { BAR_EDITORS, editorNavKey, parseEditorNavKey } from '../src/shell/studio-nav-key';
import { WINDOW_CATALOG } from '../src/shell/window-catalog';
import { LAYOUT_PRESETS } from '../src/state/layouts';
import { projectName } from '../src/state/project-file';
import { WINDOW_IDS } from '../src/state/ui';
import { THEMES, contrast, inkContrast, paint, type Path } from './painted';
import { readSource } from './read-source';

describe('al estrechar', () => {
  it('el CSS encoge a los mismos anchos que dice el módulo', () => {
    const css = [...readSource('shell/topbar.css').matchAll(/@container barra \(max-width: (\d+)px\)/g)].map((m) => Number(m[1]));
    expect(css).toEqual(Object.values(BAR_BREAKPOINTS));
    expect([...css].sort((a, b) => b - a)).toEqual(css);
  });
});

describe.each(THEMES)('grabando, tema %s', (theme) => {
  const capsule = ".tb-capsule[data-phase='recording']";
  it.each([
    ['el tiempo de la toma', [capsule, '.tb-take', 'span.tb-clock']],
    ['«toma»', [capsule, '.tb-take', 'span.tb-clock', 'small']],
    ['el otro modo', [capsule, 'div.o-seg', "button[aria-checked='false']"]],
  ] as [string, Path][])('%s se lee', (_, path) => {
    expect(inkContrast(theme, ['.topbar', ...path])).toBeGreaterThanOrEqual(4.5);
  });

  it('el modo elegido se lee sobre su pulgar, y el pulgar se ve', () => {
    const seg = ['.topbar', capsule, 'div.o-seg'];
    const thumb = paint(theme, [...seg, '.o-seg::before']).fill;
    expect(contrast(paint(theme, [...seg, "button[aria-checked='true']"]).ink, thumb)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(thumb, paint(theme, seg).fill)).toBeGreaterThanOrEqual(3);
  });
});

describe('los escritorios en miniatura', () => {
  it.each(LAYOUT_PRESETS.map((p) => [p.name, p] as const))('%s: dentro del marco y sin pisarse', (_, preset) => {
    const tiles = deskPreview(preset);
    expect(tiles.length).toBeGreaterThanOrEqual(2);
    for (const t of tiles) {
      expect(Math.min(t.x, t.y)).toBeGreaterThanOrEqual(0);
      expect(t.x + t.width).toBeLessThanOrEqual(DESK.w);
      expect(t.y + t.height).toBeLessThanOrEqual(DESK.h);
      expect(Math.min(t.width, t.height)).toBeGreaterThan(4);
      for (const o of tiles) {
        if (o === t) continue;
        const apart = o.x >= t.x + t.width || t.x >= o.x + o.width || o.y >= t.y + t.height || t.y >= o.y + o.height;
        expect(apart).toBe(true);
      }
    }
  });
});

describe('las ventanas en la barra', () => {
  it('el segmentado solo mira sus cuatro: Exportar delante no lo apaga', () => {
    const windows = Object.fromEntries(WINDOW_IDS.map((id) => [id, { open: false, z: 0 }])) as Parameters<typeof editorNavKey>[0];
    Object.assign(windows, { mixer: { open: true, z: 2 }, export: { open: true, z: 9 } });
    expect(parseEditorNavKey(editorNavKey(windows, BAR_EDITORS)).front).toBe('mixer');
    expect(parseEditorNavKey(editorNavKey(windows)).front).toBe('export');
  });

  it('cada herramienta tiene su dibujo (DIS-27)', () => {
    const icons = WINDOW_IDS.map((id) => WINDOW_CATALOG[id].Icon);
    expect(new Set(icons).size).toBe(icons.length);
  });

  it('el proyecto se llama como su archivo y, sin él, como su título', () => {
    expect(projectName({ title: 'Otro', path: 'C:\\beats\\Neón.orbit' })).toBe('Neón');
    expect(projectName({ title: 'Otro', path: null })).toBe('Otro');
  });
});
