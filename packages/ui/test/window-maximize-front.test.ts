/**
 * Maximizar trae la ventana al frente.
 *
 * Crítica: «al maximizar la Playlist, el Mixer sigue flotando encima y tapa las
 * pistas». `maximizeWindow` solo cambiaba la caja y dejaba el orden z como
 * estaba, así que una flotante con más z seguía pintada encima. Store sintético,
 * sin DOM (la misma forma que `window-actions.test.ts`).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WindowBox } from '../src/shell/window-bounds';
import { useDetachedStore } from '../src/state/detached';
import { useUiStore, type WindowId } from '../src/state/ui';
import { activeWindowId, maximizeWindow, restoreWindow, tileWindow, toggleMaximizeWindow } from '../src/state/window-actions';
import { clearWindowRestore } from '../src/state/window-restore';

const initialUi = useUiStore.getState();
const area = { w: 1200, h: 700 };
const minimum = { w: 320, h: 200 };

function place(id: WindowId, box: WindowBox, z: number, open = true): void {
  useUiStore.setState((s) => ({
    windows: { ...s.windows, [id]: { ...s.windows[id], ...box, open, z } },
  }));
}

const zOf = (id: WindowId) => useUiStore.getState().windows[id].z;

beforeEach(() => {
  vi.stubGlobal('window', {});
  clearWindowRestore();
  useDetachedStore.setState({ detached: {}, alwaysOnTop: {} });
  // El Mixer flota ENCIMA de la Playlist: es el caso de la crítica.
  place('playlist', { x: 140, y: 90, w: 620, h: 430 }, 5);
  place('mixer', { x: 300, y: 300, w: 700, h: 360 }, 10);
});

afterEach(() => {
  clearWindowRestore();
  useUiStore.setState(initialUi, true);
  useDetachedStore.setState({ detached: {}, alwaysOnTop: {} });
  vi.unstubAllGlobals();
});

describe('maximizar trae la ventana al frente', () => {
  it('la Playlist maximizada queda por encima del Mixer flotante', () => {
    expect(activeWindowId()).toBe('mixer');
    expect(maximizeWindow('playlist', area, minimum)).toBe(true);
    expect(zOf('playlist')).toBeGreaterThan(zOf('mixer'));
    expect(activeWindowId()).toBe('playlist');
  });

  it('también por el botón (toggle) y acoplando arriba', () => {
    toggleMaximizeWindow('playlist', area, minimum);
    expect(activeWindowId()).toBe('playlist');
    restoreWindow('playlist', area, minimum);
    useUiStore.getState().focusWindow('mixer');
    tileWindow('playlist', 'top', area, minimum);
    expect(zOf('playlist')).toBeGreaterThan(zOf('mixer'));
  });

  it('acoplar a una mitad también la trae al frente', () => {
    tileWindow('playlist', 'left', area, minimum);
    expect(activeWindowId()).toBe('playlist');
  });

  it('si no se maximiza (cerrada o ya maximizada) no toca el orden', () => {
    place('pianoRoll', { x: 0, y: 0, w: 400, h: 300 }, 1, false);
    expect(maximizeWindow('pianoRoll', area, minimum)).toBe(false);
    expect(activeWindowId()).toBe('mixer');
  });

  it('restaurar no la sube: devolverla a su caja no es pedir verla encima', () => {
    maximizeWindow('playlist', area, minimum);
    useUiStore.getState().focusWindow('mixer');
    restoreWindow('playlist', area, minimum);
    expect(activeWindowId()).toBe('mixer');
  });
});
