/**
 * «Componer» enseña el patrón entero en el Channel Rack (C-01 del crítico).
 *
 * En un ultrawide el rack salía con ~340 px y el Piano Roll con el 75 %: se
 * veían 7 de 16 pasos. Ahora el rack mide lo que pide el patrón, el Piano Roll
 * no se lleva más de la mitad si no hay melodía, y donde no caben lado a lado
 * se apilan en vez de recortar el rack.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createEmptyProject, type Project } from '@orbit/core';
import {
  buildComposeLayout,
  composeContentOf,
  rackWidthForSteps,
  RACK_ROW_METRICS,
} from '../src/state/layouts';
import { PRESET_EDITOR_MINIMUMS } from '../src/shell/window-bounds';

const DRUMS = { steps: 16, melodic: false };
const MELODY = { steps: 16, melodic: true };

function overlaps(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) {
  return !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
}

describe('rackWidthForSteps', () => {
  it('las medidas son las de rack.css', () => {
    const css = readFileSync(join(__dirname, '../src/editors/rack/rack.css'), 'utf8');
    const px = (name: string) => Number(new RegExp(`${name}:\\s*(\\d+)px`).exec(css)?.[1]);
    const lead = px('--rack-led') + px('--rack-knob') * 2 + px('--rack-name-w') + px('--rack-mix-w') + 20 + px('--rack-gap') * 6;
    expect(lead).toBe(RACK_ROW_METRICS.lead);
    expect(px('--rack-step-gap')).toBe(RACK_ROW_METRICS.stepGap);
    expect(px('--rack-group-gap')).toBe(RACK_ROW_METRICS.groupGap);
    // `.rack-rows { padding: 8px 10px }` + `.rack-row { padding: 3px 6px }`.
    expect(/\.rack-rows \{[^}]*padding: 8px 10px;/.test(css)).toBe(true);
    expect(/\.rack-row \{[^}]*padding: 3px 6px;/.test(css)).toBe(true);
    expect(RACK_ROW_METRICS.padding).toBe(10 * 2 + 6 * 2);
  });

  it('16 pasos caben con holgura y 32 piden más', () => {
    expect(rackWidthForSteps(16)).toBeGreaterThan(620);
    expect(rackWidthForSteps(16)).toBeLessThan(800);
    expect(rackWidthForSteps(32)).toBeGreaterThan(rackWidthForSteps(16) + 16 * 20);
  });
});

describe('buildComposeLayout', () => {
  it('en un ultrawide el rack enseña el patrón entero y, sin melodía, se lleva la mitad', () => {
    const area = { w: 3200, h: 1200 };
    const got = buildComposeLayout(area, DRUMS);
    expect(got['channelRack']!.w).toBeGreaterThanOrEqual(rackWidthForSteps(16));
    expect(got['pianoRoll']!.w).toBeLessThanOrEqual(area.w / 2);
    expect(overlaps(got['channelRack']!, got['pianoRoll']!)).toBe(false);
  });

  it('con melodía el Piano Roll se queda con más, pero el rack sigue entero', () => {
    const area = { w: 3200, h: 1200 };
    const got = buildComposeLayout(area, MELODY);
    expect(got['channelRack']!.w).toBeGreaterThanOrEqual(rackWidthForSteps(16));
    expect(got['pianoRoll']!.w).toBeGreaterThan(area.w / 2);
  });

  it('un patrón largo ensancha el rack', () => {
    const area = { w: 3200, h: 1200 };
    const got = buildComposeLayout(area, { steps: 64, melodic: true });
    expect(got['channelRack']!.w).toBeGreaterThanOrEqual(rackWidthForSteps(64));
  });

  it('en un portátil los apila: rack arriba a lo ancho, Piano Roll debajo', () => {
    const area = { w: 1040, h: 600 };
    const got = buildComposeLayout(area, MELODY);
    const rack = got['channelRack']!;
    const piano = got['pianoRoll']!;
    expect(rack.w).toBeGreaterThanOrEqual(rackWidthForSteps(16));
    expect(piano.open).toBe(true);
    expect(piano.y).toBeGreaterThanOrEqual(rack.y + rack.h);
    expect(piano.y + piano.h).toBeLessThanOrEqual(area.h);
    expect(overlaps(rack, piano)).toBe(false);
  });

  it('sin alto para apilar ni ancho para el lado a lado, solo el rack', () => {
    const got = buildComposeLayout({ w: 700, h: 400 }, MELODY);
    expect(got['channelRack']!.open).toBe(true);
    expect(got['pianoRoll']).toBeUndefined();
  });

  it('el reparto sigue al tamaño: al ensanchar vuelve el lado a lado', () => {
    const narrow = buildComposeLayout({ w: 1100, h: 700 }, DRUMS);
    expect(narrow['pianoRoll']!.y).toBeGreaterThan(narrow['channelRack']!.y);
    const wide = buildComposeLayout({ w: 2400, h: 700 }, DRUMS);
    expect(wide['pianoRoll']!.x).toBeGreaterThan(wide['channelRack']!.x + wide['channelRack']!.w - 1);
    for (const layout of [narrow, wide]) {
      expect(layout['pianoRoll']!.w).toBeGreaterThanOrEqual(PRESET_EDITOR_MINIMUMS.pianoRoll.w);
    }
  });
});

describe('composeContentOf', () => {
  function project(): Project {
    return createEmptyProject();
  }

  it('un proyecto vacío: 16 pasos y sin melodía', () => {
    const p = project();
    const got = composeContentOf(p, null);
    expect(got.melodic).toBe(false);
    expect(got.steps).toBe(Math.max(1, Math.round((p.patterns[p.patternOrder[0]!]?.length ?? 4) * 4)));
  });

  it('una nota larga cuenta como melodía aunque el canal sea un sample', () => {
    const p = project();
    const patternId = p.patternOrder[0]!;
    const pattern = p.patterns[patternId]!;
    const withNote: Project = {
      ...p,
      patterns: {
        ...p.patterns,
        [patternId]: { ...pattern, notes: { ch: [{ id: 'n', pitch: 36, start: 0, duration: 2, velocity: 1 } as never] } },
      },
    };
    expect(composeContentOf(withNote, patternId).melodic).toBe(true);
  });
});
