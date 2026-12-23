/**
 * Abrir un proyecto y darle al Play tiene que sonar.
 *
 * El modo (Patrón o Canción) venía del proyecto de antes. Componer deja modo
 * Canción (V24-01) y una plantilla abierta después, con la Playlist vacía, se
 * quedaba muda; un tema con canción se abría en modo Patrón y tocaba solo el
 * bombo; y en modo Patrón el motor seguía apuntando a un patrón que ya no está.
 * Aquí se compila lo mismo que se le manda al motor y se mira si hay notas.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyProject, createProjectFromTemplate, parseProject, serializeProject, PROJECT_TEMPLATES } from '@orbit/core';
import { compileProject } from '@orbit/engine';

// Primer import del grafo de state/app en frío: ver live-input-midi-releases.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

type App = typeof import('../src/state/app');
let app: App;
let ui: (typeof import('../src/state/ui'))['useUiStore'];
let composer: typeof import('../src/state/composer');

beforeEach(async () => {
  app = await import('../src/state/app');
  ui = (await import('../src/state/ui')).useUiStore;
  composer = await import('../src/state/composer');
  app.store.replaceProject(createEmptyProject());
  ui.setState({ activePatternId: null, pianoRollChannelId: null, playing: false, loopRegion: null });
  app.setPlayMode('pattern');
});

/** Golpes que oiría quien pulse Espacio ahora mismo. */
const heard = (): number => compileProject(app.store.project, app.engine.playMode).events.length;
const mode = (): string => {
  expect(app.engine.playMode.mode).toBe(ui.getState().playMode);
  return ui.getState().playMode;
};

describe('abrir y darle al Play', () => {
  it('una plantilla abierta después de componer suena: vuelve a modo Patrón', () => {
    composer.composeIntoProject({ genre: 'trap', seed: 3 });
    expect(mode()).toBe('song');
    for (const { id } of PROJECT_TEMPLATES.filter((t) => t.id !== 'voz-sobre-beat')) {
      app.store.replaceProject(createProjectFromTemplate(id));
      expect(mode(), id).toBe('pattern');
      expect(heard(), id).toBeGreaterThan(0);
    }
  });

  it('un beat guardado se abre en modo Canción, y suena entero', () => {
    composer.composeIntoProject({ genre: 'trap', seed: 3 });
    const saved = serializeProject(app.store.project);
    const whole = heard();
    app.store.replaceProject(createEmptyProject());
    expect(mode()).toBe('pattern');
    app.store.replaceProject(parseProject(saved));
    expect(mode()).toBe('song');
    expect(heard()).toBe(whole);
  });

  it('volver a sincronizar la sala o restaurar una versión no cambia el modo', () => {
    composer.composeIntoProject({ genre: 'trap', seed: 3 });
    app.setPlayMode('pattern');
    const before = heard();
    app.store.replaceProject(parseProject(serializeProject(app.store.project)));
    expect(mode()).toBe('pattern');
    expect(heard()).toBe(before);
  });

  it('deshacer el beat en un proyecto en blanco devuelve el modo Patrón, y rehacerlo, el Canción', () => {
    composer.composeIntoProject({ genre: 'trap', seed: 3 });
    const whole = heard();
    app.store.undo();
    expect(mode()).toBe('pattern');
    app.store.redo();
    expect(mode()).toBe('song');
    expect(heard()).toBe(whole);
  });

  it('si después se elige otro modo, manda el que se eligió', () => {
    composer.composeIntoProject({ genre: 'trap', seed: 3 });
    app.setPlayMode('pattern');
    app.store.dispatch({ type: 'setTempo', tempo: app.store.project.tempo + 1 });
    app.setPlayMode('song');
    app.store.undo();
    app.store.undo();
    expect(Object.keys(app.store.project.channels)).toHaveLength(0);
    expect(mode()).toBe('song');
  });

  it('el tema que vuelve de un cambio de idioma sigue en modo Canción', async () => {
    const { captureLocaleHandoff, restoreLocaleHandoff } = await import('../src/i18n/locale-session');
    const { parseLocaleHandoff } = await import('../src/i18n/locale-handoff');
    composer.composeIntoProject({ genre: 'trap', seed: 3 });
    const whole = heard();
    const handoff = parseLocaleHandoff(captureLocaleHandoff()!.payload)!;
    app.store.replaceProject(createEmptyProject());
    expect(restoreLocaleHandoff(handoff)).toBe(true);
    expect(mode()).toBe('song');
    expect(heard()).toBe(whole);
  });
});
