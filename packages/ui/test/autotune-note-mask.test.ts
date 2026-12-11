/**
 * Panel del Autotune: teclado de 12 notas ↔ `noteMask` (`note-mask.ts`).
 * Bit k = clase RELATIVA A LA TÓNICA k; 0 = usa la escala.
 */

import { describe, expect, it } from 'vitest';
import { AUTOTUNE_SCALES } from '@orbit/core';
import {
  activeRelative,
  effectiveMask,
  isCustomMask,
  keyboardKeys,
  maskFromScale,
  relClass,
  scaleClasses,
  toggleKey,
} from '../src/editors/autotune/note-mask';

const scale = (name: string) => (AUTOTUNE_SCALES as readonly string[]).indexOf(name);
const MAYOR = scale('Mayor');
const MENOR = scale('Menor natural');
const CROMATICA = scale('Cromática');

describe('escala → máscara', () => {
  it('Mayor son las relativas 0 2 4 5 7 9 11', () => {
    expect(scaleClasses(MAYOR)).toEqual([0, 2, 4, 5, 7, 9, 11]);
    expect(maskFromScale(MAYOR)).toBe(0b101010110101);
  });

  it('Cromática es la máscara llena', () => {
    expect(maskFromScale(CROMATICA)).toBe(0xfff);
  });

  it('máscara 0 = la de la escala; otra = la propia', () => {
    expect(effectiveMask(0, MENOR)).toBe(maskFromScale(MENOR));
    expect(effectiveMask(0b101, MENOR)).toBe(0b101);
    expect(activeRelative(0b101, MAYOR).filter(Boolean)).toHaveLength(2);
  });
});

describe('tocar una tecla', () => {
  it('con máscara 0 parte de la escala actual y apaga solo esa nota', () => {
    // Do mayor (tónica 0): apagar Fa (pc 5, relativa 5).
    const next = toggleKey(0, MAYOR, 0, 5);
    expect(next).toBe(maskFromScale(MAYOR) & ~(1 << 5));
  });

  it('con máscara 0 encender una nota fuera de la escala la añade a la escala', () => {
    const next = toggleKey(0, MAYOR, 0, 1);
    expect(next).toBe(maskFromScale(MAYOR) | (1 << 1));
  });

  it('la tecla es absoluta y el bit relativo a la tónica', () => {
    // Tónica La (9): la tecla Do (pc 0) es la relativa 3.
    expect(relClass(0, 9)).toBe(3);
    const next = toggleKey(0b1, CROMATICA, 9, 0);
    expect(next).toBe(0b1001);
  });

  it('no deja apagar la última nota (máscara 0 volvería a la escala entera)', () => {
    expect(toggleKey(0b1, MAYOR, 0, 0)).toBe(0b1);
  });

  it('isCustomMask solo cuando difiere de la escala', () => {
    expect(isCustomMask(0, MAYOR)).toBe(false);
    expect(isCustomMask(maskFromScale(MAYOR), MAYOR)).toBe(false);
    expect(isCustomMask(0b1, MAYOR)).toBe(true);
  });
});

describe('keyboardKeys', () => {
  it('12 teclas Do…Si con negras, tónica y notas de la escala', () => {
    const keys = keyboardKeys(0, MENOR, 9);
    expect(keys.map((k) => k.pc)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(keys.filter((k) => k.black).map((k) => k.pc)).toEqual([1, 3, 6, 8, 10]);
    expect(keys.find((k) => k.isRoot)?.pc).toBe(9);
    // La menor = teclas blancas.
    expect(keys.filter((k) => k.active).map((k) => k.pc)).toEqual([0, 2, 4, 5, 7, 9, 11]);
    expect(keys.every((k) => k.inScale === k.active)).toBe(true);
  });
});
