/**
 * Una sola regla de «pista del Mixer libre», escrita dos veces.
 *
 * `isInsertFree` (Mixer, ui) y `isMixerTrackFree` (compositor, sound-library)
 * tienen que decir lo mismo: sound-library no puede importar ui (grafo de
 * paquetes), y antes el compositor solo miraba canales, efectos y nombre, así
 * que un beat podía caer en la pista de la voz (un carril de la Playlist), en
 * un bus de carpeta o en una pista que recibía envíos. Aquí se comparan las dos
 * en cada caso que distingue la regla.
 */
import { describe, expect, it } from 'vitest';
import { createChannel, createEmptyProject, type Project } from '@orbit/core';
import { isMixerTrackFree } from '@orbit/sound-library';
import { isInsertFree } from '../src/editors/mixer/auto-route';

const slot = { id: 'fx', kind: 'eq' as const, enabled: true, mix: 1, params: {} };

const cases: [string, (p: Project) => void][] = [
  ['proyecto nuevo', () => {}],
  ['nombre propio', (p) => { p.mixer[1]!.name = 'Bombo'; }],
  ['efecto en inserts', (p) => { p.mixer[1]!.slots[0] = slot; }],
  ['efecto de entrada', (p) => { p.mixer[1]!.inputSlots = [slot, null, null, null]; }],
  ['envío propio', (p) => { p.mixer[1]!.sends = [{ target: 5, level: 1 }]; }],
  ['salida a otra pista', (p) => { p.mixer[1]!.routeTo = 5; }],
  ['canal enrutado', (p) => {
    const ch = createChannel('sampler', 0);
    ch.mixerTrack = 1;
    p.channels[ch.id] = ch;
    p.channelOrder.push(ch.id);
  }],
  ['carril de la Playlist', (p) => { Object.values(p.playlistTracks)[0]!.mixerTrack = 1; }],
  ['otra pista sale a ella', (p) => { p.mixer[4]!.routeTo = 1; }],
  ['otra pista le manda un envío', (p) => { p.mixer[4]!.sends = [{ target: 1, level: 0.5 }]; }],
  ['bus de una carpeta', (p) => {
    p.channelGroups['g'] = { id: 'g', name: 'Batería', color: 'x', collapsed: false, busTrack: 1 };
    p.channelGroupOrder.push('g');
  }],
];

describe('isMixerTrackFree (compositor) = isInsertFree (Mixer)', () => {
  it.each(cases)('%s', (_name, mutate) => {
    const project = createEmptyProject('t');
    mutate(project);
    for (let i = 0; i < project.mixer.length; i++) {
      expect(isMixerTrackFree(project, i), `pista ${i}`).toBe(isInsertFree(project, i));
    }
  });

  it('los casos de arriba de verdad ocupan la pista 1', () => {
    for (const [name, mutate] of cases.slice(1)) {
      const project = createEmptyProject('t');
      mutate(project);
      expect(isMixerTrackFree(project, 1), name).toBe(false);
    }
  });
});
