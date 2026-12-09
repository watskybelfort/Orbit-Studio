/**
 * F11 = pantalla completa. La atiende el proceso principal (`before-input-event`
 * en apps/desktop), así que funciona con el foco en un campo de texto. Aquí se
 * comprueba que la lista de atajos la enseña y que `useShortcuts` no se la
 * queda: si algún día la cazara con `preventDefault`, no llegaría al main.
 */
import { describe, expect, it } from 'vitest';
import { SHORTCUTS } from '../src/shell/shortcuts-catalog';
import { readSource, readText } from './read-source';
import { fileURLToPath } from 'node:url';

describe('F11 · Pantalla completa', () => {
  it('está en Ayuda → Atajos, con el mismo nombre que Ver → Pantalla completa', () => {
    const rows = SHORTCUTS.flatMap((g) => g.rows);
    expect(rows).toContainEqual({ keys: 'F11', what: 'Pantalla completa' });
  });

  it('useShortcuts no intercepta F11', () => {
    const hook = readSource('hooks/useShortcuts.ts');
    expect(hook).not.toContain("'F11'");
  });

  it('el main la atiende antes que el renderer', () => {
    const main = readText(fileURLToPath(new URL('../../../apps/desktop/src/main/index.ts', import.meta.url)));
    expect(main).toMatch(/before-input-event[\s\S]{0,200}input\.key === 'F11'[\s\S]{0,120}setFullScreen/);
  });
});
