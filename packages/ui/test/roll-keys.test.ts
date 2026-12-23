/** Las teclas propias del Piano Roll: qué hace cada una, y que se puedan aprender. */

import { describe, expect, it } from 'vitest';
import { keyCombo } from '../src/hooks/editor-keys';
import { ROLL_KEYS, ROLL_REPEATS } from '../src/editors/pianoroll/roll-keys';
import { missingFromCatalog } from './key-catalog';
import { readSource } from './read-source';

const press = (code: string, ...mods: ('ctrl' | 'shift' | 'alt' | 'meta')[]) =>
  ROLL_KEYS[
    keyCombo({ code, ctrlKey: mods.includes('ctrl'), shiftKey: mods.includes('shift'), altKey: mods.includes('alt'), metaKey: mods.includes('meta') })
  ];

describe('teclas del Piano Roll', () => {
  it('las de FL: legato, pegar, flam, strum, trocear, los otros canales y girar', () => {
    expect(press('KeyL', 'ctrl')).toBe('legato');
    expect(press('KeyG', 'ctrl')).toBe('glue');
    expect(press('KeyF', 'alt')).toBe('flam');
    expect(press('KeyS', 'alt')).toBe('strum');
    expect(press('KeyU', 'alt')).toBe('chop');
    expect(press('KeyV', 'alt')).toBe('ghosts');
    expect(press('ArrowLeft', 'ctrl', 'shift')).toBe('rotate-left');
    expect(press('ArrowRight', 'ctrl', 'shift')).toBe('rotate-right');
  });

  it('la S sola es el slide; con Ctrl guarda el proyecto y no es de aquí', () => {
    expect(press('KeyS')).toBe('slide');
    expect(press('KeyS', 'ctrl')).toBeUndefined();
    expect(press('KeyS', 'ctrl', 'shift')).toBeUndefined();
  });

  it('una letra que no es herramienta sigue siendo del piano del PC, y las flechas solas mueven', () => {
    for (const code of ['KeyQ', 'KeyV', 'KeyG', 'KeyL', 'KeyR', 'ArrowLeft', 'ArrowUp']) expect(press(code), code).toBeUndefined();
  });

  it('mantener la tecla repite solo lo que se hace a pasos', () => {
    expect([...ROLL_REPEATS].sort()).toEqual(['octave-down', 'octave-up', 'rotate-left', 'rotate-right']);
  });

  it('todas salen en la lista de atajos', () => {
    expect(missingFromCatalog(ROLL_KEYS, 'Piano Roll')).toEqual([]);
  });

  it('se oyen antes que el piano del PC: la B elige el pincel y no toca además un Sol', () => {
    expect(readSource('hooks/editor-keys.ts')).toContain("window.addEventListener('keydown', onKey, true)");
    expect(readSource('state/live-input.ts')).toMatch(/window\.addEventListener\('keydown', \(e\) => \{[\s\S]*?\n {2}\}\);/);
  });
});
