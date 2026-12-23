/** Qué toma «Auto» del tema en el que se compone (V24-03). */

import { describe, expect, it } from 'vitest';
import { ProjectStore, createChannel, createEmptyProject, inScale, newId, SCALES, type ProjectKey } from '@orbit/core';
import {
  composeBeat,
  isComposerGenre,
  planToCommands,
  rememberBeat,
  songContext,
  songDefaults,
  songGenre,
  type ComposerGenre,
  type SongContext,
} from '../src';

const fa: ProjectKey = { root: 5, scale: 'Menor natural', source: 'manual' };
const blank: SongContext = { tempo: 140, key: undefined, hasContent: false };
const started: SongContext = { ...blank, hasContent: true };

describe('tonalidad', () => {
  it('la puesta a mano manda también con el proyecto en blanco', () => {
    expect(songDefaults({ genre: 'trap' }, { ...blank, key: fa })).toEqual({ keyRoot: 5, scale: 'Menor natural' });
  });

  it('una deducida solo cuenta si ya hay tema', () => {
    const detected: ProjectKey = { ...fa, source: 'audio' };
    expect(songDefaults({ genre: 'trap' }, { ...blank, key: detected })).toEqual({});
    expect(songDefaults({ genre: 'trap' }, { ...started, tempo: 142, key: detected })).toMatchObject({ keyRoot: 5 });
  });

  it('lo que se pide al componer gana, y la escala del tema no se pega a otra tónica', () => {
    const song = { ...blank, key: fa };
    expect(songDefaults({ genre: 'trap', keyRoot: 11 }, song)).toEqual({});
    expect(songDefaults({ genre: 'trap', keyRoot: 5 }, song)).toEqual({ scale: 'Menor natural' });
    expect(songDefaults({ genre: 'trap', scale: 'Dórico' }, song)).toEqual({ keyRoot: 5 });
  });

  it('una escala que el compositor no conoce deja solo la tónica', () => {
    expect(songDefaults({ genre: 'trap' }, { ...blank, key: { ...fa, scale: 'toString' } })).toEqual({ keyRoot: 5 });
  });

  it('una referencia trae su tono, salvo que el tema tenga uno a mano', () => {
    expect(songDefaults({ genre: 'trap' }, { ...started, tempo: 150, key: fa }, true)).toEqual({ keyRoot: 5, scale: 'Menor natural' });
    expect(songDefaults({ genre: 'trap' }, { ...started, tempo: 150, key: { ...fa, source: 'midi' } }, true)).toEqual({});
  });
});

describe('tempo', () => {
  it('el de fábrica en un proyecto en blanco no lo eligió nadie', () => {
    expect(songDefaults({ genre: 'trap' }, blank).bpm).toBeUndefined();
    expect(songDefaults({ genre: 'trap' }, started).bpm).toBe(140);
  });

  it('el elegido manda, quepa o no en el género', () => {
    expect(songDefaults({ genre: 'trap' }, { ...blank, tempo: 150 }).bpm).toBe(150);
    expect(songDefaults({ genre: 'trap' }, { ...blank, tempo: 100 }).bpm).toBe(100);
    expect(songDefaults({ genre: 'trap', bpm: 145 }, { ...blank, tempo: 100 }).bpm).toBeUndefined();
  });

  it('el que dejó un beat anterior no obliga al de otro género, pero sí a otro del mismo', () => {
    const afterTrap = { ...started, tempo: 143, composedTempo: 143 };
    expect(songDefaults({ genre: 'reggaeton' }, afterTrap).bpm).toBeUndefined();
    expect(songDefaults({ genre: 'trap' }, afterTrap).bpm).toBe(143);
    // Lo cambió alguien después: ya es una decisión.
    expect(songDefaults({ genre: 'reggaeton' }, { ...afterTrap, tempo: 150 }).bpm).toBe(150);
  });

  it('fuera de lo que el compositor sabe escribir decide el género, sin reventar', () => {
    for (const tempo of [20, 400]) {
      const asked = { genre: 'trap', seed: 1, ...songDefaults({ genre: 'trap' }, { ...blank, tempo }) } as const;
      expect(composeBeat(asked).bpm, String(tempo)).toBeGreaterThan(100);
    }
  });
});

