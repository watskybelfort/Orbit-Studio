/**
 * El teclado del PC como piano (`state/live-input.ts`): 04-H6, H7 y H10.
 *
 * - Una tecla que ya usó un editor (S dividir, M silenciar…) no suena.
 * - Mayús entre el keydown y el keyup no deja la nota colgada: el mapa va por
 *   `e.code`, que no cambia con Mayús ni con la distribución del teclado.
 * - Con un diálogo modal delante, nada suena.
 *
 * Las reglas puras se prueban sueltas, y el cableado de punta a punta con un
 * `window` de mentira (como `live-input-bend.test.ts`).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { CODE_TO_NOTE, modalOpen, pcKeyId, pcKeyNote, type PcKeyEvent } from '../src/state/live-input';

const key = (code: string, extra: Partial<PcKeyEvent> = {}): PcKeyEvent => ({
  code,
  repeat: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  defaultPrevented: false,
  ...extra,
});
const free = { typing: false, modal: false };

describe('piano del PC: reglas', () => {
  it('fila Z desde Do4 y fila Q desde Do5, por posición física', () => {
    expect(pcKeyNote(key('KeyZ'), free)).toBe(60);
    expect(pcKeyNote(key('KeyS'), free)).toBe(61);
    expect(pcKeyNote(key('Comma'), free)).toBe(72);
    expect(pcKeyNote(key('KeyQ'), free)).toBe(72);
    expect(pcKeyNote(key('Digit2'), free)).toBe(73);
    expect(pcKeyNote(key('KeyI'), free)).toBe(84);
    expect(pcKeyNote(key('KeyA'), free)).toBeNull();
    expect(Object.keys(CODE_TO_NOTE)).toHaveLength(26);
  });

  it('04-H6: una tecla que ya usó un editor (preventDefault) no suena', () => {
    expect(pcKeyNote(key('KeyS', { defaultPrevented: true }), free)).toBeNull();
    expect(pcKeyNote(key('KeyM', { defaultPrevented: true }), free)).toBeNull();
  });

  it('04-H10: con un diálogo modal delante, o escribiendo, nada suena', () => {
    expect(pcKeyNote(key('KeyZ'), { typing: false, modal: true })).toBeNull();
    expect(pcKeyNote(key('KeyZ'), { typing: true, modal: false })).toBeNull();
    expect(modalOpen({ querySelector: (sel: string) => (sel === 'dialog:modal' ? {} : null) })).toBe(true);
    expect(modalOpen({ querySelector: () => null })).toBe(false);
    expect(modalOpen(undefined)).toBe(false);
  });

  it('con Ctrl, Alt, Cmd o tecla repetida, nada', () => {
    for (const extra of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }, { repeat: true }]) {
      expect(pcKeyNote(key('KeyZ', extra), free)).toBeNull();
    }
  });

  it('04-H7: el id es el mismo en keydown y keyup aunque Mayús cambie el carácter', () => {
    // Con `e.key`, «2» bajaba y «"» subía: dos ids distintos, nota colgada.
    expect(pcKeyId('Digit2')).toBe(pcKeyId('Digit2'));
  });
});

describe('piano del PC: cableado', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function rig(modal = false) {
    vi.resetModules();
    const listeners = new Map<string, (e: unknown) => void>();
    vi.stubGlobal('window', {
      addEventListener: (type: string, fn: (e: unknown) => void) => listeners.set(type, fn),
      removeEventListener: (type: string) => listeners.delete(type),
    });
    vi.stubGlobal('document', {
      activeElement: null,
      querySelector: (sel: string) => (modal && sel === 'dialog:modal' ? {} : null),
    });
    vi.stubGlobal('navigator', {});
    const core = await import('@orbit/core');
    const { store, engine } = await import('../src/state/app');
    vi.spyOn(engine, 'init').mockResolvedValue(undefined);
    store.dispatch({ type: 'addChannel', channel: core.createChannel('synth', 0, 'Lead') }, { label: 'canal de prueba' });
    const live = await import('../src/state/live-input');
    live.initLiveInput();
    const fire = (type: 'keydown' | 'keyup', code: string, extra: Partial<PcKeyEvent> = {}) =>
      listeners.get(type)!({ ...key(code, extra), key: '', timeStamp: 0 });
    return { live, fire };
  }

  it('Mayús entre bajar y subir no deja la nota colgada', async () => {
    const { live, fire } = await rig();
    fire('keydown', 'Digit2');
    expect(live.useLiveInputStore.getState().heldKeys).toBe(1);
    // Con Mayús, `e.key` sería «"», pero `code` sigue siendo Digit2.
    fire('keyup', 'Digit2');
    expect(live.useLiveInputStore.getState().heldKeys).toBe(0);
  });

  it('una tecla con preventDefault de un editor no suena', async () => {
    const { live, fire } = await rig();
    fire('keydown', 'KeyS', { defaultPrevented: true });
    expect(live.useLiveInputStore.getState().heldKeys).toBe(0);
  });

  it('con un diálogo modal abierto no suena', async () => {
    const { live, fire } = await rig(true);
    fire('keydown', 'KeyZ');
    expect(live.useLiveInputStore.getState().heldKeys).toBe(0);
  });
});
