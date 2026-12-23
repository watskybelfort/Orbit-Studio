/**
 * Dónde va cada escena de la vista Live: una columna por canal y una fila por parte.
 * Sin React.
 */

import type { Channel, Id, Pattern, Project } from '@orbit/core';

export interface LiveColumn {
  /** `null`: las escenas que tocan varios canales, o ninguno. */
  channel: Channel | null;
  /** Una casilla por fila. */
  cells: (LiveCell | null)[];
}

export interface LiveCell {
  pattern: Pattern;
  /** El nombre sin el del canal, que ya lo dice la columna. */
  label: string;
}

const SEPARATOR = ' · ';

/** El único canal con notas; en una escena vacía, el que diga su nombre. */
function channelOf(pattern: Pattern, project: Project): Channel | null {
  const played = project.channelOrder.filter((id) => (pattern.notes[id]?.length ?? 0) > 0);
  if (played.length === 1) return project.channels[played[0]!] ?? null;
  if (played.length > 1) return null;
  const named = project.channelOrder.find((id) => pattern.name.startsWith(`${project.channels[id]?.name}${SEPARATOR}`));
  return named ? (project.channels[named] ?? null) : null;
}

/** «Bombo · Verso» es la parte «Verso». Sin parte en el nombre, `null`. */
function partOf(name: string): string | null {
  const at = name.indexOf(SEPARATOR);
  return at < 0 ? null : name.slice(at + SEPARATOR.length).trim() || null;
}

/** Cuándo entra cada escena en la canción. */
function firstBeats(project: Project): Map<Id, number> {
  const first = new Map<Id, number>();
  for (const clip of Object.values(project.clips)) {
    if (clip.kind !== 'pattern' || !clip.patternId) continue;
    first.set(clip.patternId, Math.min(first.get(clip.patternId) ?? Infinity, clip.start));
  }
  return first;
}

/**
 * Las columnas, o `null` si las escenas no se reparten por canales: con cada una
 * tocándolo todo, una sola columna sería peor que la rejilla seguida.
 */
export function liveColumns(project: Project): LiveColumn[] | null {
  const starts = firstBeats(project);
  const scenes = project.patternOrder.flatMap((id) => {
    const pattern = project.patterns[id];
    return pattern ? [{ pattern, channel: channelOf(pattern, project), part: partOf(pattern.name) }] : [];
  });
  if (new Set(scenes.flatMap((s) => (s.channel ? [s.channel.id] : []))).size < 2) return null;

  // La fila es la parte; si un canal la repite, la segunda va en la fila siguiente.
  const rows = new Map<string, { start: number; order: number; turn: number }>();
  const seen = new Map<string, number>();
  const placed = scenes.map((scene, order) => {
    const channel = scene.channel?.id ?? '';
    const turn = seen.get(`${channel}\n${scene.part}`) ?? 0;
    seen.set(`${channel}\n${scene.part}`, turn + 1);
    const row = `${scene.part ?? ''}\n${turn}`;
    return { ...scene, channel, turn, row, order };
  });
  for (const { row, part, pattern, order, turn } of placed) {
    const base = rows.get(`${part ?? ''}\n0`);
    const start = turn > 0 && base ? base.start : (starts.get(pattern.id) ?? Infinity);
    const now = rows.get(row);
    if (now) now.start = Math.min(now.start, start);
    else rows.set(row, { start, order: turn > 0 && base ? base.order : order, turn });
  }
  // La repetida entra justo detrás de la suya, aunque la suya haya bajado después.
  for (const [row, value] of rows) {
    const base = rows.get(`${row.split('\n')[0]}\n0`);
    if (base) Object.assign(value, { start: base.start, order: base.order });
  }
  const order = [...rows].sort(([, a], [, b]) => compare(a.start, b.start) || a.order - b.order || a.turn - b.turn).map(([row]) => row);

  const columns = [null, ...project.channelOrder.map((id) => project.channels[id] ?? null)];
  return columns.flatMap((channel, i) => {
    if (i > 0 && !channel) return [];
    const own = placed.filter((s) => s.channel === (channel?.id ?? ''));
    if (own.length === 0) return [];
    const cells = order.map((row) => {
      const scene = own.find((s) => s.row === row);
      if (!scene) return null;
      const name = channel && scene.part ? scene.part : scene.pattern.name;
      return { pattern: scene.pattern, label: scene.turn > 0 && scene.part ? `${name} ${scene.turn + 1}` : name };
    });
    return [{ channel, cells }];
  });
}

const compare = (a: number, b: number): number => (a === b ? 0 : a < b ? -1 : 1);

/** Cuánto lleva el bucle, de 0 a 1. */
export function loopProgress(beats: number, length: number): number {
  return length > 0 ? (((beats % length) + length) % length) / length : 0;
}
