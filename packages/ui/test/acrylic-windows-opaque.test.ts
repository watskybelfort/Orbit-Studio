/**
 * C-15 del crítico: en Acrílico las ventanas internas dejaban ver la de
 * detrás, y en los tres temas la rendija entre el rack y el Piano Roll
 * enseñaba la Playlist de debajo. El vidrio queda para el escritorio; las
 * ventanas son opacas y los predefinidos las pegan.
 */

import { describe, expect, it } from 'vitest';
import { buildComposeLayout, LAYOUT_PRESETS } from '../src/state/layouts';
import { paint, styleOf } from './painted';

const WINDOW = ['.workspace', 'section.iw.popup'];
const MENU = ['body', '.menu-dropdown.popup'];

describe('acrílico: ventanas internas opacas', () => {
  it.each(['classic', 'soft'] as const)('en %s la ventana tapa lo que tiene debajo, y sin desenfoque', (style) => {
    // Opaca: cambiar lo que hay detrás no cambia lo que se ve.
    const over = (bg: string) => paint('acrylic', [`.${bg}`, ...WINDOW], { style }).fill.map(Math.round);
    expect(over('app-main')).toEqual(over('nada'));
    expect(styleOf('acrylic', WINDOW, 'background', { style })).not.toContain('transparent');
    expect(styleOf('acrylic', WINDOW, 'backdrop-filter', { style }) ?? 'none').toBe('none');
  });

  it('el desenfoque sigue en los menús', () => {
    expect(styleOf('acrylic', MENU, 'backdrop-filter', { style: 'classic' })).toContain('blur(');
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
