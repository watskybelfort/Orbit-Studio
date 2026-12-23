/**
 * Abrir el Piano Roll de un canal donde tiene sus notas.
 *
 * En un beat del Compositor cada parte vive en su patrón («Bombo · Hook»,
 * «Melodía · Hook»): con el del bombo activo, abrir la melodía enseñaba un lienzo
 * vacío aunque el tema estuviera lleno de notas suyas.
 */

import { channelInUse, patternInUse, tr, type Id, type Project } from '@orbit/core';
import { localizedDefaultName } from '../i18n/default-names';
import { setActivePattern, store } from './app';
import { toast } from './toasts';
import { useUiStore } from './ui';

/**
 * El patrón donde abrir ese canal: el activo, salvo que el canal no tenga notas
 * en él y en este tema las partes vayan por separado. Un patrón vacío, o uno con
 * canales que en otro patrón sí van junto a este, es donde se está escribiendo y
 * no se deja. De los suyos, el que suena a la vez que el activo o el primero.
 */
export function patternForChannel(project: Project, channelId: Id, active: Id): Id {
  const uses = (patternId: Id, id: Id) => (project.patterns[patternId]?.notes[id]?.length ?? 0) > 0;
  if (uses(active, channelId)) return active;
  const here = project.channelOrder.filter((id) => uses(active, id));
  const own = project.patternOrder.filter((id) => uses(id, channelId));
  if (here.length === 0 || own.some((id) => here.some((other) => uses(id, other)))) return active;
  const clips = Object.values(project.clips).filter((clip) => clip.kind === 'pattern');
  const now = clips.filter((clip) => clip.patternId === active);
  const together = own.find((id) =>
    clips.some((clip) => clip.patternId === id && now.some((n) => clip.start < n.start + n.length && n.start < clip.start + clip.length)),
  );
  return together ?? own[0] ?? active;
}

/** Pasa al patrón donde ese canal tiene notas, si toca, y lo dice. */
export function goToChannelNotes(channel: Id | null): void {
  const { project } = store;
  const channelId = channelInUse(project, channel);
  const active = patternInUse(project, useUiStore.getState().activePatternId);
  if (channelId === undefined || active === undefined) return;
  const patternId = patternForChannel(project, channelId, active);
  if (patternId === active) return;
  setActivePattern(patternId);
  const name = localizedDefaultName(project.channels[channelId]?.name ?? '');
  const pattern = localizedDefaultName(project.patterns[patternId]?.name ?? '');
  toast({
    text: tr(`Las notas de «${name}» están en «${pattern}»: ese es ahora el patrón activo.`, `The notes of “${name}” are in “${pattern}”: that is now the active pattern.`),
    dedupeKey: 'piano-roll-pattern',
  });
}

export function openPianoRoll(channelId: Id): void {
  goToChannelNotes(channelId);
  useUiStore.setState({ pianoRollChannelId: channelId });
  useUiStore.getState().openWindow('pianoRoll');
}
