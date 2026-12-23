/**
 * Los efectos cambian de sitio, y lo que apunta a ellos los sigue (PLG-06).
 */

import type { Command } from './commands';
import { firstFreeSlot } from './model/printed-take';
import { chainOf, findSlot, staleSlotRefs, type ChainRef, type SlotPlace } from './model/slot-ref';
import {
  CHANNEL_SLOTS, INPUT_SLOTS, MIXER_SLOTS, type EffectSlot, type Id, type ParamRef, type Project,
} from './model/types';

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

/** Un comando que decide QUIÉN ocupa un hueco: pone un efecto, lo cambia o lo quita. */
export type SetSlotCommand = Extract<Command, { type: 'setEffect' | 'setInputEffect' | 'setChannelEffect' }>;

type MoveEffectCommand = Extract<Command, { type: 'moveEffect' }>;

const EDITS: Record<SlotCommand['type'], ChainRef['chain']> = {
  patchEffect: 'insert',
  setEffectParam: 'insert',
  patchInputEffect: 'input',
  setInputEffectParam: 'input',
  patchChannelEffect: 'channel',
  setChannelEffectParam: 'channel',
};

const SETS: Record<SetSlotCommand['type'], ChainRef['chain']> = {
  setEffect: 'insert',
  setInputEffect: 'input',
  setChannelEffect: 'channel',
};

export function isSlotCommand(cmd: Command): cmd is SlotCommand {
  return Object.hasOwn(EDITS, cmd.type);
}

function isSetSlot(cmd: Command): cmd is SetSlotCommand {
  return Object.hasOwn(SETS, cmd.type);
}

/** La cadena a la que va: la de los inserts o la entrada de una pista, o la de un canal. */
export function chainOfCommand(cmd: SlotCommand | SetSlotCommand): ChainRef {
  if ('channelId' in cmd) return { chain: 'channel', channelId: cmd.channelId };
  const input = isSetSlot(cmd) ? SETS[cmd.type] : EDITS[cmd.type];
  return { chain: input === 'input' ? 'input' : 'insert', trackIndex: cmd.trackIndex };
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
  const slotIndex = cmd.slotId === undefined ? cmd.slotIndex : indexOfSlot(slots, cmd.slotIndex, cmd.slotId);
  const slot = slots[slotIndex];
  return slot ? { ...at, slotIndex, slot } : null;
}

/** El hueco de un efecto en su cadena: el que se dice, si sigue ahí, o el que ocupe ahora. −1 = no está. */
function indexOfSlot(slots: readonly (EffectSlot | null)[], hint: number, id: Id): number {
  return slots[hint]?.id === id ? hint : slots.findIndex((slot) => slot?.id === id);
}

/** El hueco que se pide, o el primero libre si ya lo ocupó otro. −1 = no cabe. */
function freeSlot(slots: readonly (EffectSlot | null)[], wanted: number, size: number): number {
  return (slots[wanted] ?? null) === null ? wanted : firstFreeSlot(slots, size);
}

/**
 * `cmd` diciendo a qué efectos va, por su id; y en qué hueco pone uno, diciendo
 * quién lo ocupaba (`null` = nadie). Se hace al despachar AQUÍ, donde lo que hay
 * en cada hueco es lo que se está viendo. En un lote, según avanza: un paso puede
 * ir al efecto que puso el anterior. Lo que ya lo dice, y lo que no es de un
 * efecto, vuelve igual.
 */
export function withSlotIds(cmd: Command, project: Project): Command {
  const chains = new Map<string, (Id | null)[]>();
  const occupants = (at: ChainRef): (Id | null)[] => {
    const key = chainKey(at);
    const ids = chains.get(key) ?? chainOf(project, at).map((slot) => slot?.id ?? null);
    chains.set(key, ids);
    return ids;
  };
  /** Algo ha movido efectos de una forma que aquí no se sigue: desde ahí, por número. */
  let lost = false;
  const named = (cmd: Command): Command => {
    if (cmd.type === 'batch') {
      const commands = cmd.commands.map(named);
      return commands.every((sub, i) => sub === cmd.commands[i]) ? cmd : { ...cmd, commands };
    }
    if (isSlotCommand(cmd)) {
      if (lost || cmd.slotId !== undefined) return cmd;
      const slotId = occupants(chainOfCommand(cmd))[cmd.slotIndex];
      return slotId ? { ...cmd, slotId } : cmd;
    }
    if (isSetSlot(cmd)) {
      const ids = occupants(chainOfCommand(cmd));
      const slotId = ids[cmd.slotIndex] ?? null;
      ids[cmd.slotIndex] = cmd.slot?.id ?? null;
      return lost || cmd.slotId !== undefined ? cmd : { ...cmd, slotId };
    }
    lost ||= touchesSlots(cmd) === 'moves';
    return cmd;
  };
  return named(cmd);
}

