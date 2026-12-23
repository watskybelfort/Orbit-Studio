/**
 * «Otro beat» en el sitio del anterior: qué comandos lo quitan, y si alguien lo ha
 * tocado desde que se montó. Puro: solo lee el proyecto.
 *
 * Lo quita el inverso de haberlo montado, que sabe qué pistas eran nuevas y cuáles
 * estaban vacías. De ese inverso no se usa lo que es del tema y no del beat (tempo,
 * swing, tonalidad, género): el beat siguiente pone lo suyo encima.
 */

import { applyCommand, type Command, type Project } from '@orbit/core';
import type { AppliedBeat } from '@orbit/sound-library';

export interface MountedBeat {
  applied: AppliedBeat;
  /** Lo que lo quita. */
  undo: Command[];
  /** Cómo quedó recién montado, y el Master aparte. */
  left: string;
  master: string;
}

/** Los comandos del inverso que quitan un beat. Los samples de fábrica se quedan: puede usarlos otro canal. */
const REMOVES = new Set<Command['type']>([
  'removeChannel', 'removePattern', 'restorePattern', 'removeClips', 'removePlaylistTrack', 'patchPlaylistTrack',
  'patchMixerTrack', 'removeSections', 'setEffect', 'removeArrangement', 'setActiveArrangement',
]);

const flat = (cmd: Command): Command[] => (cmd.type === 'batch' ? cmd.commands.flatMap(flat) : [cmd]);

/** El mismo texto para lo mismo, en el orden que esté. Silenciar o dejar solo es escuchar, no cambiar el beat. */
const text = (value: unknown): string =>
  JSON.stringify(value, (key, v: unknown) => {
    if (key === 'mute' || key === 'solo') return undefined;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
    return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)));
  });

const masterOf = (project: Project): string => text(project.mixer[0]);

function beatOf(project: Project, { parts }: AppliedBeat, undo: readonly Command[]): string {
  const channels = new Set(parts.map((p) => p.channelId));
  const tracks = new Set(parts.map((p) => p.playlistTrackId));
  const patterns = new Set(parts.flatMap((p) => Object.values(p.patterns)));
  const sections = undo.flatMap((c) => (c.type === 'removeSections' ? c.sectionIds : []));
  // Lo de sus pistas, sus patrones puestos en otra y las curvas que mueven sus canales.
  const clips = Object.values(project.clips).filter(
    (c) => tracks.has(c.playlistTrackId) || (c.patternId !== undefined && patterns.has(c.patternId)) || (c.kind === 'automation' && [...channels].some((id) => JSON.stringify(c).includes(id))),
  );
  return text([
    [...channels].map((id) => project.channels[id] ?? null),
    [...tracks].map((id) => project.playlistTracks[id] ?? null),
    [...patterns].map((id) => project.patterns[id] ?? null),
    clips.sort((a, b) => (a.id < b.id ? -1 : 1)),
    sections.map((id) => project.sections[id] ?? null),
    [...new Set(parts.map((p) => p.mixerTrack))].filter((i) => i > 0).map((i) => project.mixer[i]),
  ]);
}

/** Lo que hay que recordar de un beat recién montado. `inverse` es lo que deshace haberlo montado. */
export function mountedBeat(after: Project, applied: AppliedBeat, inverse: Command): MountedBeat {
  const undo = flat(inverse).filter((c) => REMOVES.has(c.type));
  return { applied, undo, left: beatOf(after, applied, undo), master: masterOf(after) };
}

/**
 * El mismo beat después de que el Compositor le rehaga una parte: eso no es tocarlo,
 * salvo que ya lo estuviera. `inverse` es lo que deshace haberla rehecho.
 */
export function remounted(beat: MountedBeat, after: Project, inverse: Command): MountedBeat {
  const before = structuredClone(after);
  applyCommand(before, structuredClone(inverse));
  return beatTouched(before, beat) ? beat : { ...beat, left: beatOf(after, beat.applied, beat.undo) };
}

export const beatIsHere = (project: Project, { applied }: MountedBeat): boolean => applied.parts.some((p) => Object.hasOwn(project.channels, p.channelId));

export const beatTouched = (project: Project, beat: MountedBeat): boolean =>
  beatOf(project, beat.applied, beat.undo) !== beat.left || masterOf(project) !== beat.master;

/**
 * Los comandos que quitan el beat y el proyecto que queda, para montar el siguiente
 * encima. Lo que ya no se puede quitar (porque alguien lo borró) se salta, y un
 * Master que alguien cambió se queda como está.
 */
export function withoutBeat(project: Project, beat: MountedBeat): { commands: Command[]; project: Project } {
  const view = structuredClone(project);
  const keepMaster = masterOf(project) !== beat.master;
  const commands: Command[] = [];
  for (const cmd of beat.undo) {
    if (keepMaster && cmd.type === 'setEffect') continue;
    try {
      applyCommand(view, structuredClone(cmd));
      commands.push(structuredClone(cmd));
    } catch {
      // Ya no está: no hay nada que quitar.
    }
  }
  return { commands, project: view };
}
