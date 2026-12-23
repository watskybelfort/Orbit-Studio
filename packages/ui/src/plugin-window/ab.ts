/**
 * A/B de un efecto (PLG-17): dos juegos de valores, y se oye uno. Se empieza en A; la
 * primera vez que se pasa a B, B es una copia de A, así que no hay salto. Lo que se
 * toca se queda en el lado que suena.
 *
 * Vive en la sesión, no en el proyecto: lo que se guarda es lo que suena.
 */

import { create } from 'zustand';
import type { Id } from '@orbit/core';
import { sameState, type SlotState } from './slot-state';

export type Side = 'A' | 'B';

export interface AbState {
  side: Side;
  /** Lo que guarda el lado que no suena. */
  other: SlotState;
  /** Con qué quedó este lado al pasar a él. */
  landed: SlotState;
}

export const otherSide = (side: Side): Side => (side === 'A' ? 'B' : 'A');

/**
 * El estado de verdad. Ctrl+Z puede deshacer el cambio de lado: entonces suena justo lo
 * que guardaba el otro, y es en ese en el que se está.
 */
export function settled(ab: AbState | undefined, now: SlotState): AbState | undefined {
  if (!ab || sameState(ab.other, ab.landed) || !sameState(now, ab.other)) return ab;
  return { side: otherSide(ab.side), other: ab.landed, landed: ab.other };
}

/** Pasar al otro lado: el estado que queda y qué hay que poner. */
export function flipped(ab: AbState | undefined, now: SlotState): { ab: AbState; apply: SlotState } {
  const live = settled(ab, now);
  const apply = live?.other ?? now;
  return { ab: { side: otherSide(live?.side ?? 'A'), other: now, landed: apply }, apply };
}

/** Copiar el lado que suena al otro. */
export function copied(ab: AbState | undefined, now: SlotState): AbState {
  return { side: settled(ab, now)?.side ?? 'A', other: now, landed: now };
}

export const useAb = create<{ byId: Readonly<Record<Id, AbState>> }>(() => ({ byId: {} }));

export const setAb = (id: Id, ab: AbState): void => useAb.setState((s) => ({ byId: { ...s.byId, [id]: ab } }));
export const clearAb = (): void => useAb.setState({ byId: {} });
