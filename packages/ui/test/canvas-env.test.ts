/**
 * `watchCanvasEnvironment`: con el transporte parado, un cambio de dpr o una
 * fuente web que termina de cargar repintan el lienzo. Se prueba con una
 * ventana de mentira (sin DOM).
 */
import { describe, expect, it } from 'vitest';
import { watchCanvasEnvironment, type CanvasView } from '../src/editors/canvas/canvas-env';

function fakeView() {
  const queries: { query: string; listeners: Set<() => void> }[] = [];
  const fontListeners = new Set<() => void>();
  const view: CanvasView & { devicePixelRatio: number } = {
    devicePixelRatio: 1,
    matchMedia(query) {
      const entry = { query, listeners: new Set<() => void>() };
      queries.push(entry);
      return {
        addEventListener: (_t, cb) => entry.listeners.add(cb),
        removeEventListener: (_t, cb) => entry.listeners.delete(cb),
      };
    },
    document: {
      fonts: {
        addEventListener: (_t, cb) => fontListeners.add(cb),
        removeEventListener: (_t, cb) => fontListeners.delete(cb),
      },
    },
  };
  /** Dispara el `change` de la consulta viva (la última). */
  const changeDpr = (dpr: number) => {
    view.devicePixelRatio = dpr;
    for (const cb of [...queries.at(-1)!.listeners]) cb();
  };
  const live = () => queries.reduce((n, q) => n + q.listeners.size, 0);
  return { view, queries, fontListeners, changeDpr, live };
}

describe('watchCanvasEnvironment', () => {
  it('un cambio de dpr repinta y vuelve a vigilar con el dpr nuevo', () => {
    const f = fakeView();
    let draws = 0;
    watchCanvasEnvironment(f.view, () => draws++);
    expect(f.queries[0]!.query).toBe('(resolution: 1dppx)');
    f.changeDpr(1.5);
    expect(draws).toBe(1);
    expect(f.queries.at(-1)!.query).toBe('(resolution: 1.5dppx)');
    // Solo una consulta viva: la vieja se dio de baja.
    expect(f.live()).toBe(1);
    f.changeDpr(2);
    expect(draws).toBe(2);
  });

  it('una fuente web que termina de cargar repinta', () => {
    const f = fakeView();
    let draws = 0;
    watchCanvasEnvironment(f.view, () => draws++);
    for (const cb of f.fontListeners) cb();
    expect(draws).toBe(1);
  });

  it('la baja no deja nada escuchando', () => {
    const f = fakeView();
    const off = watchCanvasEnvironment(f.view, () => {});
    f.changeDpr(2);
    off();
    expect(f.live()).toBe(0);
    expect(f.fontListeners.size).toBe(0);
  });

  it('sin document.fonts no rompe', () => {
    const f = fakeView();
    const view = { ...f.view, document: {} };
    expect(() => watchCanvasEnvironment(view, () => {})()).not.toThrow();
  });
});
