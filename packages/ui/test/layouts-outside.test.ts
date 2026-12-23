/**
 * Un escritorio con ventanas fuera (V4.md §8.2): no las cierra, y no les guarda sitio.
 * Con el Piano Roll en el otro monitor, «Componer» dejaba media ventana vacía.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LayoutWindow } from '@orbit/core';
import { closeLayoutGap } from '../src/shell/window-bounds';
import { applyPreset, reflowWorkspace } from '../src/state/layouts';
import { useDetachedStore } from '../src/state/detached';
import { useUiStore, type WindowId } from '../src/state/ui';
import { rackHeightFor } from '../src/editors/rack/rack-fit';

/** El rack de un proyecto vacío. */
const RACK_H = rackHeightFor({ rows: 0, groups: 0 });

const box = (x: number, y: number, w: number, h: number): LayoutWindow => ({ open: true, x, y, w, h });
const flag: LayoutWindow = { open: true, x: 0, y: 0, w: 0, h: 0 };
const win = (id: WindowId) => {
  const { open, x, y, w, h } = useUiStore.getState().windows[id];
  return { open, x, y, w, h };
};

describe('cerrar el hueco que deja una ventana', () => {
  it('al lado: la otra se queda el ancho', () => {
    const out = closeLayoutGap({ rack: box(12, 12, 600, 500), piano: box(612, 12, 700, 500), browser: flag }, 'piano');
    expect(out).toEqual({ rack: box(12, 12, 1300, 500), browser: flag });
  });

  it('la de la izquierda: la otra se corre hasta el borde', () => {
    expect(closeLayoutGap({ rack: box(12, 12, 600, 500), piano: box(612, 12, 700, 500) }, 'rack')).toEqual({ piano: box(12, 12, 1300, 500) });
  });

  it('debajo de dos: crecen las dos', () => {
    const three = { playlist: box(12, 12, 800, 400), letra: box(812, 12, 400, 400), mixer: box(12, 412, 1200, 300) };
    expect(closeLayoutGap(three, 'mixer')).toEqual({ playlist: box(12, 12, 800, 700), letra: box(812, 12, 400, 700) });
    // Y quitando una de arriba, no baja el Mixer: solo cubre el hueco entero la de al lado.
    expect(closeLayoutGap(three, 'letra')).toEqual({ playlist: box(12, 12, 1200, 400), mixer: three.mixer });
  });

  it('si ninguna lo cubre exacto, no se pisa a nadie', () => {
    const loose = { a: box(0, 0, 300, 300), b: box(400, 100, 300, 300) };
    expect(closeLayoutGap(loose, 'b')).toEqual({ a: loose.a });
    expect(closeLayoutGap({ a: loose.a }, 'nada')).toEqual({ a: loose.a });
  });
});

describe('aplicar un escritorio', () => {
  beforeEach(() => {
    vi.stubGlobal('window', {});
    useUiStore.getState().openWindow('pianoRoll');
    useUiStore.getState().openWindow('stems');
    useDetachedStore.getState().detach('pianoRoll');
    useDetachedStore.getState().detach('stems');
  });
  afterEach(() => {
    useDetachedStore.setState({ detached: {} });
    vi.unstubAllGlobals();
  });

  it('no toca lo de fuera y llena lo de dentro', () => {
    const before = win('pianoRoll');
    applyPreset('componer');
    expect(win('pianoRoll')).toEqual(before);
    expect(win('stems').open).toBe(true);
    // Sin DOM el escritorio mide 1400×780, con 12 de margen. De alto, lo que lleva (DIS-19).
    expect(win('channelRack')).toEqual({ ...box(12, 12, 1376, RACK_H), open: true });
  });

  it('y al cambiar de tamaño, tampoco', () => {
    applyPreset('componer');
    reflowWorkspace({ w: 1800, h: 900 });
    expect(win('channelRack')).toEqual({ ...box(12, 12, 1776, RACK_H), open: true });
    expect([win('pianoRoll').open, win('stems').open]).toEqual([true, true]);
  });
});
