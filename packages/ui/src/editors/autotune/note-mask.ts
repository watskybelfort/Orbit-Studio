/**
 * El teclado de 12 notas del panel del Autotune ↔ el parámetro `noteMask`
 * (docs/AUTOTUNE.md §2.3): bit k = clase de altura RELATIVA A LA TÓNICA k
 * activa; 0 = usa la escala.
 *
 * El teclado se pinta en orden absoluto (Do…Si, como un piano), así que cada
 * tecla traduce su clase absoluta a relativa con la tónica. Tocar una tecla
 * con `noteMask = 0` parte de la escala actual: lo que ves encendido es lo que
 * suena, y apagar una nota de la escala no enciende de golpe las otras once.
 *
 * Módulo puro; lo prueba `test/autotune-note-mask.test.ts`.
 */

import { AUTOTUNE_SCALES, SCALES } from '@orbit/core';

export const FULL_MASK = 0xfff;

/** Clases relativas a la tónica de la escala `scaleIndex` (Cromática = las 12). */
export function scaleClasses(scaleIndex: number): number[] {
  const i = Math.max(0, Math.min(AUTOTUNE_SCALES.length - 1, Math.round(scaleIndex)));
  const steps = SCALES[AUTOTUNE_SCALES[i]!];
  if (!steps) return [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  return [...new Set(steps.map((s) => ((s % 12) + 12) % 12))].sort((a, b) => a - b);
}

/** La escala como máscara (bit k = clase relativa k). */
export function maskFromScale(scaleIndex: number): number {
  let m = 0;
  for (const k of scaleClasses(scaleIndex)) m |= 1 << k;
  return m;
}

/** Normaliza el valor del parámetro a un entero 0..4095. */
export function normalizeMask(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(FULL_MASK, Math.round(value)));
}

/** La máscara que de verdad manda: la propia, o la de la escala si es 0. */
export function effectiveMask(noteMask: number, scaleIndex: number): number {
  const m = normalizeMask(noteMask);
  return m > 0 ? m : maskFromScale(scaleIndex);
}

/** activas[k] para k relativo a la tónica. */
export function activeRelative(noteMask: number, scaleIndex: number): boolean[] {
  const m = effectiveMask(noteMask, scaleIndex);
  return Array.from({ length: 12 }, (_, k) => ((m >> k) & 1) === 1);
}

/** Clase absoluta (0 = Do) → relativa a la tónica. */
export function relClass(absPc: number, root: number): number {
  return (((absPc - Math.round(root)) % 12) + 12) % 12;
}

/**
 * La máscara tras tocar la tecla de clase ABSOLUTA `absPc`. Con máscara 0 se
 * parte de la escala. No se apaga la última nota encendida (una máscara 0
 * volvería a la escala entera sin que el usuario lo pidiera): devuelve la
 * misma máscara.
 */
export function toggleKey(noteMask: number, scaleIndex: number, root: number, absPc: number): number {
  const base = effectiveMask(noteMask, scaleIndex);
  const next = base ^ (1 << relClass(absPc, root));
  return next === 0 ? base : next;
}

/** ¿La máscara propia es distinta de la escala? (para habilitar «Volver a la escala»). */
export function isCustomMask(noteMask: number, scaleIndex: number): boolean {
  const m = normalizeMask(noteMask);
  return m > 0 && m !== maskFromScale(scaleIndex);
}

export interface KeyState {
  /** Clase absoluta (0 = Do). */
  pc: number;
  /** Clase relativa a la tónica. */
  rel: number;
  active: boolean;
  isRoot: boolean;
  /** Tecla negra de piano. */
  black: boolean;
  /** ¿Está en la escala elegida? (para marcarla aunque la máscara la apague). */
  inScale: boolean;
}

const BLACK = new Set([1, 3, 6, 8, 10]);

/** Las 12 teclas en orden Do…Si, con su estado. */
export function keyboardKeys(noteMask: number, scaleIndex: number, root: number): KeyState[] {
  const active = activeRelative(noteMask, scaleIndex);
  const scaleMask = maskFromScale(scaleIndex);
  return Array.from({ length: 12 }, (_, pc) => {
    const rel = relClass(pc, root);
    return {
      pc,
      rel,
      active: active[rel]!,
      isRoot: rel === 0,
      black: BLACK.has(pc),
      inScale: ((scaleMask >> rel) & 1) === 1,
    };
  });
}
