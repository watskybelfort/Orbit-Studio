/**
 * Lo que sabe hacer un efecto y no se ve en sus parámetros (DSP-25). Lo miran la ventana del efecto y Claude: uno nuevo
 * que escuche a otra pista solo tiene que decirlo aquí.
 */

import type { EffectKind } from './types';

export interface EffectTraits {
  /** Escucha a otra pista para saber cuándo actuar: lleva el selector de sidechain. */
  sidechain?: true;
  /** Oye las notas de un canal (`midiSource`): el modo MIDI de Autotune, o lo que dispara un Bombeo. */
  notes?: true;
  /** Lo que hace depende del nivel que le llega: en un stem, con una pista sola, no haría lo mismo que en la mezcla. */
  dynamics?: true;
}

export const EFFECT_TRAITS: Partial<Record<EffectKind, EffectTraits>> = {
  compressor: { sidechain: true, dynamics: true },
  limiter: { dynamics: true },
  clipper: { dynamics: true },
  gate: { dynamics: true },
  deesser: { dynamics: true },
  pump: { sidechain: true, notes: true },
  autotune: { notes: true },
};

export function hearsSidechain(kind: EffectKind): boolean {
  return EFFECT_TRAITS[kind]?.sidechain === true;
}

export function hearsNotes(kind: EffectKind): boolean {
  return EFFECT_TRAITS[kind]?.notes === true;
}

export function isDynamics(kind: EffectKind): boolean {
  return EFFECT_TRAITS[kind]?.dynamics === true;
}
