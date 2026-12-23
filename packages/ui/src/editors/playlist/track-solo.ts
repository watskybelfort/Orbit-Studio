/**
 * Solo en una pista de la Playlist (DIS-20). El proyecto solo guarda qué pistas están
 * calladas, así que «en solo» es eso mismo: suena ella y ninguna otra del arreglo. Así
 * lo entiende cualquier versión que abra el archivo.
 */

import type { Command, Id, PlaylistTrack, Project } from '@orbit/core';

function siblings(project: Project, trackId: Id): PlaylistTrack[] {
  const arrangement = project.playlistTracks[trackId]?.arrangementId;
  return Object.values(project.playlistTracks).filter((t) => t.arrangementId === arrangement);
}

export function isTrackSolo(project: Project, trackId: Id): boolean {
  const all = siblings(project, trackId);
  return all.length > 1 && all.every((t) => t.muted === (t.id !== trackId));
}

/** Las que ya estaban calladas antes del primer solo, por arreglo: al quitarlo, vuelven a estarlo. */
const before = new Map<Id, ReadonlySet<Id>>();

/** Pone la pista en solo o, si ya lo está, deja el arreglo como estaba. */
export function toggleTrackSolo(project: Project, trackId: Id): Command[] {
  const all = siblings(project, trackId);
  const arrangement = project.playlistTracks[trackId]?.arrangementId;
  if (arrangement === undefined || all.length < 2) return [];
  let muted: (t: PlaylistTrack) => boolean;
  if (isTrackSolo(project, trackId)) {
    const was = before.get(arrangement);
    before.delete(arrangement);
    muted = (t) => was?.has(t.id) ?? false;
  } else {
    // De un solo a otro: se recuerda lo de antes del primero.
    if (!all.some((t) => isTrackSolo(project, t.id))) before.set(arrangement, new Set(all.filter((t) => t.muted).map((t) => t.id)));
    muted = (t) => t.id !== trackId;
  }
  return all
    .filter((t) => t.muted !== muted(t))
    .map((t) => ({ type: 'patchPlaylistTrack', trackId: t.id, patch: { muted: muted(t) } }));
}
