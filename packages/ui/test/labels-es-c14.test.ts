/**
 * C-14 del crítico (parte del shell): «Orbit Scope», «Browser» y «Riff
 * machine» salían en inglés con la interfaz en español.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PANEL_NAMES, WINDOW_CATALOG } from '../src/shell/window-catalog';

const src = (rel: string) => readFileSync(join(__dirname, '../src', rel), 'utf8');

describe('etiquetas del shell en español', () => {
  it('el Analizador y el panel de sonidos se nombran en español (en tests corre el español)', () => {
    expect(WINDOW_CATALOG.scope.name).toBe('Orbit Analizador');
    // El mismo nombre que el efecto analizador de core.
    expect(src('shell/window-catalog.ts')).toContain("name: tr('Orbit Analizador', 'Orbit Scope')");
    expect(PANEL_NAMES.browser.name).toBe('Navegador');
  });

  it('los nombres de FL siguen encontrándose por sus alias', () => {
    expect(WINDOW_CATALOG.scope.aliases).toContain('orbit scope');
    expect(PANEL_NAMES.browser.aliases).toContain('browser');
  });

  it('el catálogo de atajos traduce la Riff machine', () => {
    expect(src('shell/shortcuts-catalog.ts')).toContain("what: tr('Generador de riffs', 'Riff machine')");
  });
});
