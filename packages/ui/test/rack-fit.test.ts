/** El rack mide lo que lleva (DIS-19). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dockedBelow, followRows, RACK_HEIGHTS, rackHeightFor, rackLines } from '../src/editors/rack/rack-fit';
import { buildComposeLayout, LAYOUT_PRESETS, RACK_ROW_METRICS } from '../src/state/layouts';
import { styleOf } from './painted';

const RACK = ['.workspace', 'section.iw.popup', '.iw-body', '.rack'];

describe('el alto del rack', () => {
  it('son las medidas que se pintan', () => {
    const height = (...path: string[]) => styleOf('dark', [...RACK, ...path], 'height');
    expect(height('.rack-head')).toBe(`${RACK_HEIGHTS.head}px`);
    expect(height('.rack-columns')).toBe(`${RACK_HEIGHTS.columns}px`);
    expect(height('.rack-addrow')).toBe(`${RACK_HEIGHTS.add}px`);
    expect(height('.rack-rows', '.rack-group', '.rack-group-head')).toBe(`${RACK_HEIGHTS.group}px`);
    expect(styleOf('dark', [...RACK, '.rack-filters'], 'min-height')).toBe(`${RACK_HEIGHTS.filters}px`);
  });

  it('y el ancho hasta los pasos es el que cuenta el reparto de las ventanas', () => {
    const css = readFileSync(join(__dirname, '../src/theme/suave/10-rack.css'), 'utf8');
    const base = readFileSync(join(__dirname, '../src/editors/rack/rack.css'), 'utf8');
    const px = (name: string) => Number(new RegExp(`${name}:\\s*(\\d+)px`).exec(css)?.[1] ?? new RegExp(`${name}:\\s*(\\d+)px`).exec(base)?.[1]);
    expect(px('--rack-row-h')).toBe(RACK_HEIGHTS.row);
    expect(px('--rack-led') + px('--rack-knob') * 2 + px('--rack-name-w') + px('--rack-mix-w') + 20 + px('--rack-gap') * 6)
      .toBe(RACK_ROW_METRICS.lead);
  });

  it('una carpeta plegada no cuenta sus canales', () => {
    const channel = (groupId?: string) => ({ groupId }) as never;
    const project = {
      channelOrder: ['a', 'b', 'c', 'ido'],
      channels: { a: channel('g'), b: channel('g'), c: channel() },
      channelGroups: { g: { collapsed: true } as never },
      channelGroupOrder: ['g', 'ida'],
    };
    expect(rackLines(project)).toEqual({ rows: 1, groups: 1 });
    project.channelGroups.g = { collapsed: false } as never;
    expect(rackLines(project)).toEqual({ rows: 3, groups: 1 });
  });

  it('seis canales no llegan a 420 px', () => {
    expect(rackHeightFor({ rows: 6, groups: 0 })).toBeLessThan(420);
  });
});

describe('al añadir o quitar canales', () => {
  const box = { x: 12, y: 12, w: 700, h: 400 };

  it('la ventana los sigue si medía lo justo, y se queda si alguien la cambió', () => {
    expect(followRows(box, 400, 440, [], 1000, 200)).toBe(440);
    expect(followRows(box, 440, 400, [], 1000, 200)).toBeNull();
    expect(followRows({ ...box, h: 900 }, 400, 440, [], 1000, 200)).toBeNull();
  });

  it('de más canales de los que caben a dos: también encoge', () => {
    expect(followRows({ ...box, h: 976 }, 1200, 300, [], 1000, 200)).toBe(300);
    expect(followRows({ ...box, h: 700 }, 1200, 300, [], 1000, 200)).toBeNull();
  });

  it('no tapa lo de debajo ni se sale del escritorio; lo de al lado no la frena', () => {
    const below = { x: 12, y: 430, w: 700, h: 300 };
    const beside = { x: 712, y: 430, w: 700, h: 300 };
    expect(followRows(box, 400, 600, [below], 1000, 200)).toBe(418);
    expect(followRows(box, 400, 600, [beside], 1000, 200)).toBe(600);
    expect(followRows(box, 400, 600, [], 500, 200)).toBe(476);
    expect(followRows(box, 400, 600, [{ ...below, y: 412 }], 1000, 200)).toBeNull();
  });
});

describe('en los repartos', () => {
  const area = { w: 1900, h: 950 };
  const content = { steps: 16, melodic: true };

  it('el rack no pasa de lo que lleva, y sin medida llena su hueco (Clásico)', () => {
    expect(buildComposeLayout(area, { ...content, rackH: 412 })['channelRack']!.h).toBe(412);
    expect(buildComposeLayout(area, { ...content, rackH: 3000 })['channelRack']!.h).toBe(926);
    expect(buildComposeLayout(area, content)['channelRack']!.h).toBe(926);
  });

  it('apilado, lo que no usa el rack se lo queda el Piano Roll', () => {
    const small = { w: 1000, h: 900 };
    const got = buildComposeLayout(small, { ...content, rackH: 300 });
    expect(got['channelRack']!.h).toBe(300);
    expect(got['pianoRoll']!.y).toBe(312);
    expect(got['pianoRoll']!.y + got['pianoRoll']!.h).toBe(small.h - 12);
  });

  it('el Editor de canal debajo es una opción aparte, y va pegado al rack', () => {
    const preset = LAYOUT_PRESETS.find((p) => p.id === 'componer-sonido')!;
    expect(preset.variant).toBe(true);
    const got = preset.build(area);
    const [rack, editor] = [got['channelRack']!, got['channelEditor']!];
    expect(editor.h).toBeGreaterThanOrEqual(320);
    expect(editor.y + editor.h).toBe(area.h - 12);
    expect(dockedBelow(rack, editor)).toBe(true);
    expect(dockedBelow(rack, { ...editor, x: editor.x + 40 })).toBe(false);
    // Sin sitio, el reparto de siempre.
    expect(preset.build({ w: 1000, h: 500 })['channelEditor']).toBeUndefined();
  });
});
