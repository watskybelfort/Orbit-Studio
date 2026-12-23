/**
 * El Piano Roll arranca en la tonalidad del tema y recuerda su vista.
 *
 * Antes: Fa menor fijo (`useState(5)`) y zoom, rejilla y scroll de fábrica en
 * cada apertura. La regla pura se prueba en `scale-default.ts`; el cableado del
 * `.tsx`, leyendo su fuente (convención del repo: sin jsdom).
 */

import { describe, expect, it } from 'vitest';
import { FALLBACK_SCALE, projectKeySignature, scaleFromProjectKey } from '../src/editors/pianoroll/scale-default';
import { readSource } from './read-source';

describe('escala de arranque', () => {
  it('la del tema si la hay; Fa menor si no', () => {
    expect(scaleFromProjectKey({ root: 2, scale: 'Menor natural', source: 'composer', confidence: 1 })).toEqual({
      root: 2,
      scaleName: 'Menor natural',
    });
    expect(scaleFromProjectKey({ root: 7, scale: 'Dórico', source: 'manual' })).toEqual({ root: 7, scaleName: 'Dórico' });
    expect(scaleFromProjectKey(undefined)).toEqual(FALLBACK_SCALE);
    expect(FALLBACK_SCALE).toEqual({ root: 5, scaleName: 'Menor natural' });
  });

  it('una escala que no existe (archivo raro) cae a la de reserva', () => {
    expect(scaleFromProjectKey({ root: 2, scale: 'Lidio inventado', source: 'manual' })).toEqual(FALLBACK_SCALE);
  });

  it('la firma cambia solo si cambia la tonalidad (no la fuente ni la confianza)', () => {
    const a = projectKeySignature({ root: 2, scale: 'Menor natural', source: 'midi', confidence: 0.4 });
    const b = projectKeySignature({ root: 2, scale: 'Menor natural', source: 'manual' });
    expect(a).toBe(b);
    expect(projectKeySignature({ root: 3, scale: 'Menor natural', source: 'manual' })).not.toBe(a);
    expect(projectKeySignature(undefined)).toBe('');
  });
});

describe('PianoRoll.tsx', () => {
  const src = readSource('editors/pianoroll/PianoRoll.tsx');

  it('ya no arranca en Fa menor fijo: lee la tonalidad del tema y la sigue', () => {
    expect(src).not.toContain('useState(5)');
    expect(src).toContain('scaleFromProjectKey(store.project.key).root');
    expect(src).toMatch(/useEffect\(\(\) => \{\s*const next = scaleFromProjectKey\(store\.project\.key\);[\s\S]*?\}, \[keySignature\]\);/);
  });

  it('recuerda zoom, rejilla y scroll con editor-view-prefs (sin bus de comandos)', () => {
    expect(src).toContain('useState(() => getViewPrefs().pianoRoll.zoom)');
    expect(src).toContain("setEditorView('pianoRoll', { zoom: zoomX, snapIdx })");
    expect(src).toContain('setProjectScroll(next.projectId, next.place, { x: next.scrollX, y: next.scrollY })');
    expect(src).toContain('subscribeViewPrefs(');
    const view = src.slice(src.indexOf("setEditorView('pianoRoll'"), src.indexOf('setProjectScroll(next.projectId'));
    expect(view).not.toContain('store.dispatch(');
  });
});
