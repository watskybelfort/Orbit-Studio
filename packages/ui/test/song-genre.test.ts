/**
 * Qué Autotune se pone en cada género (V24-06). Se elegía por el tempo: el boom
 * bap recibía el de reggaetón, y el techno y el rave, el de trap duro, en veinte
 * semillas de veinte. Aquí se compone de verdad y se mira qué sale.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { COMMANDS_VERSION, createEmptyProject, createProjectFromTemplate } from '@orbit/core';
import { COMPOSER_GENRES, type ComposerGenre } from '@orbit/sound-library';

// Primer import del grafo de state/app en frío: ver live-input-midi-releases.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const OWN_PRESET: Record<ComposerGenre, string> = {
  trap: 'trap-duro',
  reggaeton: 'reggaeton',
  neoperreo: 'reggaeton',
  boombap: 'boom-bap-suave',
  techno: 'natural',
  rave: 'natural',
};

describe('el Autotune del género del tema', () => {
  let app: typeof import('../src/state/app');
  let composer: typeof import('../src/state/composer');
  let genre: typeof import('../src/state/song-genre');
  let room: (typeof import('../src/collab/collab-state'))['useCollabStore'];
  let presetForGenre: (typeof import('../src/state/record-autotune'))['presetForGenre'];

  beforeEach(async () => {
    app = await import('../src/state/app');
    composer = await import('../src/state/composer');
    genre = await import('../src/state/song-genre');
    room = (await import('../src/collab/collab-state')).useCollabStore;
    ({ presetForGenre } = await import('../src/state/record-autotune'));
    room.setState({ phase: 'off', roomVersion: COMMANDS_VERSION });
    app.store.replaceProject(createEmptyProject());
  });

  const preset = () => presetForGenre(genre.currentMixGenre());

  // En una sala con alguien en la v3.24 el género no se escribe (no lo entiende),
  // pero el Autotune tiene que acertar igual.
  const ROOMS = [
    ['sin sala', 'off', COMMANDS_VERSION],
    ['sala al día', 'online', COMMANDS_VERSION],
    ['sala con una v3.24', 'online', 1],
  ] as const;
  it.each(COMPOSER_GENRES.flatMap((g) => ROOMS.map((r) => [g, ...r] as const)))('%s, %s', (g, _room, phase, roomVersion) => {
    room.setState({ phase, roomVersion });
    for (let seed = 1; seed <= 6; seed++) {
      app.store.replaceProject(createEmptyProject());
      composer.composeIntoProject({ genre: g, seed, shape: 'loop', loopBars: 2 });
      expect(preset(), `semilla ${seed}, ${app.store.project.tempo} BPM`).toBe(OWN_PRESET[g]);
      expect(app.store.project.meta.genre).toBe(roomVersion >= 2 ? g : undefined);
    }
  });

  it('las plantillas ya lo saben al abrirse', () => {
    app.store.replaceProject(createProjectFromTemplate('boombap'));
    expect(preset()).toBe('boom-bap-suave');
  });

  it('sin género manda el tempo, y donde caben dos se queda en Natural', () => {
    app.store.dispatch({ type: 'setTempo', tempo: 92 });
    expect(preset()).toBe('natural');
    app.store.dispatch({ type: 'setTempo', tempo: 142 });
    expect(preset()).toBe('trap-duro');
  });

  it('abrir otro proyecto no hereda el género del último beat', () => {
    composer.composeIntoProject({ genre: 'boombap', seed: 1, shape: 'loop', loopBars: 2 });
    app.store.replaceProject(createEmptyProject());
    expect(genre.currentGenre()).toBeNull();
  });
});
