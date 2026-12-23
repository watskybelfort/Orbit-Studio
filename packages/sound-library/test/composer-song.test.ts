/** Qué toma «Auto» del tema en el que se compone (V24-03). */

import { describe, expect, it } from 'vitest';
import { ProjectStore, createEmptyProject, inScale, SCALES, type ProjectKey } from '@orbit/core';
import { composeBeat, planToCommands, songContext, songDefaults, type SongContext } from '../src';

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

  it('un tempo con decimales no se redondea: el audio que ya hay seguiría en su sitio', () => {
    const project = createEmptyProject();
    project.tempo = 144.47;
    expect(compose(project).store.project.tempo).toBe(144.47);
  });
});
