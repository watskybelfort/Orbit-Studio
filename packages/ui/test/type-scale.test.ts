/**
 * C-19 del crítico: diez tamaños de letra (8,5…13 px) y una interfaz diminuta
 * en un monitor grande. Una escala de cinco pasos en tokens, y un tamaño de
 * interfaz de partida según la pantalla que no pisa el que elija el usuario.
 * H17: `--font-mono` y la escala de apilado existen como tokens.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appearanceFromSettings, suggestedUiScale } from '../src/theme/appearance';
import { styleOf } from './painted';

const SRC = join(__dirname, '../src');
const cssIn = (dir: string) =>
  readdirSync(join(SRC, dir)).filter((f) => f.endsWith('.css')).map((f) => ({ f: `${dir}/${f}`, s: readFileSync(join(SRC, dir, f), 'utf8') }));

describe('escala tipográfica', () => {
  const tokens = readFileSync(join(SRC, 'theme/tokens.css'), 'utf8');

  it('cinco pasos: en suave nada baja de 11 px, y Clásico conserva los suyos', () => {
    const steps = (style: 'soft' | 'classic') => ['2xs', 'xs', 'sm', 'md', 'lg'].map((s) => styleOf('dark', [], `--text-${s}`, { style }));
    expect(steps('soft')).toEqual(['11px', '11px', '12px', '13px', '15px']);
    expect(steps('classic')).toEqual(['10px', '11px', '12px', '13px', '15px']);
  });

  it('el shell y el tema no escriben tamaños de texto a mano (solo números de pantalla ≥ 18 px)', () => {
    const offenders: string[] = [];
    for (const { f, s } of [...cssIn('shell'), ...cssIn('theme'), ...cssIn('theme/suave')]) {
      for (const m of s.matchAll(/font-size: ([\d.]+)px/g)) {
        if (Number(m[1]) < 18) offenders.push(`${f}: ${m[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('H17: --font-mono y la escala de z-index son tokens', () => {
    expect(tokens).toMatch(/--font-mono: [^;]*monospace;/);
    for (const z of ['--z-menu', '--z-banner', '--z-toast', '--z-palette', '--z-portal']) {
      expect(tokens).toContain(`${z}:`);
    }
  });
});

describe('H17 fuera del shell: los overlays usan la escala', () => {
  it('Sala, Navegador, Claude y los menús por portal leen los tokens', () => {
    const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8');
    expect(read('collab/collab.css')).toContain('z-index: var(--z-banner);');
    expect(read('collab/collab.css')).toContain('font-family: var(--font-mono);');
    expect(read('browser/browser.css')).not.toMatch(/z-index: \d{3,}/);
    expect(read('claude/claude.css')).not.toContain('var(--font-mono, monospace)');
    expect(read('widgets/MenuPortal.tsx')).toContain('zIndex: MENU_Z_VAR');
  });

  it('el número de MenuPortal coincide con --z-portal', async () => {
    const { MENU_Z } = await import('../src/widgets/MenuPortal');
    const tokens = readFileSync(join(SRC, 'theme/tokens.css'), 'utf8');
    expect(tokens).toContain(`--z-portal: ${MENU_Z};`);
  });
});

describe('tamaño de interfaz de partida', () => {
  it('un portátil y un 1080p se quedan al 100 %', () => {
    expect(suggestedUiScale({ width: 1280, height: 720 })).toBe(1);
    expect(suggestedUiScale({ width: 1920, height: 1080 })).toBe(1);
  });

  it('un 3440×1440 al 100 % crece; un 4K al 100 % llega al máximo', () => {
    expect(suggestedUiScale({ width: 3440, height: 1440 })).toBeCloseTo(1.15, 5);
    expect(suggestedUiScale({ width: 3840, height: 2160 })).toBe(1.5);
  });

  it('un ultrapanorámico no crece por ancho', () => {
    expect(suggestedUiScale({ width: 5120, height: 1080 })).toBe(1);
  });

  it('sin pantalla conocida, 100 %', () => {
    expect(suggestedUiScale(null)).toBe(1);
  });

  it('solo se propone si el usuario no eligió: lo suyo manda', () => {
    const big = { width: 3440, height: 1440 };
    expect(appearanceFromSettings({}, big).scale).toBeCloseTo(1.15, 5);
    expect(appearanceFromSettings({ uiScale: 1 }, big).scale).toBe(1);
    expect(appearanceFromSettings({ uiScale: 0.9 }, big).scale).toBe(0.9);
  });
});
