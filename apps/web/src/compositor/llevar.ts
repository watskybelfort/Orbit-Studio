/** El beat de la página, en un archivo: el proyecto de Orbit o su MIDI. */

import { encodeMidi, newId, type Project, ProjectStore, serializeProject } from '@orbit/core';
import { type Beat, sinVoz } from '../estudio/beat';

const VUELTAS = 4;

/** Una copia sin la voz. El de la portada es un patrón suelto: sale puesto en la Playlist, para que «Canción» también suene. */
function copia(beat: Beat, proyecto: Project): Project {
  const store = new ProjectStore(sinVoz(proyecto));
  if (beat.modo.mode === 'pattern') {
    const { patternId } = beat.modo;
    const { activeArrangementId, playlistTracks } = store.project;
    const pista = Object.values(playlistTracks).filter((p) => p.arrangementId === activeArrangementId).sort((a, b) => a.order - b.order)[0]!;
    store.dispatch({
      type: 'addClips',
      clips: Array.from({ length: VUELTAS }, (_, i) => ({ id: newId(), kind: 'pattern' as const, playlistTrackId: pista.id, patternId, start: i * beat.largo, length: beat.largo, muted: false })),
    });
  }
  store.dispatch({ type: 'setMeta', patch: { title: beat.nombre } });
  return store.project;
}

export const enOrbit = (beat: Beat, proyecto: Project): string => serializeProject(copia(beat, proyecto));
export const enMidi = (beat: Beat, proyecto: Project): Uint8Array => encodeMidi(copia(beat, proyecto), { mode: 'song' });
