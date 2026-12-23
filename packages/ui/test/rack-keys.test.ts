/** Las teclas propias del Channel Rack: qué hace cada una, y cuáles no son suyas. */

import { describe, expect, it } from 'vitest';
import { rackKey } from '../src/editors/rack/rack-keys';

const press = (code: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean; meta?: boolean } = {}) => ({
  code,
  ctrlKey: mods.ctrl ?? false,
  shiftKey: mods.shift ?? false,
  altKey: mods.alt ?? false,
  metaKey: mods.meta ?? false,
});

describe('teclas del rack', () => {
  it('Mayús+↑ y Mayús+↓ prueban el sonido anterior y el siguiente', () => {
    expect(rackKey(press('ArrowUp', { shift: true }))).toBe('sound-prev');
    expect(rackKey(press('ArrowDown', { shift: true }))).toBe('sound-next');
  });

  it('Alt+C duplica; con más modificadores, o sin ellos, la tecla es de otro', () => {
    expect(rackKey(press('KeyC', { alt: true }))).toBe('duplicate');
    expect(rackKey(press('KeyC'))).toBeNull();
    expect(rackKey(press('KeyC', { ctrl: true }))).toBeNull();
    expect(rackKey(press('KeyC', { alt: true, shift: true }))).toBeNull();
    expect(rackKey(press('ArrowDown'))).toBeNull();
    expect(rackKey(press('ArrowDown', { shift: true, ctrl: true }))).toBeNull();
  });
});
