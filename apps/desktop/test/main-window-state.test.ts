/**
 * Geometría de la ventana principal entre sesiones.
 *
 * La queja de partida: maximizada en un ultrawide, se cierra, se abre… y sale
 * otra vez a 1440×900 en otro sitio. Lo que se prueba es lo que duele en una
 * máquina de verdad: el monitor ya no está, cambió el DPI, se cerró estando
 * minimizada, o settings.json trae basura. Monitores de mentira, sin Electron.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MAIN_MIN,
  captureWindowState,
  createSettledGate,
  parseMainWindowState,
  resolveInitialWindow,
  sameState,
  type MainWindowState,
} from '../src/main/main-window-state';
import { isReachable, type DisplayInfo } from '../src/main/window-bounds';

/** Portátil (primario) + un monitor a su derecha + otro a la izquierda. */
const PRIMARY: DisplayInfo = { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, scaleFactor: 1 };
const SECOND: DisplayInfo = { id: 2, workArea: { x: 1920, y: -180, width: 2560, height: 1400 }, scaleFactor: 1 };
const LEFT: DisplayInfo = { id: 3, workArea: { x: -1920, y: 0, width: 1920, height: 1040 }, scaleFactor: 1 };
/** Ultrawide del crítico: 3440×1440 con barra de tareas. */
const ULTRA: DisplayInfo = { id: 9, workArea: { x: 0, y: 0, width: 3440, height: 1392 }, scaleFactor: 1 };

function state(partial: Partial<MainWindowState> & Pick<MainWindowState, 'bounds'>): MainWindowState {
  return { maximized: false, fullScreen: false, display: null, scaleFactor: null, ...partial };
}

describe('parseMainWindowState', () => {
  it('ida y vuelta: lo capturado se vuelve a leer igual', () => {
    const captured = captureWindowState(null, {
      normalBounds: { x: 2100, y: 40, width: 1600, height: 1000 },
      isMaximized: true,
      isMinimized: false,
      isFullScreen: false,
      display: SECOND,
    });
    const reread = parseMainWindowState(JSON.parse(JSON.stringify(captured)));
    expect(reread).toEqual(captured);
    expect(sameState(reread, captured)).toBe(true);
  });

  it('basura en settings.json → null (y entonces primer arranque)', () => {
    expect(parseMainWindowState(undefined)).toBeNull();
    expect(parseMainWindowState('maximizada')).toBeNull();
    expect(parseMainWindowState({ bounds: { x: 0, y: 0, width: Number.NaN, height: 600 } })).toBeNull();
    expect(parseMainWindowState({ bounds: { x: 0, y: 0, width: -5, height: 600 } })).toBeNull();
    expect(parseMainWindowState({ bounds: { x: '0', y: 0, width: 800, height: 600 } })).toBeNull();
    // Campos opcionales rotos no tumban los bounds buenos.
    const ok = parseMainWindowState({
      bounds: { x: 10, y: 10, width: 1200, height: 800 },
      maximized: 'sí',
      scaleFactor: -1,
      display: { displayId: 'dos' },
    });
    expect(ok).toEqual(state({ bounds: { x: 10, y: 10, width: 1200, height: 800 } }));
  });
});

