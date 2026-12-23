/**
 * Los efectos cambian de sitio, y lo que apunta a ellos los sigue (PLG-06).
 */

import type { Command } from './commands';
import { chainOf, staleSlotRefs, type ChainRef, type SlotPlace } from './model/slot-ref';
import type { Id, ParamRef, Project } from './model/types';

/** Un comando que cambia algo DE un efecto: una perilla, o su encendido y su mezcla. */
export type SlotCommand = Extract<
  Command,
  {
    type:
      | 'patchEffect'
      | 'setEffectParam'
      | 'patchInputEffect'
      | 'setInputEffectParam'
      | 'patchChannelEffect'
      | 'setChannelEffectParam';
  }
>;

const CHAIN_OF: Record<SlotCommand['type'], ChainRef['chain']> = {
  patchEffect: 'insert',
  setEffectParam: 'insert',
  patchInputEffect: 'input',
  setInputEffectParam: 'input',
  patchChannelEffect: 'channel',
  setChannelEffectParam: 'channel',
};

export function isSlotCommand(cmd: Command): cmd is SlotCommand {
  return Object.hasOwn(CHAIN_OF, cmd.type);
}

/** La cadena a la que va: la de los inserts o la entrada de una pista, o la de un canal. */
export function chainOfCommand(cmd: SlotCommand): ChainRef {
  if ('channelId' in cmd) return { chain: 'channel', channelId: cmd.channelId };
  return { chain: CHAIN_OF[cmd.type] === 'input' ? 'input' : 'insert', trackIndex: cmd.trackIndex };
}

/**
 * El efecto al que va un comando AHORA: el de su id, en el hueco que esté de su
 * cadena —otro pudo moverlo mientras el comando viajaba—, o el que haya en su
 * hueco si no trae id (una versión anterior). No sale de la cadena: el permiso se
 * dio para esa. null = no está.
 */
export function slotOfCommand(project: Project, cmd: SlotCommand): SlotPlace | null {
  const at = chainOfCommand(cmd);
  const slots = chainOf(project, at);
  const named = cmd.slotId === undefined || slots[cmd.slotIndex]?.id === cmd.slotId;
  const slotIndex = named ? cmd.slotIndex : slots.findIndex((slot) => slot?.id === cmd.slotId);
  const slot = slots[slotIndex];
  return slot ? { ...at, slotIndex, slot } : null;
}

/**
 * `cmd` diciendo a qué efectos va, por su id. Se hace al despachar AQUÍ, donde lo
 * que hay en cada hueco es lo que se está viendo. Lo que ya lo dice, y lo que no
 * es de un efecto, vuelve igual.
 */
export function withSlotIds(cmd: Command, project: Project): Command {
  if (cmd.type === 'batch') {
    // Si el propio lote cambia efectos de sitio, sus huecos no son los de ahora.
    if (touchesSlots(cmd) === 'moves') return cmd;
    const commands = cmd.commands.map((sub) => withSlotIds(sub, project));
    return commands.every((sub, i) => sub === cmd.commands[i]) ? cmd : { ...cmd, commands };
  }
  if (!isSlotCommand(cmd) || cmd.slotId !== undefined) return cmd;
  const slotId: Id | undefined = slotOfCommand(project, cmd)?.slot.id;
  return slotId === undefined ? cmd : { ...cmd, slotId };
}

/** ¿No cambia nada? Así es el inverso de un comando cuyo efecto ya no estaba. */
export function doesNothing(cmd: Command): boolean {
  if (cmd.type === 'batch') return cmd.commands.every(doesNothing);
  return 'patch' in cmd && Object.keys(cmd.patch).length === 0;
}

/**
 * ¿`cmd` cambia de sitio algún efecto (`moves`), o trae destinos que apuntan a
 * uno (`refs`)? null = ni lo uno ni lo otro, que es casi siempre.
 */
export function touchesSlots(cmd: Command): 'moves' | 'refs' | null {
  const points = (ref: ParamRef | undefined): boolean => ref?.kind === 'effect' || ref?.kind === 'channelFx';
  switch (cmd.type) {
    case 'setEffect':
    case 'setChannelEffect':
    case 'setInputEffect':
    case 'moveEffectToInput':
    case 'moveInputToEffect':
    case 'usePrintedTake':
      return 'moves';
    case 'patchChannel':
      return cmd.patch.fx === undefined ? null : 'moves';
    case 'addClips':
    case 'restoreClips':
      return cmd.clips.some((clip) => points(clip.target)) ? 'refs' : null;
    case 'patchClips':
      return cmd.patches.some((patch) => points(patch.target)) ? 'refs' : null;
    case 'addLfos':
    case 'restoreLfos':
      return cmd.lfos.some((lfo) => points(lfo.target)) ? 'refs' : null;
    case 'patchLfo':
      return points(cmd.patch.target) ? 'refs' : null;
    case 'batch': {
      const found = cmd.commands.map(touchesSlots);
      return found.includes('moves') ? 'moves' : found.includes('refs') ? 'refs' : null;
    }
    default:
      return null;
  }
}

/** Los comandos que ponen al día las curvas y los LFO: el id de su efecto y el hueco en el que está. */
export function slotRefCommands(project: Project): Command[] {
  const { clips, lfos } = staleSlotRefs(project);
  return [
    ...(clips.length > 0 ? [{ type: 'patchClips', patches: clips } as const] : []),
    ...lfos.map(({ id, target }) => ({ type: 'patchLfo', lfoId: id, patch: { target } }) as const),
  ];
}
