/** Editores y ventanas de efecto, en un solo orden: la última que se abre o se toca queda encima. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EffectSlot } from '@orbit/core';
import { pressFxRow, toggleFxWindow } from '../src/plugin-window/open';
import { closeAllFx, closeFx, isFrontFx, openFx, raiseFx, useFxWindows } from '../src/plugin-window/window-store';
import { useDetachedStore } from '../src/state/detached';
import { useUiStore } from '../src/state/ui';
import { isWindowShown, toggleWindowShown } from '../src/state/window-actions';
import { readSource } from './read-source';

const AREA = { w: 1600, h: 900 };
const initial = useUiStore.getState();
const ui = () => useUiStore.getState();
const doc = {} as Document;
const open = (id: string) =>
  openFx({ id, type: 'eq', size: { w: 700, h: 500 }, home: doc, room: AREA, list: null, byKeyboard: false });
const win = (id: string) => useFxWindows.getState().open.find((w) => w.id === id)!;
const row = { ownerDocument: doc } as unknown as Element;

beforeEach(() => {
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', {});
  ui().openWindow('mixer');
});
afterEach(() => {
  closeAllFx();
  useUiStore.setState(initial, true);
  useDetachedStore.setState({ detached: {}, alwaysOnTop: {} });
  vi.unstubAllGlobals();
});

describe('un solo orden', () => {
  it('Exportar sale encima de un efecto, y tocar el efecto lo devuelve arriba', () => {
    open('a');
    expect(ui().fxZ.a).toBeGreaterThan(ui().windows.mixer.z);
    ui().openWindow('export');
    expect(ui().windows.export.z).toBeGreaterThan(ui().fxZ.a!);
    expect(isFrontFx(win('a'))).toBe(false);
    raiseFx('a');
    expect(ui().fxZ.a).toBeGreaterThan(ui().windows.export.z);
    expect(isFrontFx(win('a'))).toBe(true);
  });

  it('ningún sitio repetido, y la cuenta no crece por mucho que se toque', () => {
    for (const id of 'abcdefghijkl') open(id);
    for (let i = 0; i < 200; i++) {
      ui().focusWindow(i % 2 ? 'mixer' : 'playlist');
      raiseFx('abcdefghijkl'[i % 12]!);
    }
    const all = [...Object.values(ui().windows).map((w) => w.z), ...Object.values(ui().fxZ)];
    expect(new Set(all).size).toBe(all.length);
    expect(Math.max(...all)).toBeLessThan(100);
  });

  it('tocar la que ya está delante no repinta nada, y cerrarla deja su sitio', () => {
    open('a');
    const before = ui();
    raiseFx('a');
    expect(ui()).toBe(before);
    closeFx('a');
    expect(ui().fxZ).toEqual({});
  });

  it('un editor en su propia ventana de Windows no compite', () => {
    open('a');
    ui().openWindow('export');
    useDetachedStore.setState({ detached: { export: true } });
    expect(isFrontFx(win('a'))).toBe(true);
  });
});

describe('su fila en el Mixer', () => {
  const slot = { id: 'a', kind: 'eq' } as EffectSlot;

  it('un clic cierra la que estaba delante, aunque ese clic traiga el Mixer', () => {
    open('a');
    pressFxRow('a');
    ui().focusWindow('mixer');
    toggleFxWindow(slot, row);
    expect(win('a')).toBeUndefined();
  });

  it('si la tapaba otra, la trae', () => {
    open('a');
    ui().openWindow('export');
    pressFxRow('a');
    ui().focusWindow('mixer');
    toggleFxWindow(slot, row);
    expect(isFrontFx(win('a'))).toBe(true);
  });

  it('quitada de en medio con Alt+F12, su fila la devuelve en vez de cerrarla a ciegas', () => {
    open('a');
    useUiStore.setState({ away: 'effects' });
    pressFxRow('a');
    toggleFxWindow(slot, row);
    expect(win('a')).toBeDefined();
    expect(ui().away).toBeNull();
  });
});

it('la tecla de un editor tapado por un efecto lo trae en vez de cerrarlo', () => {
  ui().resizeWindow('mixer', 700, 440);
  ui().moveWindow('mixer', 450, 200);
  open('a');
  expect(isWindowShown('mixer', AREA)).toBe(false);
  toggleWindowShown('mixer', AREA);
  expect(ui().windows.mixer.open).toBe(true);
  expect(isWindowShown('mixer', AREA)).toBe(true);
});

it('Alt+F12 alcanza a las ventanas de efecto, y abrir otra las devuelve', () => {
  expect(readSource('shell/shell.css')).toMatch(/html\[data-away='effects'\] :is\(\.fxw,[^{]*\{\s*visibility: hidden/);
  useUiStore.setState({ away: 'effects' });
  open('b');
  expect(ui().away).toBeNull();
});

it('el escritorio de los efectos no se apila aparte', () => {
  const css = readSource('plugin-window/plugin-window.css');
  expect(/\.fxw-desk \{[^}]*\}/.exec(css)![0]).not.toMatch(/z-index|isolation|transform|filter|contain|opacity/);
});
