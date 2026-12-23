/**
 * Oír la pista con sus efectos y sin ellos (PLG-17), desde la cabecera de la lista. Al
 * volver se encienden los que lo estaban, y no los que ya tenías apagados: eso se
 * recuerda en la sesión.
 */

import { tr, type ChainRef, type Command, type EffectSlot, type Id } from '@orbit/core';
import { store } from '../../state/app';
import { chainKey, patchSlotCommand, readChain } from './chain-address';

/** Los que se apagan o se encienden, y los que hay que recordar. */
export function chainSwitch(slots: readonly (EffectSlot | null)[], was: readonly Id[]): { on: boolean; ids: Id[] } {
  const all = slots.flatMap((slot) => slot ?? []);
  const sounding = all.filter((s) => s.enabled).map((s) => s.id);
  if (sounding.length > 0) return { on: false, ids: sounding };
  const back = all.map((s) => s.id).filter((id) => was.includes(id));
  return { on: true, ids: back.length > 0 ? back : all.map((s) => s.id) };
}

const remembered = new Map<string, Id[]>();

export function compareChain(at: ChainRef): void {
  const key = chainKey(at);
  const slots = readChain(store.project, at);
  const { on, ids } = chainSwitch(slots, remembered.get(key) ?? []);
  if (!on) remembered.set(key, ids);
  const commands = slots.flatMap<Command>((slot, slotIndex) =>
    slot && ids.includes(slot.id) ? [patchSlotCommand({ ...at, slotIndex }, { enabled: on })] : [],
  );
  if (commands.length === 0) return;
  const label = on ? tr('Oír con efectos', 'Hear with effects') : tr('Oír sin efectos', 'Hear without effects');
  // Ir y venir veinte veces es un solo paso de deshacer.
  store.dispatch({ type: 'batch', label, commands }, { label, mergeKey: `chain-ab:${key}`, mergeWindowMs: Infinity });
}