describe('del tema al proyecto', () => {
  const compose = (project = createEmptyProject()) => {
    const store = new ProjectStore(project);
    const plan = composeBeat({ genre: 'trap', seed: 12, ...songDefaults({ genre: 'trap' }, songContext(store.project)) });
    store.dispatch({ type: 'batch', commands: planToCommands(store.project, plan).commands });
    return { store, plan };
  };

  it('con Fa menor a mano y 150 BPM, el beat queda entero en Fa menor y a 150', () => {
    const project = createEmptyProject();
    project.key = { ...fa };
    project.tempo = 150;
    const { store, plan } = compose(project);
    expect(store.project.tempo).toBe(150);
    expect(store.project.key).toEqual(fa);
    const melodic = plan.parts.filter((p) => ['bass', 'chords', 'melody'].includes(p.role)).flatMap((p) => p.patterns.flatMap((x) => x.notes));
    const beats = (inside: boolean) =>
      melodic.filter((n) => inScale(n.key, 5, SCALES['Menor natural']!) === inside).reduce((s, n) => s + n.duration, 0);
    // Lo de fuera son los préstamos que el género escribe a propósito.
    expect(beats(false) / (beats(true) + beats(false))).toBeLessThan(0.1);
  });

  it('el kit de «Nuevo beat», sin notas, no ata ni el tempo ni el tono; en cuanto suena algo, sí', () => {
    const store = new ProjectStore();
    const kick = createChannel('sampler', 0);
    store.dispatch({ type: 'addChannel', channel: kick });
    store.dispatch({ type: 'setProjectKey', key: { ...fa, source: 'midi' } });
    expect(songDefaults({ genre: 'reggaeton' }, songContext(store.project))).toEqual({});

    const note = { id: newId(), start: 0, duration: 1, key: 60, velocity: 0.8, pan: 0, slide: false };
    store.dispatch({ type: 'addNotes', patternId: store.project.patternOrder[0]!, channelId: kick.id, notes: [note] });
    expect(songDefaults({ genre: 'reggaeton' }, songContext(store.project))).toMatchObject({ bpm: 140, keyRoot: 5 });
  });

  it('un tempo con decimales no se redondea: el audio que ya hay seguiría en su sitio', () => {
    const project = createEmptyProject();
    project.tempo = 144.47;
    expect(compose(project).store.project.tempo).toBe(144.47);
  });
});

describe('género del tema (V24-06)', () => {
  /** Compone y monta un beat. En una sala el género no se guarda. */
  const mount = (store: ProjectStore, genre: ComposerGenre, inRoom = false) => {
    const before = songContext(store.project);
    const options = { genre, seed: 5, shape: 'loop', loopBars: 2 } as const;
    const plan = composeBeat(options);
    const { commands, applied } = planToCommands(store.project, plan, { setGenre: !inRoom });
    store.dispatch({ type: 'batch', commands });
    return rememberBeat(before, store.project, { plan, applied, options });
  };

  it('componer lo escribe en el proyecto, y un solo Deshacer lo quita con el beat', () => {
    const store = new ProjectStore();
    const last = mount(store, 'boombap');
    expect(store.project.meta.genre).toBe('boombap');
    expect(songGenre(store.project, last)).toBe('boombap');
    expect(songGenre(store.project, null)).toBe('boombap');
    store.undo();
    expect(store.project.meta.genre).toBeUndefined();
    expect(songGenre(store.project, last)).toBeNull();
  });

  it('en una sala no va en el lote: manda el último beat mientras quede algo de él', () => {
    const store = new ProjectStore();
    mount(store, 'trap');
    const last = mount(store, 'boombap', true);
    expect(store.project.meta.genre).toBe('trap');
    expect(songGenre(store.project, last)).toBe('boombap');
    store.undo();
    expect(songGenre(store.project, last)).toBe('trap');
  });

  it('lo que alguien elija después gana al último beat', () => {
    const store = new ProjectStore();
    const last = mount(store, 'trap');
    store.dispatch({ type: 'setMeta', patch: { genre: 'techno' } });
    expect(songGenre(store.project, last)).toBe('techno');
    store.dispatch({ type: 'setMeta', patch: { genre: undefined } });
    expect(songGenre(store.project, last)).toBeNull();
  });

  it('el de una versión más nueva se guarda, pero aquí cuenta como ninguno', () => {
    const project = createEmptyProject();
    Object.assign(project.meta, { genre: 'drill' });
    expect(isComposerGenre('drill')).toBe(false);
    expect(songGenre(project, null)).toBeNull();
  });
});
