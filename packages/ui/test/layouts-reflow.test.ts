/**
 * Recolocar el layout activo cuando el escritorio cambia de tamaño.
 *
 * El caso del crítico: maximizar Orbit en un ultrawide dejaba Playlist, Mixer
 * y Rack con su tamaño de antes, apiñados a la izquierda y con media pantalla
 * vacía. Y el trinquete de la memoria: restaurada en una ventana pequeña, la
 * disposición se encogía y ya no volvía a crecer.
 *
 * Sin DOM: `workspaceArea()` cae a 1400×780 y el área nueva se le pasa a
 * `reflowWorkspace` como haría `WorkspaceArea` con su ResizeObserver.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Importar el grafo de state/app en frío es caro (ver layouts-clip.test.ts).
vi.setConfig({ testTimeout: 60_000 });

const BASE = { w: 1400, h: 780 };

async function rig() {
  vi.resetModules();
  const { useUiStore } = await import('../src/state/ui');
  const layouts = await import('../src/state/layouts');
  const actions = await import('../src/state/window-actions');
  return { useUiStore, layouts, actions };
}

describe('scaleLayout (puro)', () => {
  it('escala en proporción y deja los paneles como flag', async () => {
    const { layouts } = await rig();
    const got = layouts.scaleLayout(
      {
        playlist: { open: true, x: 100, y: 50, w: 700, h: 300 },
        browser: { open: true, x: 0, y: 0, w: 0, h: 0 },
      },
      { w: 1000, h: 500 },
      { w: 3000, h: 1000 },
    );
    expect(got['playlist']).toEqual({ open: true, x: 300, y: 100, w: 2100, h: 600 });
    expect(got['browser']).toEqual({ open: true, x: 0, y: 0, w: 0, h: 0 });
  });
});

describe('maximizar Orbit recoloca el layout activo', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('un predefinido se reconstruye para llenar el ultrawide', async () => {
    const { useUiStore, layouts } = await rig();
    expect(layouts.applyPreset('arreglar')).toBe(true);
    const before = useUiStore.getState().windows.playlist;
    expect(before.w).toBe(BASE.w - 24);

    expect(layouts.reflowWorkspace({ w: 3300, h: 1300 })).toBe(true);
    const after = useUiStore.getState().windows.playlist;
    expect(after.w).toBe(3300 - 24);
    expect(after.h).toBe(1300 - 24);
  });

  it('la disposición de arranque pasa de apilada a lado a lado al crecer', async () => {
    const { useUiStore, layouts } = await rig();
    layouts.reflowWorkspace({ w: 1100, h: 700 });
    // Arranque en estrecho: se aplica con el área de reserva y luego se
    // recoloca al área real, más estrecha (apila).
    layouts.applyStartupLayout();
    layouts.reflowWorkspace({ w: 1100, h: 700 });
    let w = useUiStore.getState().windows;
    expect(w.playlist.y).toBeGreaterThan(w.channelRack.y);

    layouts.reflowWorkspace({ w: 3300, h: 1300 });
    w = useUiStore.getState().windows;
    expect(w.playlist.x).toBeGreaterThan(w.channelRack.x + w.channelRack.w - 1);
    expect(w.playlist.x + w.playlist.w).toBe(3300 - 12);
  });

  it('un layout cualquiera se escala, y al volver al tamaño de antes vuelve EXACTO', async () => {
    const { useUiStore, layouts } = await rig();
    layouts.applyLayoutWindows({
      playlist: { open: true, x: 20, y: 20, w: 700, h: 380 },
      mixer: { open: true, x: 20, y: 410, w: 1300, h: 350 },
    });
    const original = { ...useUiStore.getState().windows.mixer };

    layouts.reflowWorkspace({ w: 2800, h: 1560 });
    expect(useUiStore.getState().windows.playlist).toMatchObject({ x: 40, y: 40, w: 1400, h: 760 });

    // Encoger por debajo de los mínimos no se acumula: se escala desde la referencia.
    layouts.reflowWorkspace({ w: 700, h: 390 });
    layouts.reflowWorkspace(BASE);
    expect(useUiStore.getState().windows.mixer).toMatchObject({
      x: original.x,
      y: original.y,
      w: original.w,
      h: original.h,
    });
  });

  it('lo que el usuario movió pasa a ser la referencia', async () => {
    const { useUiStore, layouts } = await rig();
    layouts.applyLayoutWindows({ playlist: { open: true, x: 20, y: 20, w: 700, h: 380 } });
    useUiStore.getState().moveWindow('playlist', 300, 100);
    useUiStore.getState().resizeWindow('playlist', 500, 300);

    layouts.reflowWorkspace({ w: 2800, h: 1560 });
    expect(useUiStore.getState().windows.playlist).toMatchObject({ x: 600, y: 200, w: 1000, h: 600 });
  });

  it('una ventana maximizada por el usuario no se toca, ni cuenta como cambio suyo', async () => {
    const { useUiStore, layouts, actions } = await rig();
    layouts.applyLayoutWindows({
      playlist: { open: true, x: 20, y: 20, w: 700, h: 380 },
      mixer: { open: true, x: 20, y: 410, w: 700, h: 350 },
    });
    actions.maximizeWindow('mixer', BASE, { w: 320, h: 200 });
    layouts.syncReflowKey();
    // Como hace InternalWindow al cambiar el área: la marca reafirma su caja.
    actions.refreshMaximizedWindow('mixer', { w: 2800, h: 1560 }, { w: 320, h: 200 });
    layouts.reflowWorkspace({ w: 2800, h: 1560 });
    const w = useUiStore.getState().windows;
    expect(w.mixer).toMatchObject({ x: 0, y: 0, w: 2800, h: 1560 });
    // La otra sí se escaló desde la referencia (no se rebasó por la maximizada).
    expect(w.playlist).toMatchObject({ x: 40, y: 40, w: 1400, h: 760 });
  });
});

describe('cableado (lectura del código)', () => {
  it('WorkspaceArea recoloca el layout activo con cada medida del escritorio', () => {
    const src = readFileSync(join(__dirname, '../src/shell/WorkspaceArea.tsx'), 'utf8');
    expect(src).toMatch(/import \{ reflowWorkspace, syncReflowKey \} from '\.\.\/state\/layouts'/);
    // Las que siguen a su contenido se apuntan ANTES: recolocar les cambia el alto. Y la
    // referencia se pone al día después, o la próxima medida las tomaría por movidas a mano.
    expect(src).toMatch(
      /useEffect\(\(\) => \{\s*if \(!size\) return;\s*const following = windowsFollowingContent\(\);\s*if \(!reflowWorkspace\(size\)\) return;\s*resizeFollowing\(following, size\);\s*syncReflowKey\(\);\s*\}, \[size\]\);/,
    );
  });

  it('mientras se restaura el escritorio las ventanas internas ni se enseñan ni animan su entrada', () => {
    const css = readFileSync(join(__dirname, '../src/shell/window-motion.css'), 'utf8');
    expect(css).toMatch(/html\[data-restoring\] \.iw \{\s*visibility: hidden;/);
    expect(css).toMatch(/html\[data-restoring\]\[data-style\] \.iw \{\s*transition: none;/);
    const app = readFileSync(join(__dirname, '../src/App.tsx'), 'utf8');
    // Antes de pintar: con `useEffect` la primera imagen podía llevar las de fábrica.
    expect(app).toMatch(/useLayoutEffect\(\(\) => \{\s*document\.documentElement\.dataset\['restoring'\] = '';/);
    expect(app).toContain("delete document.documentElement.dataset['restoring']");
  });

  it('la memoria mide el área que habrá con los paneles guardados, no el DOM de antes', () => {
    const src = readFileSync(join(__dirname, '../src/state/workspace-memory.ts'), 'utf8');
    const init = src.slice(src.indexOf('export async function initWorkspaceMemory'));
    expect(init).toContain('areaForLayout(meta.boxes)');
    expect(init).toContain('parseWorkspace(raw, area)');
    expect(init).toContain('maximizeWindow(id, area)');
  });
});

describe('areaForLayout', () => {
  it('sin DOM cae al área de reserva, como workspaceArea', async () => {
    const { layouts } = await rig();
    expect(layouts.areaForLayout({ browser: { open: false, x: 0, y: 0, w: 0, h: 0 } })).toEqual(BASE);
  });
});
