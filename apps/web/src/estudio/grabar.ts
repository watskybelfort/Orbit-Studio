/**
 * El beat de la portada, grabado: lo mismo que suena al pulsar el anillo, y con
 * el mismo motor. Es para quien no puede oírlo en vivo: sin JavaScript, o con un
 * navegador que no trae lo que el motor necesita.
 *
 * Solo se ejecuta al construir (herramientas/grabacion.ts).
 */

import { createProjectFromTemplate, newId, ProjectStore } from '@orbit/core';
import { compileProject, encodeOpusFile, renderProject } from '@orbit/engine';

/** Cuatro vueltas: 6,9 s, más la cola de la reverb. */
const VUELTAS = 4;
const COMPAS = 4;
/** -9 dB: entra bajo, como en vivo, y el códec no satura los picos. */
const GANANCIA = 0.355;

export function grabarBeat(): Uint8Array {
  const store = new ProjectStore(createProjectFromTemplate('trap'));
  const { patternOrder, playlistTracks } = store.project;
  store.dispatch({
    type: 'addClips',
    clips: [{ id: newId(), kind: 'pattern', playlistTrackId: Object.keys(playlistTracks)[0]!, patternId: patternOrder[0]!, start: 0, length: VUELTAS * COMPAS, muted: false }],
  });
  const { left, right } = renderProject(compileProject(store.project, { mode: 'song' }), { sampleRate: 48000, tailSeconds: 1.5 });
  const pcm = new Float32Array(left.length * 2);
  for (let i = 0; i < left.length; i++) {
    pcm[i * 2] = left[i]! * GANANCIA;
    pcm[i * 2 + 1] = right[i]! * GANANCIA;
  }
  return encodeOpusFile(pcm, { channels: 2, bitrate: 96000, tags: { TITLE: 'Trap', ARTIST: 'Orbit Studio' } });
}