// ── Lo que hace el bus con una cadena ────────────────────────────────────────

/** Cuántos huecos tiene cada cadena. */
export const CHAIN_SIZES = { insert: MIXER_SLOTS, input: INPUT_SLOTS, channel: CHANNEL_SLOTS } as const;

/** La misma cadena, la misma clave. */
const chainKey = (at: ChainRef): string => `${at.chain} ${at.chain === 'channel' ? at.channelId : at.trackIndex}`;

export const sameChain = (a: ChainRef, b: ChainRef): boolean => chainKey(a) === chainKey(b);

/** Un comando que no hace nada. Es también su propio inverso. */
const nothing = (): Command => ({ type: 'batch', commands: [] });

/** La lista de una cadena, para escribir en ella. `undefined` = el proyecto no la trae (la entrada y los canales). */
function chainField(project: Project, at: ChainRef): {
  slots: (EffectSlot | null)[] | undefined;
  write: (slots: (EffectSlot | null)[] | undefined) => void;
} {
  if (at.chain === 'channel') {
    const channel = project.channels[at.channelId];
    if (!channel) throw new Error(`No existe: canal ${at.channelId}`);
    return { slots: channel.fx, write: (slots) => (slots ? (channel.fx = slots) : delete channel.fx) };
  }
  const track = project.mixer[at.trackIndex];
  if (!track) throw new Error(`No existe: mixer ${at.trackIndex}`);
  if (at.chain === 'insert') return { slots: track.slots, write: () => undefined };
  return { slots: track.inputSlots, write: (slots) => (slots ? (track.inputSlots = slots) : delete track.inputSlots) };
}

/** Los huecos de una cadena, a longitud fija: se crean cuando alguien va a poner algo, no antes. */
function openChain(project: Project, at: ChainRef): (EffectSlot | null)[] {
  const { slots, write } = chainField(project, at);
  if (slots && (at.chain === 'insert' || slots.length === CHAIN_SIZES[at.chain])) return slots;
  const full = Array.from({ length: CHAIN_SIZES[at.chain] }, (_, i) => slots?.[i] ?? null);
  write(full);
  return full;
}

/** Quita la lista si no queda ningún efecto: el proyecto vuelve a ser el que era antes de poner el primero. */
function dropEmptyChain(project: Project, at: ChainRef): void {
  const { slots, write } = chainField(project, at);
  if (slots?.every((slot) => slot === null)) write(undefined);
}

function checkSlotIndex(at: ChainRef, index: number): void {
  if (Number.isInteger(index) && index >= 0 && index < CHAIN_SIZES[at.chain]) return;
  const what = { insert: 'mixer', input: 'entrada', channel: 'canal' }[at.chain];
  throw new Error(`Slot de ${what} fuera de rango: ${index} (0..${CHAIN_SIZES[at.chain] - 1})`);
}

/**
 * Pone, cambia o quita un efecto. Con id va a por el que ocupaba el hueco cuando
 * se mandó: quitarlo quita ESE, y poner otro en un hueco que ya no está libre usa
 * el siguiente, sin llevarse por delante lo que otro acaba de poner. Lo que ya no
 * tiene sentido —quitar el que ya no está, poner uno que no cabe— no hace nada.
 */
