/**
 * V24-11: en la Playlist vacía, «Importar audio…» salía pegado al borde derecho
 * y cortado. El botón heredaba el `margin-left: auto` con el que «+ Pista» se va
 * al final de la barra, y es lo primero que se ve de un proyecto nuevo.
 */

import { describe, expect, it } from 'vitest';
import { styleOf } from './painted';

const PLAYLIST = ['.workspace', 'section.iw.popup', '.iw-body', '.playlist'];
const BAR = [...PLAYLIST, '.pl-toolbar'];
const marginLeft = (path: string[], style: 'soft' | 'classic') => styleOf('dark', path, 'margin-left', { style });

describe.each(['soft', 'classic'] as const)('Playlist, acabado %s', (style) => {
  it('sin clips, el botón de importar no se va al borde', () => {
    const margin = marginLeft([...PLAYLIST, '.pl-main', '.pl-canvas-wrap', '.pl-empty.pl-empty--hint', 'button.pl-add'], style);
    expect(margin ?? '0').toBe('0');
  });

  it('los de la selección van juntos', () => {
    expect(marginLeft([...BAR, '.pl-sel-group', 'button.pl-add'], style)).toBe('0');
  });
});

it('en Clásico, los de la barra siguen repartiéndose el hueco', () => {
  expect(marginLeft([...BAR, 'button.pl-add.pl-add--track'], 'classic')).toBe('auto');
});
