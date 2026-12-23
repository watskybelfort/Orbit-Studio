/** Con 32 pasos o más, nombre y mandos se quedan al desplazar el rack de lado (`usePinnedLead`). */
import { describe, expect, it } from 'vitest';
import { styleOf } from './painted';

const lead = (rack: string) => ['.workspace', 'section.iw.popup', '.iw-body', rack, '.rack-rows', '.rack-loose', '.rack-row', '.rack-row-lead'];

describe('lo fijo del rack', () => {
  it('se fija con sitio, y sin sitio no: taparía los pasos', () => {
    expect(styleOf('dark', lead('.rack[data-pinned]'), 'position')).toBe('sticky');
    expect(styleOf('dark', lead('.rack'), 'position')).not.toBe('sticky');
  });

  it('lleva fondo solo cuando le pasan pasos por debajo', () => {
    for (const theme of ['dark', 'light', 'acrylic'] as const) {
      expect(styleOf(theme, lead('.rack[data-pinned][data-scrolled]'), 'background'), theme).toContain('gradient');
      expect(styleOf(theme, lead('.rack[data-pinned]'), 'background') ?? '', theme).not.toContain('gradient');
    }
  });
});
