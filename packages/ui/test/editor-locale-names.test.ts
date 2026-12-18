import { afterEach, describe, expect, it } from 'vitest';
import { createChannel, ProjectStore, setLocale } from '@orbit/core';
import { insertIdentity } from '../src/editors/mixer/insert-identity';
import { layoutGraph } from '../src/editors/graph/layout';
import { readSource } from './read-source';

/**
 * Crítico C-14: en inglés seguían saliendo «Canal 3», «Pista 1», «Patrón 1»
 * en el Mixer, el grafo y el rack, y en español «Graph editor», «Mute» y
 * «Solo». Los nombres de fábrica se traducen al PINTARLOS; lo guardado no se
 * toca y es lo que se edita al renombrar.
 */
afterEach(() => setLocale('es'));

describe('nombres de fábrica en el idioma de la interfaz', () => {
  it('el Mixer pinta «Insert 3» en inglés y «Canal 3» en español, y edita lo guardado', () => {
    const store = new ProjectStore();
    setLocale('en');
    const id = insertIdentity(store.project, 3);
    expect(id.name).toBe('Insert 3');
    expect(id.rawName).toBe(store.project.mixer[3]!.name);
    setLocale('es');
    expect(insertIdentity(store.project, 3).name).toBe('Canal 3');
  });

  it('el nombre heredado de un carril de fábrica también se traduce; uno propio no', () => {
    const store = new ProjectStore();
    const lane = Object.values(store.project.playlistTracks)[0]!;
    store.dispatch({ type: 'patchPlaylistTrack', trackId: lane.id, patch: { mixerTrack: 4 } });
    setLocale('en');
    expect(insertIdentity(store.project, 4).name).toMatch(/^Track \d+$/);
    const ch = createChannel('sampler', 0, 'Mi Kick');
    ch.mixerTrack = 5;
    store.dispatch({ type: 'addChannel', channel: ch });
    expect(insertIdentity(store.project, 5).name).toBe('Mi Kick');
  });

  it('el grafo pinta las pistas con su nombre traducido', () => {
    const store = new ProjectStore();
    const ch = createChannel('sampler', 0, 'Kick');
    ch.mixerTrack = 2;
    store.dispatch({ type: 'addChannel', channel: ch });
    setLocale('en');
    const layout = layoutGraph(store.project, { showAllTracks: true });
    expect(layout.nodes.find((n) => n.key === 'trk:2')?.label).toBe('Insert 2');
  });

  it('rack y Mixer: sin «Graph editor», «Mute» ni «Solo» fijos; el patrón se pinta traducido', () => {
    const rack = readSource('editors/rack/ChannelRack.tsx');
    expect(rack).not.toContain("tr('Graph editor");
    expect(rack).toContain('{localizedDefaultName(pattern.name)}');
    const mixer = readSource('editors/mixer/Mixer.tsx');
    expect(mixer).not.toContain('title="Mute"');
    expect(mixer).not.toContain('title="Solo"');
    expect(mixer).toContain('defaultValue={initial}');
  });
});