describe('resolveInitialWindow', () => {
  it('primer arranque: maximizada en el primario, con un 80 % centrado para restaurar', () => {
    const got = resolveInitialWindow(null, [PRIMARY, SECOND], PRIMARY.id);
    expect(got.maximize).toBe(true);
    expect(got.fullScreen).toBe(false);
    expect(got.bounds).toEqual({ x: 192, y: 104, width: 1536, height: 832 });
  });

  it('la dejó a un tamaño: abre a ese tamaño y en ese sitio', () => {
    const saved = state({
      bounds: { x: 300, y: 120, width: 1500, height: 820 },
      display: { displayId: 1, originX: 0, originY: 0 },
      scaleFactor: 1,
    });
    expect(resolveInitialWindow(saved, [PRIMARY], PRIMARY.id)).toEqual({
      bounds: saved.bounds,
      maximize: false,
      fullScreen: false,
    });
  });

  it('maximizada en el SEGUNDO monitor → vuelve ahí y maximizada', () => {
    const saved = state({
      bounds: { x: 2200, y: 0, width: 1600, height: 1000 },
      maximized: true,
      display: { displayId: 2, originX: 1920, originY: -180 },
      scaleFactor: 1,
    });
    const got = resolveInitialWindow(saved, [PRIMARY, SECOND], PRIMARY.id);
    expect(got.maximize).toBe(true);
    expect(isReachable(got.bounds, [SECOND.workArea])).toBe(true);
    expect(got.bounds).toEqual(saved.bounds);
  });

  it('maximizada en un monitor cuyo sitio normal quedó en otro → se lleva a SU monitor', () => {
    // Win+Mayús+Flecha movió la maximizada al segundo, pero sus bounds
    // normales siguen en el primario: Electron maximizaría en el primario.
    const saved = state({
      bounds: { x: 100, y: 100, width: 1400, height: 800 },
      maximized: true,
      display: { displayId: 2, originX: 1920, originY: -180 },
    });
    const got = resolveInitialWindow(saved, [PRIMARY, SECOND], PRIMARY.id);
    expect(got.maximize).toBe(true);
    expect(isReachable(got.bounds, [SECOND.workArea])).toBe(true);
  });

  it('el segundo monitor ya no está → rescatada en el primario, centrada, ≤ 90 % y conservando el maximizado', () => {
    const saved = state({
      bounds: { x: 2100, y: -100, width: 2400, height: 1300 },
      maximized: true,
      display: { displayId: 2, originX: 1920, originY: -180 },
    });
    const got = resolveInitialWindow(saved, [PRIMARY], PRIMARY.id);
    expect(got.maximize).toBe(true);
    expect(got.bounds.width).toBeLessThanOrEqual(Math.floor(1920 * 0.9));
    expect(got.bounds.height).toBeLessThanOrEqual(Math.floor(1040 * 0.9));
    expect(got.bounds.x).toBe(Math.round((1920 - got.bounds.width) / 2));
    expect(got.bounds.y).toBe(Math.round((1040 - got.bounds.height) / 2));
  });

  it('su monitor sigue, pero Windows le cambió las coordenadas → la sigue', () => {
    // El de la izquierda pasó a estar a la derecha (otro orden de pantallas).
    const moved: DisplayInfo = { ...LEFT, workArea: { ...LEFT.workArea, x: 1920 } };
    const saved = state({
      bounds: { x: -1700, y: 80, width: 1200, height: 800 },
      display: { displayId: 3, originX: -1920, originY: 0 },
    });
    const got = resolveInitialWindow(saved, [PRIMARY, moved], PRIMARY.id);
    expect(got.bounds).toEqual({ x: 2140, y: 80, width: 1200, height: 800 });
  });

  it('mismo monitor con menos resolución → recortada dentro de su área', () => {
    const small: DisplayInfo = { id: 1, workArea: { x: 0, y: 0, width: 1280, height: 680 }, scaleFactor: 1 };
    const saved = state({
      bounds: { x: 200, y: 100, width: 1800, height: 1000 },
      display: { displayId: 1, originX: 0, originY: 0 },
      scaleFactor: 1,
    });
    const got = resolveInitialWindow(saved, [small], 1);
    expect(got.bounds.width).toBeLessThanOrEqual(1280);
    expect(got.bounds.height).toBeLessThanOrEqual(680);
    expect(got.bounds.x).toBeGreaterThanOrEqual(0);
    expect(got.bounds.x + got.bounds.width).toBeLessThanOrEqual(1280);
  });

  it('cambio de DPI 1 → 1.5 en el mismo monitor: escala el tamaño en vez de desbordar', () => {
    // 2560×1400 px al 150 % son 1707×933 DIP.
    const hiDpi: DisplayInfo = { id: 2, workArea: { x: 0, y: 0, width: 1707, height: 933 }, scaleFactor: 1.5 };
    const saved = state({
      bounds: { x: 0, y: 0, width: 2400, height: 1300 },
      display: { displayId: 2, originX: 0, originY: 0 },
      scaleFactor: 1,
    });
    const got = resolveInitialWindow(saved, [hiDpi], 2);
    expect(got.bounds.width).toBe(1600);
    expect(got.bounds.height).toBe(867);
  });

  it('respeta los mínimos 960×600 de la ventana principal', () => {
    const saved = state({
      bounds: { x: 100, y: 100, width: 400, height: 300 },
      display: { displayId: 1, originX: 0, originY: 0 },
    });
    const got = resolveInitialWindow(saved, [PRIMARY], PRIMARY.id);
    expect(got.bounds.width).toBe(MAIN_MIN.width);
    expect(got.bounds.height).toBe(MAIN_MIN.height);
  });

  it('pantalla completa vuelve como pantalla completa', () => {
    const saved = state({ bounds: { x: 100, y: 100, width: 1400, height: 800 }, fullScreen: true });
    expect(resolveInitialWindow(saved, [ULTRA], ULTRA.id).fullScreen).toBe(true);
  });

  it('sin monitores (no debería pasar) no revienta', () => {
    expect(resolveInitialWindow(null, [], null).bounds).toEqual({ x: 0, y: 0, width: 1440, height: 900 });
  });
});

