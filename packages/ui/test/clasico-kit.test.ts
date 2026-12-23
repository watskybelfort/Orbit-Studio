/**
 * «Clásico» no cambia de aspecto: una pieza del kit sin su `classic` toma sola la forma de
 * los controles de la v3.24 (`kit/clasico.css`), esté en la pantalla que esté.
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { styleOf, THEMES, type Path } from './painted';
import { readText } from './read-source';

const SRC = join(__dirname, '../src');
const WINDOW: Path = ['.workspace', 'section.iw.popup', '.iw-body'];
const at = (style: 'soft' | 'classic', path: Path, property: string, theme = THEMES[0]!) => styleOf(theme, [...WINDOW, ...path], property, { style });

/** Cómo era cada una en la v3.24. */
const LOOKS: Record<string, [Path, Record<string, string>]> = {
  Button: [['button.o-btn'], { 'border-radius': '6px', height: '26px', 'corner-shape': 'round' }],
  IconButton: [['button.o-ib'], { 'border-radius': '6px', height: '26px', 'corner-shape': 'round' }],
  Segmented: [['.o-seg'], { 'border-radius': '7px', padding: '2px' }],
  PopupButton: [['select.o-sel'], { 'border-radius': '6px', appearance: 'auto', padding: '4px 8px' }],
  Switch: [['button.o-sw'], { width: '38px', height: '20px' }],
  Field: [['.o-fld'], { 'border-radius': '6px' }],
  SearchField: [['.o-fld'], { 'border-radius': '6px' }],
  Choices: [['.o-cards', 'button.o-card'], { 'border-radius': '6px' }],
  Chips: [['.o-chips', 'button.o-chip'], { 'border-radius': '6px' }],
  ListGroup: [['.o-grp', '.o-list'], { 'border-radius': '8px' }],
  EmptyState: [['.o-empty'], { padding: '14px' }],
  Progress: [['.o-prog'], { height: '4px' }],
};

/** Estas van dentro de otra, o quien las usa solo las pone en Suave o con su `classic`. */
const INSIDE = ['ListRow', 'ListButton', 'SwitchRow', 'Form', 'More', 'Tile', 'Sheet', 'Slider', 'SearchList', 'Notice'];

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.tsx') ? [join(dir, e.name)] : []));

describe('las piezas del kit en Clásico', () => {
  it.each(Object.entries(LOOKS))('%s', (_, [path, expected]) => {
    for (const [property, value] of Object.entries(expected)) {
      expect(at('classic', path, property), property).toBe(value);
    }
    expect(Object.entries(expected).some(([property, value]) => at('soft', path, property) !== value), 'en Suave es otra').toBe(true);
  });

  it('toda pieza que usa una pantalla tiene su forma clásica', () => {
    const used = new Set<string>();
    for (const file of files(SRC).filter((f) => !/[\\/]kit[\\/]/.test(f)))
      for (const [, names] of readText(file).matchAll(/import \{([^}]*)\} from '(?:\.\.?\/)+kit'/g))
        for (const name of names!.split(',').map((n) => n.trim())) if (/^[A-Z]/.test(name)) used.add(name);
    expect(used.size).toBeGreaterThan(8);
    expect([...used].filter((name) => !LOOKS[name] && !INSIDE.includes(name))).toEqual([]);
  });

  it('cada pieza carga la hoja, y la hoja no toca Suave', () => {
    for (const file of files(join(SRC, 'kit')).filter((f) => readText(f).includes("'./kit.css'"))) expect(readText(file), file).toContain("'./clasico.css'");
    const css = readText(join(SRC, 'kit/clasico.css')).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*@layer kit \{/, '');
    for (const [, selector] of css.matchAll(/([^{}]+)\{/g))
      for (const one of selector!.trim().split(/,\s*(?=html)/)) expect(one).toMatch(/^html\[data-style='classic'\]/);
  });
});
