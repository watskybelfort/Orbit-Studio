/**
 * Componer en un proyecto nuevo y darle al Play tiene que sonar (V24-01).
 *
 * Antes el beat se montaba detrás de un «Patrón 1» vacío, que era el que se veía
 * en el rack y el que tocaba el modo Patrón: catorce lecturas del medidor, las
 * catorce a cero. Aquí se compone de verdad, por los dos caminos (el panel y el
 * puente de Claude), y se mira qué quedó abierto y qué va a sonar.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyProject } from '@orbit/core';
import { ToolExecutor } from '@orbit/claude-bridge';
import { composeBeat, type ComposeOptions } from '@orbit/sound-library';
import { reactToBeat, type ComposeSituation } from '../src/composer/compose-focus';

// Primer import del grafo de state/app en frío: ver live-input-midi-releases.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const parado: ComposeSituation = {
  playing: false,
  recording: false,
  playMode: 'pattern',
  soundingPatternAlive: true,
  loopRegion: null,
};

describe('qué mueve un beat recién montado', () => {
  it('parado: lo abre y deja el Play listo', () => {
    expect(reactToBeat(parado, 0)).toEqual({ show: true, cue: true, dropLoop: false });
    expect(reactToBeat({ ...parado, playMode: 'song' }, 64)).toEqual({ show: true, cue: true, dropLoop: false });
  });

  it('sonando la canción se ve, pero ni el modo ni el cursor se mueven', () => {
    expect(reactToBeat({ ...parado, playing: true, playMode: 'song' }, 64)).toEqual({ show: true, cue: false, dropLoop: false });
  });

  it('sonando un patrón no se le cambia a nadie lo que oye, salvo que ya no exista', () => {
    const sonando = { ...parado, playing: true };
    expect(reactToBeat(sonando, 0)).toEqual({ show: false, cue: false, dropLoop: false });
    expect(reactToBeat({ ...sonando, soundingPatternAlive: false }, 0)).toEqual({ show: true, cue: false, dropLoop: false });
  });

  it('grabando no se toca nada', () => {
    expect(reactToBeat({ ...parado, recording: true, soundingPatternAlive: false }, 0)).toEqual({ show: false, cue: false, dropLoop: false });
  });

  it('una región marcada se quita solo si el beat empieza fuera de ella', () => {
    const drop = (start: number, end: number, beat: number) => reactToBeat({ ...parado, loopRegion: { start, end } }, beat).dropLoop;
    expect(drop(0, 16, 64)).toBe(true);
    expect(drop(0, 64, 64)).toBe(true);
    expect(drop(64, 80, 64)).toBe(false);
  });
});

describe('componer de verdad', () => {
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
  afterEach(() => vi.restoreAllMocks());

  /** Notas del patrón y el canal que quedaron abiertos. */
  const openNotes = () => {
    const { activePatternId, pianoRollChannelId } = ui.getState();
    return app.store.project.patterns[activePatternId ?? '']?.notes[pianoRollChannelId ?? ''] ?? [];
  };

  it('desde el panel: modo Canción desde el compás 1 y un patrón con notas a la vista', () => {
    const plan = composer.composeIntoProject({ genre: 'trap', seed: 3 })!;
    expect(plan).not.toBeNull();
    expect(app.engine.playMode).toEqual({ mode: 'song' });
    expect(ui.getState()).toMatchObject({ playMode: 'song', positionBeats: 0 });
    expect(openNotes().length).toBeGreaterThan(0);
    expect(app.store.project.patternOrder.every((id) => Object.keys(app.store.project.patterns[id]!.notes).length > 0)).toBe(true);
  });

  it('desde el puente de Claude pasa lo mismo, y el panel puede rehacer su melodía', async () => {
    const executor = new ToolExecutor(app.store, undefined, undefined, undefined, undefined, undefined, composer.composerHost());
    await executor.execute('compose_beat', { genre: 'reggaeton', seed: 2 });
    expect(app.engine.playMode).toEqual({ mode: 'song' });
    expect(openNotes().length).toBeGreaterThan(0);
    const before = JSON.stringify(openNotes().map((n) => [n.start, n.key]));
    composer.recomposeLast('melody', false);
    expect(composer.useComposerStore.getState().error).toBeNull();
    expect(JSON.stringify(openNotes().map((n) => [n.start, n.key]))).not.toBe(before);
  });

  it('Claude rehace la melodía de un beat hecho en el panel', async () => {
    composer.composeIntoProject({ genre: 'boombap', seed: 3 });
    const executor = new ToolExecutor(app.store, undefined, undefined, undefined, undefined, undefined, composer.composerHost());
    const before = JSON.stringify(openNotes().map((n) => [n.start, n.key]));
    await executor.execute('recompose_part', { part: 'melody', seed: 99 });
    expect(JSON.stringify(openNotes().map((n) => [n.start, n.key]))).not.toBe(before);
  });

  it('un segundo beat deja el Play donde empieza él', () => {
    composer.composeIntoProject({ genre: 'trap', seed: 3, shape: 'loop', loopBars: 4 });
    app.setPlayMode('pattern');
    const seek = vi.spyOn(app.engine, 'seek');
    composer.composeIntoProject({ genre: 'trap', seed: 4, shape: 'loop', loopBars: 4 });
    expect(ui.getState()).toMatchObject({ playMode: 'song', positionBeats: 16 });
    expect(seek.mock.lastCall).toEqual([16]);
  });

  it('si esta semilla no trae nada de lo pedido, lo dice y no toca el proyecto', () => {
    const before = JSON.stringify(app.store.project);
    const tries = Array.from({ length: 40 }, (_, seed): ComposeOptions => ({ genre: 'reggaeton', shape: 'loop', loopBars: 4, roles: ['perc'], seed }));
    expect(composer.composeIntoProject(tries.find((o) => composeBeat(o).parts.length === 0)!)).toBeNull();
    expect(composer.useComposerStore.getState().error).toBe('Percusión no salió con esta semilla: prueba otra.');
    expect(JSON.stringify(app.store.project)).toBe(before);
  });

  it('deshacer deja el rack y el Piano Roll con lo que hay, no con ids muertos', async () => {
    const { channelInUse, patternInUse } = await import('@orbit/core');
    const [blank] = app.store.project.patternOrder;
    composer.composeIntoProject({ genre: 'trap', seed: 3 });
    app.store.undo();
    expect(patternInUse(app.store.project, ui.getState().activePatternId)).toBe(blank);
    expect(channelInUse(app.store.project, ui.getState().pianoRollChannelId)).toBeUndefined();
  });

  it('rehacer el verso no salta al hook: se queda el patrón que se mira', async () => {
    composer.composeIntoProject({ genre: 'trap', seed: 3 });
    const { useLastBeat } = await import('../src/state/last-beat');
    const { applied } = useLastBeat.getState().beat!;
    const bass = applied.parts.find((p) => p.role === 'bass')!;
    const patterns = Object.values(bass.patterns);
    for (const id of patterns) {
      app.setActivePattern(id);
      composer.recomposeLast('bass', false);
      expect(ui.getState()).toMatchObject({ activePatternId: id, pianoRollChannelId: bass.channelId });
    }
  });
});
