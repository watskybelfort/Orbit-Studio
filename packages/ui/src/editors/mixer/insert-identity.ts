/**
 * El nombre y el color con que se enseña un insert del Mixer.
 *
 * Queja del crítico (#15): el insert 1 recibe la pista «Voz», pero su cabecera
 * sigue diciendo «Insert 1» y solo lleva una etiqueta pequeña «← Voz». En FL
 * el canal toma el nombre de lo que tiene enrutado. Aquí igual: mientras el
 * insert conserve su nombre de fábrica y le llegue UNA sola cosa —un carril
 * de la Playlist, un canal del rack o la carpeta que lo usa de bus—, se enseña
 * con el nombre y el color de esa cosa. Un nombre puesto a mano siempre manda.
 *
 * Es solo VISTA: no se escribe en el proyecto (no ensucia el historial ni
 * pelea con la colaboración), y renombrar el insert a mano lo fija.
 */

import { busTracks, type Project } from '@orbit/core';

/** El nombre que reparte `createEmptyProject` / `addMixerTrack`. */
const FACTORY_NAME = /^Insert \d+$/;

export interface InsertIdentity {
  name: string;
  color: string;
  /** true = sale de lo enrutado (el insert no tiene nombre propio). */
  derived: boolean;
  /** De dónde sale, para el tooltip: «carril de la Playlist», «canal», «carpeta». */
  from?: 'carril' | 'canal' | 'carpeta';
}

export function insertIdentity(project: Project, index: number): InsertIdentity {
  const track = project.mixer[index];
  if (!track) return { name: `#${index}`, color: '', derived: false };
  const own: InsertIdentity = { name: track.name, color: track.color, derived: false };
  if (index === 0 || !FACTORY_NAME.test(track.name.trim())) return own;

  const sources: { name: string; color: string; from: InsertIdentity['from'] }[] = [];
  const bus = busTracks(project).get(index);
  if (bus) sources.push({ name: bus.name, color: bus.color, from: 'carpeta' });
  for (const pt of Object.values(project.playlistTracks)) {
    if (pt.arrangementId !== project.activeArrangementId || (pt.mixerTrack ?? 0) !== index) continue;
    sources.push({ name: pt.name, color: pt.color, from: 'carril' });
  }
  if (!bus) {
    for (const id of project.channelOrder) {
      const ch = project.channels[id];
      if (ch && ch.mixerTrack === index) sources.push({ name: ch.name, color: ch.color, from: 'canal' });
    }
  }
  // Una sola fuente (o varias con el mismo nombre: las tomas de un carril
  // duplicado, «Voz» y «Voz»): ese es el nombre. Con varias distintas, el
  // insert es una suma y su nombre de fábrica no engaña a nadie.
  const names = new Set(sources.map((s) => s.name.trim()).filter((n) => n !== ''));
  if (names.size !== 1) return own;
  const first = sources.find((s) => s.name.trim() !== '')!;
  return { name: first.name.trim(), color: first.color || track.color, derived: true, from: first.from };
}
