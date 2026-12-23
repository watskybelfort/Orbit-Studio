/**
 * Lo que se le hace a un efecto entero desde su lista: mudarlo, duplicarlo, copiarlo,
 * pegarlo y cambiarlo por otro. El comando lo decide core (`chain-commands.ts`); aquí se
 * despacha, se dice lo que no cabe y se contesta con el efecto que ha llegado, para
 * llevarle el foco.
 */

import {
  applyEffectValuesCommand,
  chainOf,
  clearChainCommand,
  duplicateEffectCommand,
  enableChainCommand,
  findSlot,
  freeSlots,
  moveEffectCommand,
  pasteEffectsCommand,
  replaceEffectCommand,
  sameChain,
  tr,
  type ChainRef,
  type Command,
  type EffectSlot,
  type Id,
} from '@orbit/core';
import { store } from '../../state/app';
import { toast } from '../../state/toasts';
import { chainOwner } from './chain-owner';
import { copyToClipboard, losesSidechain, pasteCommand, useFxClipboard, valuesFor, type PasteWhere } from './fx-clipboard';

const idsOf = (at: ChainRef): Id[] => chainOf(store.project, at).flatMap((slot) => (slot ? [slot.id] : []));

const full = (at: ChainRef, need: number, free: number): void => {
  const { name } = chainOwner(store.project, at);
  toast({
    kind: 'warning',
    dedupeKey: 'fx-full',
    text:
      free === 0
        ? tr(`No caben más efectos en «${name}».`, `No room for more effects on “${name}”.`)
        : tr(`Son ${need} efectos y en «${name}» caben ${free}.`, `That is ${need} effects and “${name}” has room for ${free}.`),
  });
};

/** Un plugin del usuario corre en la reproducción, no en la captura. */
const noPlugins = (): void => {
  toast({
    kind: 'warning',
    dedupeKey: 'fx-full',
    text: tr('En la entrada no van tus plugins: ponlo en los efectos de la pista.', 'Your plugins can’t go on the input: put it in the track effects.'),
  });
};

/** Despacha y devuelve el efecto nuevo de esa cadena, si ha llegado uno. */
function send(command: Command, at: ChainRef, label: string): Id | null {
  const before = new Set(idsOf(at));
  store.dispatch(command, { label });
  return idsOf(at).find((id) => !before.has(id)) ?? null;
}

/** Lo muda a esa cadena, delante de `before` (null = al final). */
export function moveEffect(id: Id, into: ChainRef, before: Id | null, name: string): Id | null {
  const from = findSlot(store.project, id);
  if (!from) return null;
  if (into.chain === 'input' && from.slot.kind === 'plugin') {
    noPlugins();
    return null;
  }
  const command = moveEffectCommand(store.project, id, into, before);
  if (!command) {
    if (!sameChain(from, into) && freeSlots(store.project, into) === 0) full(into, 1, 0);
    return null;
  }
  const owner = chainOwner(store.project, into).name;
  store.dispatch(command, {
    label: sameChain(from, into) ? tr(`Mover ${name}`, `Move ${name}`) : tr(`Mover ${name} a «${owner}»`, `Move ${name} to “${owner}”`),
  });
  return id;
}

/** Otro igual en esa cadena, delante de `before`. */
export function copyEffectTo(id: Id, into: ChainRef, before: Id | null, name: string): Id | null {
  copyToClipboard(store.project, [id], name);
  return paste(into, { before });
}

export function duplicateEffect(id: Id, at: ChainRef, name: string): Id | null {
  const command = duplicateEffectCommand(store.project, id);
  if (command) return send(command, at, tr(`Duplicar ${name}`, `Duplicate ${name}`));
  full(at, 1, 0);
  return null;
}

/** Pega lo copiado (o muda lo cortado). */
export function paste(at: ChainRef, where: PasteWhere = {}): Id | null {
  const { clip } = useFxClipboard.getState();
  if (!clip) return null;
  const { project } = store;
  const result = pasteCommand(project, at, clip, where);
  if (!result) return null;
  if ('plugin' in result) {
    noPlugins();
    return null;
  }
  if ('full' in result) {
    full(at, result.full.need, result.full.free);
    return null;
  }
  const owner = chainOwner(project, at).name;
  if (losesSidechain(project, clip)) {
    toast({
      kind: 'info',
      text: tr(
        'El compresor escuchaba a otra pista en su proyecto: elígele una aquí.',
        'The compressor was listening to another track in its project: pick one here.',
      ),
    });
  }
  const { cut } = clip;
  // Ya mudado, pegar otra vez pone otro igual.
  if (cut) useFxClipboard.setState({ clip: { ...clip, cut: null } });
  const added = send(result.command, at, tr(`Pegar ${clip.name} en «${owner}»`, `Paste ${clip.name} on “${owner}”`));
  return added ?? cut;
}

/** Los ajustes del copiado, en este: su mezcla también. */
export function pasteValues(slot: EffectSlot, name: string): void {
  const values = valuesFor(useFxClipboard.getState().clip, slot);
  const command = values && applyEffectValuesCommand(store.project, slot.id, values);
  if (command) store.dispatch(command, { label: tr(`Pegar ajustes en ${name}`, `Paste settings on ${name}`) });
}

/** Mete uno nuevo delante de `before`. */
export function insertBefore(at: ChainRef, slot: EffectSlot, before: Id, name: string): Id | null {
  const { id: _, ...copy } = slot;
  const copied = { chain: { format: 'orbit-fx-chain' as const, v: 1 as const, slots: [copy] }, sources: [{}], projectId: store.project.id };
  const command = pasteEffectsCommand(store.project, at, copied, { before });
  if (command) return send(command, at, tr(`Insertar ${name} en «${chainOwner(store.project, at).name}»`, `Insert ${name} on “${chainOwner(store.project, at).name}”`));
  full(at, 1, 0);
  return null;
}

/** Otro efecto en su sitio. */
export function replaceEffect(id: Id, slot: EffectSlot, oldName: string, name: string): Id | null {
  const command = replaceEffectCommand(store.project, id, slot);
  if (!command) return null;
  store.dispatch(command, { label: tr(`Cambiar ${oldName} por ${name}`, `Replace ${oldName} with ${name}`) });
  return slot.id;
}

export function enableChain(at: ChainRef, enabled: boolean): void {
  const command = enableChainCommand(store.project, at, enabled);
  if (command) store.dispatch(command);
}

export function clearChain(at: ChainRef): void {
  const command = clearChainCommand(store.project, at);
  if (command) store.dispatch(command);
}
