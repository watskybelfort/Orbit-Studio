/**
 * C-15 del crítico: en Acrílico las ventanas internas dejaban ver la de
 * detrás, y en los tres temas la rendija entre el rack y el Piano Roll
 * enseñaba la Playlist de debajo. El vidrio queda para el escritorio; las
 * ventanas son opacas y los predefinidos las pegan.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildComposeLayout, LAYOUT_PRESETS } from '../src/state/layouts';
import { readSuave } from './read-source';

const css = (rel: string) => readFileSync(join(__dirname, '../src', rel), 'utf8');

describe('acrílico: ventanas internas opacas', () => {
  it('clásico y suave pintan la ventana con el tinte del vidrio, sin alfa', () => {
    expect(css('theme/tokens.css')).toMatch(/html\[data-theme='acrylic'\] \.popup\.iw \{\s*background: var\(--glass-tint\);/);
    const native = readSuave();
    expect(native).toMatch(/html\[data-style='soft'\]\[data-theme='acrylic'\] \.iw \{\s*background: var\(--glass-tint\);/);
    expect(native).not.toContain('var(--glass-tint) 96%');
  });

  it('el blur sigue solo en popups que no son ventanas', () => {
    expect(css('theme/tokens.css')).toMatch(/\.popup:not\(\.iw\) \{\s*-webkit-backdrop-filter/);
  });
});

describe('sin rendijas entre ventanas de un predefinido', () => {
  const area = { w: 2400, h: 1000 };

  it('Componer: rack y Piano Roll se tocan (lado a lado y apilados)', () => {
    const side = buildComposeLayout(area, { steps: 16, melodic: true });
    expect(side['pianoRoll']!.x).toBe(side['channelRack']!.x + side['channelRack']!.w);
    const stacked = buildComposeLayout({ w: 1040, h: 600 }, { steps: 16, melodic: true });
    expect(stacked['pianoRoll']!.y).toBe(stacked['channelRack']!.y + stacked['channelRack']!.h);
  });

  it('Mezclar y Grabar voz: Playlist y Mixer se tocan', () => {
    for (const id of ['mezclar', 'grabar-voz']) {
      const w = LAYOUT_PRESETS.find((p) => p.id === id)!.build(area);
      expect(w['mixer']!.y).toBe(w['playlist']!.y + w['playlist']!.h);
    }
    const voz = LAYOUT_PRESETS.find((p) => p.id === 'grabar-voz')!.build(area);
    expect(voz['prompter']!.x).toBe(voz['playlist']!.x + voz['playlist']!.w);
  });
});
