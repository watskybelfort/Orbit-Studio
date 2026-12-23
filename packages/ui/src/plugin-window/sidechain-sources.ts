/**
 * Qué pistas se ofrecen para mandar en un sidechain (PLG-27): las que tienen algo, con
 * el bombo arriba. Antes salían las 25, casi todas vacías. Pura.
 */

import { trackOfChannel, usedTracks, type Project } from '@orbit/core';

export interface SidechainSource {
  track: number;
  name: string;
  kick: boolean;
}

/** «Bombo», «Kick 2», «BD»: lo que casi siempre se busca. */
const KICK = /(^|[^a-z])(bombos?|kicks?|bd)([^a-z]|$)/i;

/** `own`: su propia pista, que no se puede escuchar a sí misma. `current`: la elegida, que sale aunque ya no tenga nada. */
export function sidechainSources(project: Project, own: number, current: number | undefined): SidechainSource[] {
  const kicks = new Set(
    Object.values(project.channels).filter((c) => KICK.test(c.name)).map((c) => trackOfChannel(project, c.id)),
  );
  const used = new Set(usedTracks(project));
  return project.mixer
    .map(({ name }, track) => ({ track, name, kick: track > 0 && (kicks.has(track) || KICK.test(name)) }))
    .filter(({ track }) => track === current || (track > 0 && track !== own && used.has(track)))
    .sort((a, b) => Number(b.kick) - Number(a.kick));
}
