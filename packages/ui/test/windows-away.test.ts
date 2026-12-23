/** Quitar de en medio las ventanas y devolverlas (IOS-15). */
import { beforeEach, describe, expect, it } from 'vitest';
import { useUiStore } from '../src/state/ui';
import { isWindowShown, toggleWindowShown } from '../src/state/window-actions';
import { nextAway, toggleWindowsAway, watchWindowsAway } from '../src/state/windows-away';

const ui = () => useUiStore.getState();

beforeEach(() => {
  useUiStore.setState({ away: null });
  ui().openWindow('channelRack');
  ui().openWindow('mixer');
});

describe('quitar de en medio', () => {
  it('cada tecla quita lo suyo y lo devuelve; con todo quitado, las dos devuelven', () => {
    expect([nextAway(null, 'all'), nextAway('all', 'all'), nextAway(null, 'effects'), nextAway('effects', 'effects')]).toEqual(['all', null, 'effects', null]);
    expect(nextAway('effects', 'all')).toBe('all');
    expect(nextAway('all', 'effects')).toBeNull();
  });

  it('no cierra ni mueve nada: vuelve al mismo sitio y en el mismo orden', () => {
    const before = ui().windows;
    toggleWindowsAway('all');
    expect(isWindowShown('mixer', { w: 1600, h: 900 })).toBe(false);
    toggleWindowsAway('all');
    expect(ui().windows).toBe(before);
    expect(isWindowShown('mixer', { w: 1600, h: 900 })).toBe(true);
  });

  it('pedir una ventana las devuelve en vez de cerrarla a ciegas, también la que ya estaba delante', () => {
    toggleWindowsAway('all');
    toggleWindowShown('mixer', { w: 1600, h: 900 });
    expect(ui().away).toBeNull();
    expect(ui().windows.mixer.open).toBe(true);
    toggleWindowsAway('all');
    ui().openWindow('export');
    expect(ui().away).toBeNull();
  });

  it('traer al frente la que ya lo está no avisa a nadie', () => {
    const before = ui();
    ui().focusWindow('mixer');
    expect(ui()).toBe(before);
  });

  it('lleva el estado al atributo que mira el CSS', () => {
    const root = { dataset: {} as DOMStringMap } as HTMLElement;
    const stop = watchWindowsAway(root);
    toggleWindowsAway('effects');
    expect(root.dataset.away).toBe('effects');
    toggleWindowsAway('effects');
    expect('away' in root.dataset).toBe(false);
    stop();
  });
});
