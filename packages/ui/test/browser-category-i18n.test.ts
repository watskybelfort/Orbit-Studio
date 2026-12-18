import { describe, expect, it } from 'vitest';
import { readSource } from './read-source';

describe('06-20: categorías del Browser en el idioma de la interfaz', () => {
  it('usa categoryLabel (sigue el idioma) y no la tabla solo en español', () => {
    const src = readSource('browser/Browser.tsx');
    expect(src).not.toContain('CATEGORY_LABELS');
    expect(src).toContain('<span className="browser-cat-name">{categoryLabel(category)}</span>');
    expect(src).toContain('labelOf={categoryLabel}');
    // Sin artículo pegado: «the Instrumentos» / «los Percusión latina».
    expect(src).not.toMatch(/`the \$\{/);
    expect(src).not.toMatch(/`los \$\{/);
  });
});
