/** «Agacharse con el kick» (PRO-09): un Bombeo listo, disparado por las notas de ese canal, en un solo paso. */

import { addEffectCommand } from './chain-commands';
import type { Command } from './commands';
import { freshEffectParams } from './model/params';
import { tr } from './i18n';
import { effectPresets } from './model/effect-presets';
import { newId } from './ids';
import { chainOf, type ChainRef } from './model/slot-ref';
import type { Channel, EffectSlot, Id, Project } from './model/types';

/** «Bombo», «Kick 2», «BD»: lo que casi siempre se busca. */
const KICK = /(^|[^a-z])(bombos?|kicks?|bd)([^a-z]|$)/i;

export const isKickName = (name: string): boolean => KICK.test(name);

/** El primer canal que se llama como un bombo, en el orden del Channel Rack. */
export function kickChannel(project: Project): Channel | null {
  return project.channelOrder.map((id) => project.channels[id]).find((c): c is Channel => c !== undefined && isKickName(c.name)) ?? null;
}

/**
 * Que esa cadena se agache con las notas de `source`: 6 dB en el golpe, suene fuerte o flojo. Si ya tiene un Bombeo, manda
 * ese canal en él y no se pone otro. null = no hay sitio, no existe el canal, o es el mismo que se agacha.
 */
export function duckCommand(project: Project, at: ChainRef, source: Id): Command | null {
  const kick = project.channels[source];
  if (!kick || (at.chain === 'channel' && at.channelId === source) || at.chain === 'input') return null;
  const slots = chainOf(project, at);
  const label = tr(`Agacharse con «${kick.name}»`, `Duck with “${kick.name}”`);
  const preset = effectPresets('pump')[0]!;
  const was = slots.findIndex((s) => s?.kind === 'pump');
  if (was >= 0) {
    const slot: EffectSlot = { ...structuredClone(slots[was]!), enabled: true, midiSource: source };
    slot.params = { ...slot.params, trigger: 1 };
    const put: Command = at.chain === 'channel'
      ? { type: 'setChannelEffect', channelId: at.channelId, slotIndex: was, slot }
      : { type: 'setEffect', trackIndex: at.trackIndex, slotIndex: was, slot };
    return { type: 'batch', label, commands: [put] };
  }
  const free = slots.findIndex((s) => !s);
  const index = free >= 0 ? free : slots.length;
  if (free < 0 && at.chain === 'insert') return null;
  const slot: EffectSlot = {
    id: newId(), kind: 'pump', enabled: true, mix: 1, midiSource: source,
    params: { ...freshEffectParams('pump'), ...preset.params },
  };
  return { type: 'batch', label, commands: [addEffectCommand(project, at, index, slot)] };
}
