import { describe, expect, it } from 'vitest';
import { ACCENT_PRESETS } from '../src/theme/palette';
import { THEMES, contrast as contrastOf, paint, shapeContrast } from './painted';

/**
 * DIS-06: la prueba de antes vigilaba un borde que no se dibuja. El acabado suave —el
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

/**
 * En el tema Claro los pasos vacíos del rack eran blanco sobre blanco (crítico
 * externo C-15). Clásico los sigue pintando desde `rack.css`, con su borde.
 */
describe('pasos vacíos del rack en el tema Claro, en Clásico (C-15)', () => {
  const RACK = ['.workspace', 'section.iw.popup', '.iw-body', '.rack', '.rack-rows', '.rack-loose', '.rack-row', '.rack-steps'];
  const step = (group: string) => paint('light', [...RACK, `.step.${group}`], { style: 'classic' });

  it('el borde de un paso se distingue de la fila (≥ 2:1)', () => {
    expect(contrastOf(step('ga').edge, step('ga').behind)).toBeGreaterThanOrEqual(2);
    expect(contrastOf(step('gb').edge, step('gb').behind)).toBeGreaterThanOrEqual(2);
  });

  it('los dos tonos de grupo no son blanco y se distinguen entre sí', () => {
    const [a, b] = [step('ga'), step('gb')];
    expect(contrastOf(a.fill, a.behind)).toBeGreaterThan(1.1);
    expect(contrastOf(b.fill, a.fill)).toBeGreaterThan(1.1);
  });
});
