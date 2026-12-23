/**
 * El Piano Roll arranca en la tonalidad del tema y recuerda su vista.
 *
 * Antes: Fa menor fijo (`useState(5)`) y zoom, rejilla y scroll de fábrica en
 * cada apertura. La regla pura se prueba en `scale-default.ts`; el cableado del
 * `.tsx`, leyendo su fuente (convención del repo: sin jsdom).
 */

import { describe, expect, it } from 'vitest';
import { FALLBACK_SCALE, NO_KEY, pickKey, scaleFromProjectKey } from '../src/editors/pianoroll/scale-default';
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

  it('elegir tónica o escala aquí es elegir la del tema', () => {
    const key = { root: 2, scale: 'Dórico', source: 'midi', confidence: 0.4 } as const;
    expect(pickKey(key, { root: 9 })).toEqual({ root: 9, scale: 'Dórico', source: 'manual' });
    expect(pickKey(key, { scale: 'Mayor' })).toEqual({ root: 2, scale: 'Mayor', source: 'manual' });
    expect(pickKey(undefined, { root: 9 })).toEqual({ root: 9, scale: 'Menor natural', source: 'manual' });
    expect(pickKey(key, { root: NO_KEY })).toBeNull();
    expect(pickKey(key, { scale: NO_KEY })).toBeNull();
  });
});

describe('PianoRoll.tsx', () => {
  const src = readSource('editors/pianoroll/PianoRoll.tsx');

  it('no guarda una tonalidad propia: lee y escribe la del tema', () => {
    expect(src).toContain('scaleFromProjectKey(project.key)');
    expect(src).not.toMatch(/setScaleRoot|setScaleName/);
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