describe('captureWindowState', () => {
  const prev = state({
    bounds: { x: 0, y: 0, width: 2000, height: 1200 },
    maximized: true,
    display: { displayId: 9, originX: 0, originY: 0 },
    scaleFactor: 1,
  });

  it('minimizada conserva el maximizado y los bounds de antes', () => {
    const got = captureWindowState(prev, {
      normalBounds: { x: -32000, y: -32000, width: 160, height: 28 },
      isMaximized: false,
      isMinimized: true,
      isFullScreen: false,
      display: PRIMARY,
    });
    expect(got).toBe(prev);
  });

  it('guarda los bounds NORMALES de una maximizada, no los del monitor', () => {
    const got = captureWindowState(null, {
      normalBounds: { x: 400, y: 200, width: 1600, height: 900 },
      isMaximized: true,
      isMinimized: false,
      isFullScreen: false,
      display: ULTRA,
    });
    expect(got.bounds).toEqual({ x: 400, y: 200, width: 1600, height: 900 });
    expect(got.maximized).toBe(true);
    expect(got.display).toEqual({ displayId: 9, originX: 0, originY: 0 });
  });

  it('en pantalla completa recuerda si estaba maximizada debajo', () => {
    const got = captureWindowState(prev, {
      normalBounds: prev.bounds,
      isMaximized: false,
      isMinimized: false,
      isFullScreen: true,
      display: ULTRA,
    });
    expect(got.fullScreen).toBe(true);
    expect(got.maximized).toBe(true);
  });

  it('sameState evita escrituras repetidas', () => {
    const a = captureWindowState(null, {
      normalBounds: { x: 1, y: 2, width: 1000, height: 700 },
      isMaximized: false,
      isMinimized: false,
      isFullScreen: false,
      display: PRIMARY,
    });
    const b = captureWindowState(a, {
      normalBounds: { x: 1, y: 2, width: 1000, height: 700 },
      isMaximized: false,
      isMinimized: false,
      isFullScreen: false,
      display: PRIMARY,
    });
    expect(sameState(a, b)).toBe(true);
    expect(sameState(a, { ...b, maximized: true })).toBe(false);
    expect(sameState(null, b)).toBe(false);
  });
});

describe('compuerta de geometría asentada', () => {
  it('resuelve a quien esperaba y, después, al momento', async () => {
    const gate = createSettledGate();
    const early = gate.wait();
    expect(gate.isSettled()).toBe(false);
    gate.settle({ width: 3440, height: 1392 });
    await expect(early).resolves.toEqual({ width: 3440, height: 1392 });
    await expect(gate.wait()).resolves.toEqual({ width: 3440, height: 1392 });
    // Asentar dos veces no cambia lo que ya se dijo.
    gate.settle({ width: 1, height: 1 });
    await expect(gate.wait()).resolves.toEqual({ width: 3440, height: 1392 });
  });
});

