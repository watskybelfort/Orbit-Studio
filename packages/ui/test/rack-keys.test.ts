/** Las teclas propias del Channel Rack: qué hace cada una, y cuáles no son suyas. */

import { describe, expect, it } from 'vitest';
import { keyCombo } from '../src/hooks/editor-keys';
import { RACK_KEYS } from '../src/editors/rack/rack-keys';
import { missingFromCatalog } from './key-catalog';

const press = (code: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean; meta?: boolean } = {}) =>
  RACK_KEYS[
    keyCombo({ code, ctrlKey: mods.ctrl ?? false, shiftKey: mods.shift ?? false, altKey: mods.alt ?? false, metaKey: mods.meta ?? false })
  ];

describe('teclas del rack', () => {
  it('Mayús+↑ y Mayús+↓ prueban el sonido anterior y el siguiente', () => {
    expect(press('ArrowUp', { shift: true })).toBe('sound-prev');
    expect(press('ArrowDown', { shift: true })).toBe('sound-next');
  });

  it('Alt+C duplica; con más modificadores, o sin ellos, la tecla es de otro', () => {
    expect(press('KeyC', { alt: true })).toBe('duplicate');
    expect(press('KeyC')).toBeUndefined();
    expect(press('KeyC', { ctrl: true })).toBeUndefined();
    expect(press('KeyC', { alt: true, shift: true })).toBeUndefined();
    expect(press('ArrowDown')).toBeUndefined();
    expect(press('ArrowDown', { shift: true, ctrl: true })).toBeUndefined();
  });

  it('Ctrl+Mayús+← y → giran los pasos', () => {
    expect(press('ArrowLeft', { ctrl: true, shift: true })).toBe('rotate-left');
    expect(press('ArrowRight', { ctrl: true, shift: true })).toBe('rotate-right');
    // Ctrl+Alt+flechas ordena las ventanas.
    expect(press('ArrowLeft', { ctrl: true, alt: true })).toBeUndefined();
  });

  it('todas salen en la lista de atajos', () => {
    expect(missingFromCatalog(RACK_KEYS, 'Channel Rack')).toEqual([]);
  });
});
