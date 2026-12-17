/**
 * Vista de notas de los clips de patrón: se calcula una vez por proyecto y se
 * rehace en cuanto cambia, aunque el patrón sea el MISMO objeto (el store muta
 * en sitio).
 */
import { describe, expect, it } from 'vitest';
import { buildPatternPreview, PatternPreviewCache, type PreviewPattern } from '../src/editors/playlist/pattern-preview';

function pattern(): PreviewPattern & { notes: Record<string, { start: number; duration: number; key: number }[]> } {
  return {
    notes: {
      kick: [{ start: 0, duration: 1, key: 36 }],
      hat: [
        { start: 0, duration: 0.25, key: 42 },
        { start: 0.5, duration: 0.25, key: 46 },
      ],
    },
  };
}

describe('buildPatternPreview', () => {
  it('aplana todos los canales y mide el rango', () => {
    const pv = buildPatternPreview(pattern());
    expect(pv.notes).toHaveLength(3);
    expect(pv.min).toBe(36);
    expect(pv.span).toBe(10);
  });

  it('una sola tecla (o ninguna) no divide por cero', () => {
    expect(buildPatternPreview({ notes: { a: [{ start: 0, duration: 1, key: 60 }] } }).span).toBe(1);
    expect(buildPatternPreview(undefined)).toMatchObject({ notes: [], span: 1 });
  });
});

describe('PatternPreviewCache', () => {
  it('el mismo proyecto: se calcula una vez aunque se pinte mil veces', () => {
    const cache = new PatternPreviewCache();
    const project = {};
    const pat = pattern();
    for (let i = 0; i < 1000; i++) cache.get(project, 'p1', pat);
    expect(cache.builds).toBe(1);
  });

  it('una nota editada EN SITIO aparece al llegar la foto nueva del proyecto', () => {
    const cache = new PatternPreviewCache();
    const pat = pattern();
    const v1 = {};
    expect(cache.get(v1, 'p1', pat).notes).toHaveLength(3);
    // El store muta el patrón en sitio: mismo objeto, otra nota.
    pat.notes['kick']!.push({ start: 2, duration: 1, key: 30 });
    const v2 = {}; // useProject() entrega una foto nueva por versión
    const pv = cache.get(v2, 'p1', pat);
    expect(pv.notes).toHaveLength(4);
    expect(pv.min).toBe(30);
    expect(cache.builds).toBe(2);
  });

  it('si el id pasa a apuntar a otro patrón se recalcula, y un id que falta da una vista vacía', () => {
    const cache = new PatternPreviewCache();
    const project = {};
    cache.get(project, 'p1', pattern());
    const other = { notes: { a: [{ start: 0, duration: 1, key: 70 }] } };
    expect(cache.get(project, 'p1', other).min).toBe(70);
    expect(cache.get(project, 'nope', undefined).notes).toEqual([]);
  });
});
