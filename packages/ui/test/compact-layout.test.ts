/**
 * C-18 del crítico: a 1280×720 la barra superior ocupaba cuatro filas y la
 * escala automática del 115 % (pensada para el monitor grande) lo agravaba.
 * Las reglas viven en `shell/compact-layout.ts`; aquí, su aritmética y que el
 * CSS diga los mismos umbrales.
 */
import { describe, expect, it } from 'vitest';
import {
  autoUiScale,
  NAV_BREAKPOINTS,
  navCollapsed,
  SCALE_UP_MIN_LAYOUT,
  windowScaleCap,
} from '../src/shell/compact-layout';
import { appearanceFromSettings, suggestedUiScale } from '../src/theme/appearance';
import { readSource } from './read-source';

const big = { width: 3440, height: 1440 };

describe('la escala automática no agranda una ventana pequeña', () => {
  it('1280×720 en el monitor de 3440 px se queda al 100 %', () => {
    expect(suggestedUiScale(big)).toBeCloseTo(1.15, 5);
    expect(autoUiScale(suggestedUiScale(big), { width: 1280, height: 720 })).toBe(1);
    expect(appearanceFromSettings({}, big, { width: 1280, height: 720 }).scale).toBe(1);
  });

  it('la ventana maximizada en ese monitor sí sube al 115 %', () => {
    expect(autoUiScale(suggestedUiScale(big), { width: 3440, height: 1392 })).toBeCloseTo(1.15, 5);
  });

  it('al layout le quedan siempre al menos 1600×900 px si la escala sube', () => {
    for (const win of [
      { width: 1920, height: 1080 },
      { width: 2560, height: 1080 },
      { width: 1700, height: 1000 },
      { width: 3440, height: 1392 },
    ]) {
      const s = autoUiScale(1.5, win);
      if (s > 1) {
        expect(win.width / s).toBeGreaterThanOrEqual(SCALE_UP_MIN_LAYOUT.width);
        expect(win.height / s).toBeGreaterThanOrEqual(SCALE_UP_MIN_LAYOUT.height);
      }
    }
  });

  it('nunca encoge por debajo del 100 % ni sube más de lo que propone la pantalla', () => {
    expect(autoUiScale(1, { width: 800, height: 600 })).toBe(1);
    expect(autoUiScale(1, { width: 5000, height: 3000 })).toBe(1);
    expect(windowScaleCap(null)).toBe(Number.POSITIVE_INFINITY);
    expect(autoUiScale(1.15, null)).toBeCloseTo(1.15, 5);
  });

  it('la escala que eligió el usuario manda aunque la ventana sea pequeña', () => {
    expect(appearanceFromSettings({ uiScale: 1.25 }, big, { width: 1280, height: 720 }).scale).toBe(1.25);
  });
});

describe('la barra de editores colapsa por umbrales', () => {
  it('a 1280 (100 %) van fuera teclas e iconos de editores y la búsqueda es la lupa', () => {
    const c = navCollapsed(1280);
    expect(c.editorsBare).toBe(true);
    expect(c.searchIcon).toBe(false);
    expect(c.utilitiesIcons).toBe(false);
    expect(navCollapsed(1113)).toEqual({ editorsBare: true, searchIcon: true, searchNoKey: false, utilitiesIcons: true });
    expect(Object.values(navCollapsed(1600)).some(Boolean)).toBe(false);
  });

  it('el CSS usa los mismos umbrales que el módulo', () => {
    const nav = readSource('shell/studio-navigation.css');
    const native = readSource('theme/native.css');
    expect(nav).toContain(`@container studio-navigation (max-width: ${NAV_BREAKPOINTS.editorsBare}px)`);
    expect(nav).toContain(`@container studio-navigation (max-width: ${NAV_BREAKPOINTS.searchNoKey}px)`);
    expect(native).toContain(`@container studio-navigation (max-width: ${NAV_BREAKPOINTS.searchIcon}px)`);
    expect(native).toContain(`@container studio-navigation (max-width: ${NAV_BREAKPOINTS.utilitiesIcons}px)`);
    const all = [...`${nav}\n${native}`.matchAll(/@container studio-navigation \(max-width: (\d+)px\)/g)].map((m) => Number(m[1]));
    expect(new Set(all)).toEqual(new Set(Object.values(NAV_BREAKPOINTS)));
  });

  it('con las utilidades en icono, cada botón conserva su nombre accesible', () => {
    const tsx = readSource('shell/StudioNavigation.tsx');
    const utilities = tsx.match(/className="studio-nav__utility[^"]*"[\s\S]*?>/g) ?? [];
    expect(utilities.length).toBe(4);
    for (const u of utilities) expect(u).toContain('aria-label=');
  });
});
