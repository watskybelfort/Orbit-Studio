/**
 * El portapapeles de efectos (PLG-18): uno para todo Orbit, así que se copia en una pista
 * y se pega en otra, en su entrada o en un canal.
 *
 * Cortar no quita nada: el efecto se queda sonando, punteado en su lista, y es al pegar
 * cuando se muda. Con su id, así que sus curvas y sus LFO van con él. Copiado es otro, y
 * nace sin curvas.
 */

import {
  CHAIN_SIZES,
  chainOf,
  copyEffects,
  findSlot,
  freeSlots,
  moveEffectCommand,
  pasteEffectsCommand,
  type ChainRef,
  type Command,
  type CopiedEffects,
  type EffectSlot,
  type Id,
  type Project,
} from '@orbit/core';
import { create } from 'zustand';

export interface FxClip {
  copied: CopiedEffects;
  /** Cómo se llama en los menús: «Compresor», «3 efectos». */
  name: string;
  /** Al pegar se muda este en vez de ponerse otro igual. */
  cut: Id | null;
}

export const useFxClipboard = create<{ clip: FxClip | null }>(() => ({ clip: null }));

export function copyToClipboard(project: Project, ids: readonly Id[], name: string, cut = false): void {
  useFxClipboard.setState({ clip: { copied: copyEffects(project, ids), name, cut: cut ? ids[0]! : null } });
}

/** El cortado, si sigue en el proyecto: alguien puede haberlo quitado entre medias. */
export function cutId(project: Project, clip: FxClip | null): Id | null {
  return clip?.cut && findSlot(project, clip.cut) ? clip.cut : null;
}

export interface PasteWhere {
  /** Delante de este; null = al final. */
  before?: Id | null;
  /** En vez de lo que hay. */
  replace?: boolean;
}

/**
 * El comando de pegar, o por qué no se puede: cuántos son y cuántos caben, o que lleva un
 * plugin del usuario, que en la entrada no corre.
 */
export function pasteCommand(
  project: Project,
  at: ChainRef,
  clip: FxClip,
  { before = null, replace = false }: PasteWhere = {},
): { command: Command } | { full: { need: number; free: number } } | { plugin: true } | null {
  if (at.chain === 'input' && clip.copied.chain.slots.some((slot) => slot.kind === 'plugin')) return { plugin: true };
  const cut = cutId(project, clip);
  const command = cut ? moveEffectCommand(project, cut, at, before) : pasteEffectsCommand(project, at, clip.copied, { before, replace });
  if (command) return { command };
  const need = clip.copied.chain.slots.length;
  const free = replace ? CHAIN_SIZES[at.chain] : freeSlots(project, at);
  // Mudarlo a donde ya está no es un fallo: no hay nada que hacer.
  if (cut && chainOf(project, at).some((slot) => slot?.id === cut)) return null;
  return need > free ? { full: { need, free } } : null;
}

/** ¿Lleva algún efecto que escuchaba a otra pista y que en este proyecto ya no la tiene? */
export function losesSidechain(project: Project, clip: FxClip): boolean {
  return clip.copied.projectId !== project.id && clip.copied.chain.slots.some((slot) => slot.wantsSidechain);
}

/** Los ajustes copiados valen para este efecto: es uno solo, del mismo tipo y no es él mismo. */
export function valuesFor(clip: FxClip | null, slot: EffectSlot): CopiedEffects['chain']['slots'][number] | null {
  const [copy, more] = clip?.copied.chain.slots ?? [];
  if (!copy || more || copy.kind !== slot.kind || copy.pluginId !== slot.pluginId) return null;
  return copy;
}
