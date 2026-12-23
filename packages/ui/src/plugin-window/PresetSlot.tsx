/** El hueco de la cabecera para el selector de preajustes (PLG-16). */

import type { EffectSlot } from '@orbit/core';
import type { SlotAddress } from '../editors/fx-chain/chain-address';

/**
 * Entre el nombre y el A/B. Un preajuste se pone con `stateCommand` (`slot-state.ts`),
 * que manda solo lo que cambia. En la ventana pequeña quedan unos 90 px.
 */
export function PresetSlot(_: { at: SlotAddress; slot: EffectSlot }) {
  return null;
}
