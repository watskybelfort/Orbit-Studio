/**
 * F5/F6/F7/F9 traen al frente lo que está tapado y solo cierran lo que se ve;
 * el ✓ del menú Ver dice si se VE (C-17 del crítico). Y la barra de editores
 * no se repinta al mover ventanas (H15).
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { coveredFraction, isWindowShownIn, windowKeyAction, type StackedWindow } from '../src/shell/window-visibility';
import { editorNavKey, parseEditorNavKey } from '../src/shell/studio-nav-key';

// Importar window-actions arrastra el grafo de state/app (ver layouts-reflow).
vi.setConfig({ testTimeout: 60_000 });

const win = (x: number, y: number, w: number, h: number, z: number, extra: Partial<StackedWindow> = {}): StackedWindow => ({
  open: true, x, y, w, h, z, ...extra,
});

describe('window-visibility (puro)', () => {
  it('el rack debajo de la Playlist está tapado; F6 lo trae al frente', () => {
    const windows = { channelRack: win(20, 20, 500, 400, 1), playlist: win(0, 0, 1200, 700, 2) };
    expect(coveredFraction('channelRack', windows)).toBe(1);
    expect(isWindowShownIn('channelRack', windows)).toBe(false);
    expect(windowKeyAction('channelRack', windows)).toBe('raise');
    // La de arriba sí se ve: su atajo la cierra.
    expect(windowKeyAction('playlist', windows)).toBe('close');
  });

  it('lado a lado no se tapan: aunque no esté delante, F6 la cierra', () => {
    const windows = { channelRack: win(0, 0, 500, 400, 1), playlist: win(510, 0, 700, 400, 2) };
    expect(coveredFraction('channelRack', windows)).toBe(0);
    expect(windowKeyAction('channelRack', windows)).toBe('close');
  });

  it('una esquina pisada sigue contando como a la vista', () => {
    const windows = { channelRack: win(0, 0, 400, 400, 1), mixer: win(300, 300, 400, 400, 2) };
    expect(coveredFraction('channelRack', windows)).toBeLessThan(0.1);
    expect(isWindowShownIn('channelRack', windows)).toBe(true);
  });

  it('dos ventanas que se pisan entre sí no cuentan el mismo trozo dos veces', () => {
    const windows = {
      channelRack: win(0, 0, 400, 400, 1),
      a: win(0, 0, 200, 400, 2),
      b: win(0, 0, 200, 400, 3),
    };
    expect(coveredFraction('channelRack', windows)).toBeCloseTo(0.5, 1);
  });

  it('cerrada se abre; las desacopladas ni tapan ni se tapan', () => {
    const closed = { mixer: win(0, 0, 400, 400, 1, { open: false }) };
    expect(windowKeyAction('mixer', closed)).toBe('open');
    const detachedAbove = { channelRack: win(0, 0, 400, 400, 1), mixer: win(0, 0, 900, 900, 2, { detached: true }) };
    expect(isWindowShownIn('channelRack', detachedAbove)).toBe(true);
    const detachedBelow = { mixer: win(0, 0, 400, 400, 1, { detached: true }), playlist: win(0, 0, 900, 900, 2) };
    expect(windowKeyAction('mixer', detachedBelow)).toBe('close');
  });

  it('mide la caja que se pinta: una ventana subida a su mínimo tapa lo que tapa en pantalla', () => {
    const windows = {
      channelRack: win(0, 0, 400, 400, 1),
      // En el store mide 10×10, pero el escritorio la pinta a su mínimo.
      pianoRoll: win(0, 0, 10, 10, 2, { minimum: { w: 560, h: 400 } }),
    };
    expect(isWindowShownIn('channelRack', windows, { w: 1200, h: 800 })).toBe(false);
  });
});

describe('toggleWindowShown sobre el store', () => {
  it('abre, trae al frente y cierra según se vea', async () => {
    vi.resetModules();
    const { useUiStore } = await import('../src/state/ui');
    const { toggleWindowShown, isWindowShown } = await import('../src/state/window-actions');
    const area = { w: 1400, h: 780 };
    const base = useUiStore.getState().windows;
    useUiStore.setState({
      windows: {
        ...base,
        channelRack: { ...base.channelRack, open: true, x: 20, y: 20, w: 500, h: 400, z: 11 },
        playlist: { ...base.playlist, open: true, x: 0, y: 0, w: 1300, h: 700, z: 12 },
      },
    });
    expect(isWindowShown('channelRack', area)).toBe(false);
    toggleWindowShown('channelRack', area);
    let s = useUiStore.getState().windows;
    expect(s.channelRack.open).toBe(true);
    expect(s.channelRack.z).toBeGreaterThan(s.playlist.z);
    expect(isWindowShown('channelRack', area)).toBe(true);
    toggleWindowShown('channelRack', area);
    s = useUiStore.getState().windows;
    expect(s.channelRack.open).toBe(false);
    toggleWindowShown('channelRack', area);
    expect(useUiStore.getState().windows.channelRack.open).toBe(true);
  });
});

describe('el atajo y el menú usan la regla nueva', () => {
  const src = (rel: string) => readFileSync(join(__dirname, '../src', rel), 'utf8');

  it('F5…F10 pasan por toggleWindowShown', () => {
    const shortcuts = src('hooks/useShortcuts.ts');
    for (const id of ['playlist', 'channelRack', 'pianoRoll', 'liveView', 'mixer', 'settings']) {
      expect(shortcuts).toContain(`toggleWindowShown('${id}')`);
    }
    expect(shortcuts).not.toMatch(/ui\.toggleWindow\(/);
  });

  it('el menú Ver alterna con la misma regla y marca ✓ solo lo que se ve', () => {
    const menu = src('shell/MenuBar.tsx');
    expect(menu).toContain('toggleWindow: (id) => toggleWindowShown(id)');
    expect(menu).toContain('isWindowShown(id, area)');
  });
});

describe('editorNavKey (H15)', () => {
  const editors = (over: Record<string, { open: boolean; z: number }>) => ({
    channelRack: { open: true, z: 1 },
    pianoRoll: { open: false, z: 1 },
    playlist: { open: true, z: 2 },
    mixer: { open: false, z: 1 },
    export: { open: false, z: 1 },
    ...over,
  }) as never;

  it('mover una ventana no cambia la huella; enfocar otra sí', () => {
    const a = editorNavKey(editors({}));
    expect(editorNavKey(editors({}))).toBe(a);
    const parsed = parseEditorNavKey(a);
    expect(parsed.front).toBe('playlist');
    expect([...parsed.open]).toEqual(['channelRack', 'playlist']);
    expect(editorNavKey(editors({ channelRack: { open: true, z: 5 } }))).not.toBe(a);
  });

  it('sin editores abiertos no hay pestaña delante', () => {
    const none = parseEditorNavKey(editorNavKey(editors({ channelRack: { open: false, z: 1 }, playlist: { open: false, z: 1 } })));
    expect(none.front).toBeUndefined();
    expect(none.open.size).toBe(0);
  });

  it('StudioNavigation se suscribe a la huella, no al mapa entero', () => {
    const nav = readFileSync(join(__dirname, '../src/shell/StudioNavigation.tsx'), 'utf8');
    expect(nav).toContain('useUiStore((s) => editorNavKey(s.windows))');
    expect(nav).not.toContain('useUiStore((s) => s.windows)');
  });
});
