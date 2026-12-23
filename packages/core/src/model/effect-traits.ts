/**
 * Lo que sabe hacer un efecto y no se ve en sus parámetros (DSP-25). Lo miran la ventana del efecto y Claude: uno nuevo
 * que escuche a otra pista solo tiene que decirlo aquí.
 */

import type { EffectKind } from './types';

export interface EffectTraits {
  /** Escucha a otra pista para saber cuándo actuar: lleva el selector de sidechain. */
  sidechain?: true;
}

export const EFFECT_TRAITS: Partial<Record<EffectKind, EffectTraits>> = {
  compressor: { sidechain: true },
};

export function hearsSidechain(kind: EffectKind): boolean {
  return EFFECT_TRAITS[kind]?.sidechain === true;
}