export function setSlot(project: Project, cmd: SetSlotCommand): Command {
  const at = chainOfCommand(cmd);
  const { slots } = chainField(project, at);
  checkSlotIndex(at, cmd.slotIndex);
  const slot = aliveElsewhere(project, cmd) ? null : cmd.slot;
  const slotIndex = setSlotIndex(slots ?? [], { ...cmd, slot }, CHAIN_SIZES[at.chain]);
  if (slotIndex < 0) return nothing();
  const old = slots?.[slotIndex] ?? null;
  const drop = ('dropFx' in cmd && cmd.dropFx) || ('dropInputs' in cmd && cmd.dropInputs);
  if (!drop) openChain(project, at)[slotIndex] = slot;
  else if (slots) {
    slots[slotIndex] = null;
    dropEmptyChain(project, at);
  }
  const inverse = { type: cmd.type, slotIndex, slot: old, slotId: (!drop && slot?.id) || null };
  if ('channelId' in cmd) return { ...inverse, channelId: cmd.channelId, ...(slots ? null : { dropFx: true }) } as Command;
  const { trackIndex } = cmd;
  return { ...inverse, trackIndex, ...(slots ? null : { dropInputs: true }) } as Command;
}

/**
 * ¿Vuelve un efecto que ya está en otro sitio? Quitarlo y deshacerlo mientras otro
 * se lo llevaba a otra pista daría dos con el mismo id, y el motor tiene UNA unidad
 * por id: los dos sonarían mal.
 */
function aliveElsewhere(project: Project, { slot, slotId }: SetSlotCommand): boolean {
  if (!slot || slotId === undefined || slotId === slot.id) return false;
  return findSlot(project, slot.id) !== null;
}

/** Mueve un efecto en su cadena, corriendo los de en medio, o a otra (ver el comando, en `commands.ts`). */
export function moveEffect(project: Project, cmd: MoveEffectCommand): Command {
  const { type, at, into = at, slotId } = cmd;
  const source = chainField(project, at).slots ?? [];
  const target = chainField(project, into).slots;
  checkSlotIndex(at, cmd.from);
  checkSlotIndex(into, cmd.to);
  const from = indexOfSlot(source, cmd.from, slotId);
  if (from < 0) return nothing();
  if (sameChain(at, into)) {
    const to = Math.min(cmd.to, source.length - 1);
    source.splice(to, 0, ...source.splice(from, 1));
    return { type, at, from: to, to: from, slotId };
  }
  const to = freeSlot(target ?? [], cmd.to, CHAIN_SIZES[into.chain]);
  if (to < 0) return nothing();
  openChain(project, into)[to] = source[from]!;
  source[from] = null;
  if (cmd.dropChain) dropEmptyChain(project, at);
  return { type, at: into, from: to, into: at, to: from, slotId, ...(target ? null : { dropChain: true }) };
}

/** El hueco en el que acaba: el de quien lo ocupaba, o uno libre. −1 = no hay nada que hacer, o no cabe. */
function setSlotIndex(slots: readonly (EffectSlot | null)[], cmd: SetSlotCommand, size: number): number {
  const { slotIndex, slotId, slot } = cmd;
  if (slotId === undefined) return slotIndex;
  const named = slotId === null ? -1 : indexOfSlot(slots, slotIndex, slotId);
  if (named >= 0) return named;
  return slot === null ? -1 : freeSlot(slots, slotIndex, size);
}

/** ¿No cambia nada? Así es el inverso de un comando cuyo efecto ya no estaba. */
export function doesNothing(cmd: Command): boolean {
  if (cmd.type === 'batch') return cmd.commands.every(doesNothing);
  return 'patch' in cmd && Object.keys(cmd.patch).length === 0;
}

const equal = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every((key) => key in b && equal((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
};

/** ¿Dejó `cmd` todo como estaba? Entonces lo que lo deshace es él mismo: poner el tempo que ya había. */
export function changesNothing(cmd: Command, inverse: Command): boolean {
  if (doesNothing(inverse)) return true;
  if (cmd.type !== inverse.type) return false;
  if (cmd.type !== 'batch' || inverse.type !== 'batch') return equal(cmd, inverse);
  const last = inverse.commands.length - 1;
  return cmd.commands.length === last + 1 && cmd.commands.every((sub, i) => changesNothing(sub, inverse.commands[last - i]!));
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
    case 'moveEffect':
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
