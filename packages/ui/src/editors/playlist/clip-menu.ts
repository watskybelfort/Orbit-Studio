/**
 * El menú de cualquier clip de la Playlist (MEN-23), como datos: el punto de su
 * esquina, la tecla de menú y Mayús+clic derecho. El clic derecho a secas sigue
 * borrando. Lo propio de un clip de audio está en `clip-actions.ts`.
 */

import { tr, uniquePatternCommands, type Clip, type Id, type Project } from '@orbit/core';
import { tidy } from '../../kit/overlay/entries';
import type { MenuItem } from '../../shell/menu-model';

/** Los clips de este arreglo que llevan lo mismo: su patrón, su audio o lo que automatizan. */
export function sameClips(project: Project, clip: Clip): Id[] {
  const arrangement = project.playlistTracks[clip.playlistTrackId]?.arrangementId;
  const same = (c: Clip): boolean =>
    c.kind === clip.kind &&
    (clip.kind === 'pattern'
      ? c.patternId === clip.patternId
      : clip.kind === 'audio'
        ? c.sampleId === clip.sampleId
        : JSON.stringify(c.target) === JSON.stringify(clip.target));
  return Object.values(project.clips)
    .filter((c) => same(c) && project.playlistTracks[c.playlistTrackId]?.arrangementId === arrangement)
    .map((c) => c.id);
}

export interface ClipMenuFacts {
  clip: Clip;
  /** A cuántos clips les toca silenciar, dividir, el color y borrar. */
  count: number;
  /** Cuántos hay iguales, contándolo a él. */
  twins: number;
  canUnique: boolean;
  /** El cursor de reproducción pasa por dentro. */
  canSplit: boolean;
}

export function clipMenuFacts(project: Project, clip: Clip, targets: readonly Id[], playhead: number): ClipMenuFacts {
  return {
    clip,
    count: targets.length,
    twins: sameClips(project, clip).length,
    canUnique: uniquePatternCommands(project, targets) !== null,
    canSplit: targets.some((id) => {
      const c = project.clips[id];
      return c !== undefined && playhead > c.start && playhead < c.start + c.length;
    }),
  };
}

export interface ClipMenuDo {
  unique: () => void;
  selectTwins: () => void;
  split: () => void;
  toggleMute: () => void;
  color: () => void;
  remove: () => void;
}

/** `first`: abrir su editor, o el menú de audio entero (que ya trae silenciar). */
export function clipMenu(facts: ClipMenuFacts, first: readonly MenuItem[], act: ClipMenuDo): MenuItem[] {
  const { clip, count } = facts;
  const many = count > 1;
  const line: MenuItem = { label: '', separator: true };
  const items: MenuItem[] = [...first, line];
  if (facts.canUnique) items.push({
    label: many ? tr('Hacer únicos', 'Make unique') : tr('Hacer único', 'Make unique'),
    title: tr('Le da su propia copia del patrón: lo que cambies aquí no toca a los demás clips', 'Gives it its own copy of the pattern: what you change here does not touch the other clips'),
    action: act.unique,
  });
  if (facts.twins > 1) items.push({
    label: tr(`Seleccionar los ${facts.twins} iguales`, `Select all ${facts.twins} like this`),
    action: act.selectTwins,
  });
  if (facts.canSplit) items.push({ label: tr('Dividir en el cursor', 'Split at the playhead'), action: act.split });
  items.push(line);
  if (clip.kind !== 'audio') items.push({
    label: many
      ? clip.muted ? tr(`Activar ${count} clips`, `Unmute ${count} clips`) : tr(`Silenciar ${count} clips`, `Mute ${count} clips`)
      : clip.muted ? tr('Activar el clip', 'Unmute clip') : tr('Silenciar el clip', 'Mute clip'),
    action: act.toggleMute,
  });
  items.push(
    { label: 'Color…', action: act.color },
    line,
    { label: many ? tr(`Borrar ${count} clips`, `Delete ${count} clips`) : tr('Borrar', 'Delete'), danger: true, action: act.remove },
  );
  return tidy(items);
}
