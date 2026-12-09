/**
 * Dónde cae un audio importado con Archivo → Importar audio… (puro).
 *
 * Al soltar un archivo, el sitio lo dice el puntero. Al importarlo desde el
 * menú no hay puntero, así que la decisión es esta:
 *
 * - **Playlist vacía** (sin clips): es el beat con el que arranca la sesión.
 *   Entra en el compás 1 de la primera «Pista N» libre, que pasa a llamarse
 *   «Beat»; si no hay ninguna, se crea. Así la voz que se grabe después
 *   (`planVocalSetup`, que hace lo mismo con «Voz») cae en otra pista.
 * - **Con clips**: entra en el cursor de reproducción, en la primera «Pista N»
 *   que no tenga nada; si no queda ninguna, en una pista nueva. Una pista con
 *   clips o con un nombre puesto por el usuario no se toca nunca: la «Voz» que
 *   preparó Grabar → Preparar la pista de voz sigue vacía hasta la toma, y un
 *   beat que cayera ahí se mezclaría con ella.
 *
 * Devuelve los comandos de preparación de la pista (crear o renombrar) para que
 * quien llama los despache por el bus antes de colocar los clips con
 * `addAudioClips`, que ya va en un solo dispatch propio.
 */

import { createPlaylistTrack, type Command, type Id, type Project } from '@orbit/core';

export const BEAT_TRACK_NAME = 'Beat';

export interface BeatImportPlan {
  trackId: Id;
  startBeat: number;
  /** Crear o renombrar la pista: vacío si se usa tal cual. */
  setup: Command[];
  trackCreated: boolean;
  trackRenamed: boolean;
}

const isDefaultName = (name: string): boolean => /^pista \d+$/.test(name.trim().toLocaleLowerCase());

export function planBeatImport(project: Project, caretBeat: number): BeatImportPlan {
  const arrangementId = project.activeArrangementId;
  const tracks = Object.values(project.playlistTracks)
    .filter((t) => t.arrangementId === arrangementId)
    .sort((a, b) => a.order - b.order);
  const clips = Object.values(project.clips);
  const used = new Set(clips.map((c) => c.playlistTrackId));
  const arrangementEmpty = !tracks.some((t) => used.has(t.id));

  const startBeat = arrangementEmpty ? 0 : Math.max(0, caretBeat);

  // Con la playlist vacía, una pista ya llamada «Beat» (puesta a mano, o de
  // una importación deshecha a medias) gana a cualquier otra.
  const named = arrangementEmpty ? tracks.find((t) => t.name === BEAT_TRACK_NAME) : undefined;
  if (named) {
    return { trackId: named.id, startBeat, setup: [], trackCreated: false, trackRenamed: false };
  }

  // Una pista libre: sin clips y con su nombre de fábrica (con la playlist
  // vacía ninguna tiene clips, así que basta el nombre).
  const free = tracks.find((t) => !used.has(t.id) && isDefaultName(t.name));

  if (free) {
    const rename = arrangementEmpty;
    return {
      trackId: free.id,
      startBeat,
      setup: rename ? [{ type: 'patchPlaylistTrack', trackId: free.id, patch: { name: BEAT_TRACK_NAME } }] : [],
      trackCreated: false,
      trackRenamed: rename,
    };
  }

  // Al final de verdad: tras borrar pistas, `order` puede tener huecos y
  // `tracks.length` chocaría con una que ya existe.
  const order = tracks.reduce((max, t) => Math.max(max, t.order), -1) + 1;
  const track = createPlaylistTrack(
    arrangementId,
    order,
    arrangementEmpty ? BEAT_TRACK_NAME : undefined,
  );
  return {
    trackId: track.id,
    startBeat,
    setup: [{ type: 'addPlaylistTrack', track }],
    trackCreated: true,
    trackRenamed: false,
  };
}
