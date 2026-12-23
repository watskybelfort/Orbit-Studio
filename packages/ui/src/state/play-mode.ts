import type { Project } from '@orbit/core';

export type PlayModeName = 'pattern' | 'song';

/** El modo en el que un proyecto suena: Canción si hay algo que oír en la Playlist; si no, Patrón. */
export function soundingMode(project: Pick<Project, 'clips' | 'playlistTracks' | 'activeArrangementId'>): PlayModeName {
  const heard = Object.values(project.clips).some((clip) => {
    const track = project.playlistTracks[clip.playlistTrackId];
    return !clip.muted && track?.arrangementId === project.activeArrangementId && !track.muted;
  });
  return heard ? 'song' : 'pattern';
}
