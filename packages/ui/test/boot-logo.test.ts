/** El paso del logo de arranque a la app (shell/boot-logo.ts). */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { bootLogoPainted, dismissBootLogo, showBootLogo } from '../src/shell/boot-logo';

/** Lo justo de una página con el logo puesto. */
function page({ logo = true, motion = 'on', minimized = false, first = false } = {}) {
  let there = logo;
  const saved = new Map<string, string>(first ? [] : [['orbit.drawn', 'Orbit 4']]);
  const style = new Map<string, string>();
  const el = {
    dataset: {} as Record<string, string>,
    hidden: true,
    style: { setProperty: (name: string, value: string) => style.set(name, value) },
    removeAttribute: (name: string) => { if (name === 'hidden') el.hidden = false; },
    remove: () => { there = false; },
  };
  const frames: (() => void)[] = [];
  const logoWhenStarted: boolean[] = [];
  const startViewTransition = vi.fn((update: () => void) => {
    logoWhenStarted.push(there);
    update();
    return {
      ready: minimized ? Promise.reject(new Error('Transition was skipped')) : Promise.resolve(),
      finished: Promise.resolve(),
    };
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('navigator', { userAgent: 'Orbit 4' });
  vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v) });
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run));
  vi.stubGlobal('document', { documentElement: { dataset: { motion } }, getElementById: () => (there ? el : null), startViewTransition });
  return { startViewTransition, logoWhenStarted, logo: el, style, hasLogo: () => there, frame: () => frames.splice(0).forEach((run) => run()) };
}

const settled = () => new Promise((resolve) => setTimeout(resolve));

afterEach(() => vi.unstubAllGlobals());

describe('del logo a la app', () => {
  it('se funden: el logo se quita dentro de la transición, no antes', () => {
    const p = page();
    dismissBootLogo();
    expect(p.startViewTransition).toHaveBeenCalledTimes(1);
    expect(p.logoWhenStarted).toEqual([true]);
    expect(p.hasLogo()).toBe(false);
  });

  it('la primera vez en un PC la app se dibuja antes, con el logo delante', () => {
    const p = page({ first: true });
    dismissBootLogo();
    expect(p.logo.dataset['leaving']).toBe('first');
    expect(p.startViewTransition).not.toHaveBeenCalled();
    p.frame();
    p.frame();
    expect(p.startViewTransition).toHaveBeenCalledTimes(1);
  });

  it('las demás veces no le añade ni un fotograma', () => {
    const p = page();
    dismissBootLogo();
    expect(p.startViewTransition).toHaveBeenCalledTimes(1);
    expect(p.logo.dataset['leaving']).not.toBe('first');
  });

  it('pedirlo dos veces no lo empieza dos veces', () => {
    const p = page({ first: true });
    dismissBootLogo();
    dismissBootLogo();
    p.frame();
    p.frame();
    expect(p.startViewTransition).toHaveBeenCalledTimes(1);
  });

  it('con las animaciones apagadas entra de golpe', () => {
    const p = page({ motion: 'off' });
    dismissBootLogo();
    expect(p.startViewTransition).not.toHaveBeenCalled();
    expect(p.hasLogo()).toBe(false);
  });

  it('en una página sin logo no hace nada', () => {
    const p = page({ logo: false });
    dismissBootLogo();
    expect(p.startViewTransition).not.toHaveBeenCalled();
  });

  it('con la ventana minimizada no hay fundido ni error suelto', async () => {
    const p = page({ minimized: true });
    dismissBootLogo(); // un rechazo sin atender haría fallar la prueba
    await settled();
    expect(p.hasLogo()).toBe(false);
  });
});

describe('cuándo está el logo en la pantalla', () => {
  it('sale donde lo tiene la ventana: con el tamaño que dice el main', () => {
    const p = page();
    showBootLogo({ width: 3440, height: 1438 });
    expect(p.logo.hidden).toBe(false);
    expect([...p.style]).toEqual([['--w', '3440px'], ['--h', '1438px']]);
  });

  it('sin ese tamaño también sale, en el centro de la página', () => {
    const p = page();
    showBootLogo(null);
    expect(p.logo.hidden).toBe(false);
    expect(p.style.size).toBe(0);
  });

  it('sin logo no espera a nada', async () => {
    page({ logo: false });
    await expect(bootLogoPainted()).resolves.toBeUndefined();
  });

  it('espera a la primera pintura con contenido, no a la del fondo', async () => {
    page();
    let paint = (_name: string): void => {};
    vi.stubGlobal('PerformanceObserver', class {
      constructor(seen: (list: { getEntriesByName: (name: string) => unknown[] }) => void) {
        paint = (name) => seen({ getEntriesByName: (asked) => (asked === name ? [{}] : []) });
      }
      observe(): void {}
    });
    let done = false;
    const wait = bootLogoPainted().then(() => { done = true; });
    paint('first-paint');
    await settled();
    expect(done).toBe(false);
    paint('first-contentful-paint');
    await wait;
    expect(done).toBe(true);
  });
});
