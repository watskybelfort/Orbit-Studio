import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ACCENT_PRESETS } from '../src/theme/palette';
import { THEMES, contrast as contrastOf, paint, shapeContrast } from './painted';

/**
 * En el tema Claro los pasos vacíos del rack eran blanco sobre blanco (crítico
 * externo C-15). Su color sale de mezclar tokens del tema en `rack.css`; aquí se
 * resuelve esa mezcla con los valores reales de `theme/tokens.css` y se mide
 * el contraste (WCAG) contra el fondo de la fila.
 */
const tokens = readFileSync(new URL('../src/theme/tokens.css', import.meta.url), 'utf8');
const rack = readFileSync(new URL('../src/editors/rack/rack.css', import.meta.url), 'utf8');

function block(css: string, selector: string): string {
  const at = css.indexOf(selector);
  expect(at).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf('}', at));
}

function hex(body: string, name: string): [number, number, number] {
  const m = new RegExp(`${name}:\\s*#([0-9a-f]{6})`, 'i').exec(body);
  expect(m, name).not.toBeNull();
  const v = m![1]!;
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16)) as [number, number, number];
}

function mixPct(body: string, name: string): number {
  const m = new RegExp(`${name}:\\s*color-mix\\(in srgb, var\\(--text\\) (\\d+)%, var\\(--surface\\)\\)`).exec(body);
  expect(m, name).not.toBeNull();
  return Number(m![1]) / 100;
}

const mix = (a: number[], b: number[], t: number) => a.map((x, i) => x * t + b[i]! * (1 - t));
const lum = (c: number[]) => {
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

/**
 * DIS-06: lo de arriba vigilaba un borde que no se dibuja. El acabado suave —el
 * de fábrica— repinta el paso desde `theme/suave/`, y ahí se quedaba entre
 * 1,13 y 1,38:1. Esto mide lo que acaba en pantalla, venga de la hoja que venga.
 */
describe('la rejilla de pasos, tal como se pinta', () => {
  const RACK = ['.workspace', 'section.iw.popup', '.iw-body', '.rack'];
  const steps = (row = '') => [...RACK, '.rack-rows', '.rack-loose', `.rack-row${row}`, '.rack-steps'];
  const bars = [...RACK, '.rack-graph', '.rack-graph-bars'];

  describe.each(THEMES)('tema %s', (theme) => {
    it.each([
      ['en reposo', ''],
      ['con el ratón encima', ':hover'],
      ['elegida', '.sel'],
    ])('en una fila %s, el paso vacío se ve (≥ 1,5) y el otro grupo más (≥ 1,9)', (_, row) => {
      expect(shapeContrast(theme, [...steps(row), '.step.ga'])).toBeGreaterThanOrEqual(1.5);
      expect(shapeContrast(theme, [...steps(row), '.step.gb'])).toBeGreaterThanOrEqual(1.9);
    });

    it('la rejilla de fuerza se ve igual que la de pasos', () => {
      expect(shapeContrast(theme, [...bars, '.rack-gcell.ga'])).toBeGreaterThanOrEqual(1.5);
      expect(shapeContrast(theme, [...bars, '.rack-gcell.gb'])).toBeGreaterThanOrEqual(1.9);
    });

    it.each(ACCENT_PRESETS)('encendido en %s no se confunde con un paso vacío', (color) => {
      const vars = { '--ch': color };
      const empty = paint(theme, [...steps(), '.step.gb']).fill;
      expect(contrastOf(paint(theme, [...steps(), '.step.gb', '.step-fill'], { vars }).fill, empty)).toBeGreaterThanOrEqual(1.6);
      expect(contrastOf(paint(theme, [...bars, '.rack-gcell.gb', '.rack-gbar'], { vars }).fill, empty)).toBeGreaterThanOrEqual(1.6);
    });
  });
});

describe('pasos vacíos del rack en el tema Claro (C-15)', () => {
  const light = block(tokens, "html[data-theme='light'] {");
  const text = hex(light, '--text');
  const surface = hex(light, '--surface');
  const bg = hex(light, '--bg');
  const steps = block(rack, "html[data-theme='light'] .rack {");

  it('el borde de un paso se distingue de la fila (≥ 2:1 contra superficie y fondo)', () => {
    const border = mix(text, surface, mixPct(steps, '--rack-step-border'));
    expect(contrast(border, surface)).toBeGreaterThanOrEqual(2);
    expect(contrast(border, bg)).toBeGreaterThanOrEqual(2);
    // Antes: el --border del tema, ~1,4:1.
    expect(contrast(hex(light, '--border'), surface)).toBeLessThan(1.5);
  });

  it('los dos tonos de grupo no son blanco y se distinguen entre sí', () => {
    const a = mix(text, surface, mixPct(steps, '--rack-step-a'));
    const b = mix(text, surface, mixPct(steps, '--rack-step-b'));
    expect(contrast(a, surface)).toBeGreaterThan(1.1);
    expect(contrast(b, a)).toBeGreaterThan(1.1);
  });

  it('las celdas usan las variables del rack, no las superficies a secas', () => {
    expect(block(rack, '.step.ga {')).toContain('var(--rack-step-a)');
    expect(block(rack, '.step.gb {')).toContain('var(--rack-step-b)');
    expect(block(rack, '.step {')).toContain('var(--rack-step-border)');
  });
});