describe('cableado en el main (lectura del código)', () => {
  const source = readFileSync(join(__dirname, '../src/main/index.ts'), 'utf8');
  const create = source.slice(source.indexOf('function createWindow('), source.indexOf('// ─── Puente Claude'));

  it('createWindow nace con la geometría resuelta, no con 1440×900 fijos', () => {
    expect(create).toContain('resolveInitialWindow(');
    expect(create).toMatch(/x: initial\.bounds\.x/);
    expect(create).not.toMatch(/width: 1440/);
  });

  // El cuerpo de `show()`: el único sitio donde la ventana aparece.
  const show = create.slice(create.indexOf('const show = ('), create.indexOf('void gpuReady.then(show)'));

  it('se enseña ya con su estado, en un solo sitio, y nunca en una copia sin ventana', () => {
    expect(show).toMatch(/if \(!qa\.offscreen\) \{[^}]*initial\.maximize\) win\.maximize\(\);[^}]*win\.show\(\);\s*\}/);
    expect(create.match(/win\.(show|maximize)\(\)/g)).toHaveLength(2);
    // La única otra vía es la de medir la gráfica: fuera de todos los monitores y sin coger el foco.
    expect(create.match(/win\.showInactive\(\)/g)).toHaveLength(1);
    expect(show).toContain('else if (qa.gpu) win.showInactive();');
    expect(create).toContain('if (!qa.offscreen) hideBootLogo = showBootLogo(');
  });

  it('la compuerta se abre después de enseñarla: el tamaño ya es el definitivo', () => {
    expect(show.indexOf('win.maximize()')).toBeGreaterThan(0);
    expect(show.indexOf('gate.settle(')).toBeGreaterThan(show.indexOf('win.show()'));
    expect(create.match(/gate\.settle\(/g)).toHaveLength(1);
  });

  it('la página se carga cuando ya hay quien le conteste', () => {
    const ready = source.slice(source.indexOf('app.whenReady().then('));
    expect(ready.indexOf('const win = createWindow()')).toBeGreaterThan(0);
    for (const antes of ['installCsp()', 'registerIpc()', 'registerAiIpc(', 'startClaudeBridge()', 'pendingLaunchPath ??= path']) {
      expect(ready.indexOf(antes), antes).toBeGreaterThan(ready.indexOf('const win = createWindow()'));
      expect(ready.indexOf(antes), antes).toBeLessThan(ready.indexOf('loadPage(win)'));
    }
  });

  it('el cierre guarda principal e hijas en una sola escritura', () => {
    expect(source).not.toContain('rememberAllDetachedBounds()');
    expect(create).toMatch(/allDetachedBoundsPatch\(base\), \.\.\.captureMain\(\)/);
  });

  it('settings:set-sync aplica la misma lista de claves bloqueadas que settings:set', () => {
    const at = source.indexOf("ipcMain.on('settings:set-sync'");
    expect(at).toBeGreaterThan(0);
    expect(source.slice(at, at + 300)).toContain('applySettingsPatch(patch)');
    expect(source).toMatch(/ipcMain\.handle\('settings:set', \(_event, patch: unknown\) => applySettingsPatch\(patch\)\)/);
  });

  it('F11 alterna la pantalla completa desde el main', () => {
    const at = create.indexOf("'before-input-event'");
    expect(at).toBeGreaterThan(0);
    const body = create.slice(at, at + 400);
    expect(body).toContain("input.key === 'F11'");
    expect(body).toContain('win.setFullScreen(!win.isFullScreen())');
  });

  it('los canales de ventana nuevos validan el remitente', () => {
    for (const channel of ['window:toggle-full-screen', 'window:reset-bounds']) {
      const at = source.indexOf(`'${channel}'`);
      expect(at, channel).toBeGreaterThan(0);
      const body = source.slice(at, at + 300);
      expect(body, channel).toContain('windowOf(event.sender)');
      expect(body, channel).toContain('settledGates.has(event.sender)');
    }
  });
});
