/**
 * Los valores de un efecto como un todo: guardarlos, volver a ponerlos y compararlos.
 * De aquí salen el A/B, «Restablecer» y los preajustes. Sin React ni almacén.
 */

import type { Command, EffectSlot, ParamSpec } from '@orbit/core';
import { paramCommand, patchSlotCommand, type SlotAddress } from '../editors/fx-chain/chain-address';

export interface SlotState {
  params: Readonly<Record<string, number>>;
  mix: number;
}

type SpecDefaults = readonly Pick<ParamSpec, 'key' | 'default'>[];

/** Sus valores completos: lo que un proyecto viejo no guarda vale lo de fábrica. */
export function slotState(slot: Pick<EffectSlot, 'params' | 'mix'>, specs: SpecDefaults): SlotState {
  return { params: { ...Object.fromEntries(specs.map((s) => [s.key, s.default])), ...slot.params }, mix: slot.mix };
}

export function sameState(a: SlotState, b: SlotState): boolean {
  const keys = new Set([...Object.keys(a.params), ...Object.keys(b.params)]);
  return a.mix === b.mix && [...keys].every((k) => a.params[k] === b.params[k]);
}

/**
 * Lo que hay que mandar para que `slot` quede como `to`: solo lo que cambia, en un
 * lote de valores sueltos, que en una sala no pisa lo que mueva otro. `null` si ya
 * está así. Lo que `to` no dice se queda como estaba.
 */
export function stateCommand(
  at: SlotAddress,
  slot: Pick<EffectSlot, 'params' | 'mix'>,
  specs: SpecDefaults,
  to: { params: SlotState['params']; mix?: number },
  label: string,
): Command | null {
  const now = slotState(slot, specs).params;
  const commands = Object.entries(to.params)
    .filter(([key, value]) => now[key] !== value)
    .map(([key, value]) => paramCommand(at, key, value));
  if (to.mix !== undefined && to.mix !== slot.mix) commands.push(patchSlotCommand(at, { mix: to.mix }));
  return commands.length ? { type: 'batch', label, commands } : null;
}
