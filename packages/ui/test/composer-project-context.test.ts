import { describe, expect, it } from 'vitest';
import { createChannel, ProjectStore, type ProjectKey } from '@orbit/core';
import { composeBeat } from '@orbit/sound-library';
import {
  autoFromProject,
  bpmHint,
  composeNotices,
  defaultForm,
  missingPartsNote,
  parseForm,
  tempoFitsGenre,
  toComposeOptions,
  type ProjectContext,
} from '../src/composer/composer-form';
import { newArrangementName, placePlan, projectChanges } from '../src/composer/compose-placement';
import { readSource } from './read-source';

/** El Compositor respeta el proyecto en el que compone (crítico externo C-08). */
const minor: ProjectKey = { root: 0, scale: 'Menor natural', source: 'manual' };
const withBeat = (tempo: number, key?: ProjectKey): ProjectContext => ({ tempo, key, hasContent: true });

describe('«Auto» respeta el proyecto', () => {
  it('tempo del proyecto dentro del rango del género: se compone a ese tempo', () => {
    expect(tempoFitsGenre(142, 'trap')).toBe(true);
    const opts = toComposeOptions(defaultForm(1), [], null, withBeat(142));
    expect(opts.bpm).toBe(142);
    expect(composeBeat(opts).bpm).toBe(142);
  });

  it('fuera del rango, o con el proyecto vacío, decide el género', () => {
    expect(autoFromProject(defaultForm(1), withBeat(100)).bpm).toBeUndefined();
    expect(autoFromProject(defaultForm(1), { tempo: 142, key: minor, hasContent: false })).toEqual({});
  });

  it('la tonalidad del tema entra como tonalidad del beat: no se cambia', () => {
    const opts = toComposeOptions(defaultForm(3), [], null, withBeat(142, minor));
    expect(opts.keyRoot).toBe(0);
    expect(opts.scale).toBe('Menor natural');
    const plan = composeBeat(opts);
    expect(plan.keyRoot).toBe(0);
    expect(plan.scaleName).toBe('Menor natural');
  });

  it('lo fijado a mano manda sobre el proyecto', () => {
    const form = { ...defaultForm(1), bpm: 150, keyRoot: 5 };
    const opts = toComposeOptions(form, [], null, withBeat(142, minor));
    expect(opts.bpm).toBe(150);
    expect(opts.keyRoot).toBe(5);
  });

  it('la pista del campo Tempo dice el número que va a salir', () => {
    expect(bpmHint('trap', null, withBeat(142))).toMatch(/^142 /);
    expect(bpmHint('trap', null, withBeat(100))).toBe('142 (130–160)');
  });
});

describe('dice lo que va a cambiar antes de pulsar', () => {
  it('nada que decir si se respeta todo, o con el proyecto vacío', () => {
    expect(composeNotices(defaultForm(1), withBeat(142, minor))).toEqual([]);
    expect(composeNotices(defaultForm(1), { tempo: 90, key: undefined, hasContent: false })).toEqual([]);
  });

  it('tempo fuera de rango y tema sin tonalidad: lo avisa', () => {
    const notes = composeNotices(defaultForm(1), withBeat(100));
    expect(notes).toHaveLength(2);
    expect(notes[0]).toMatch(/100/);
  });
});

describe('las partes que no salen, con el porqué', () => {
  it('Trap marcado entero: Percusión y FX se explican', () => {
    const plan = composeBeat({ genre: 'trap', seed: 1 });
    const produced = plan.parts.map((p) => p.role);
    const note = missingPartsNote(['kick', 'snare', 'hats', 'perc', 'bass', 'chords', 'melody', 'fx'], produced, 'trap');
    if (produced.includes('perc') && produced.includes('fx')) expect(note).toBeNull();
    else expect(note).toMatch(/Percusión|Perc/);
  });

  it('un género sin sonidos para la parte dice que no la lleva', () => {
    expect(missingPartsNote(['fx'], [], 'boombap')).toMatch(/no lleva FX|has no FX/);
  });

  it('todo lo pedido salió: nada que decir', () => {
    expect(missingPartsNote(['kick'], ['kick', 'snare'], 'trap')).toBeNull();
  });
});

describe('¿añadir al proyecto o en un arreglo nuevo?', () => {
  function storeWithBeat() {
    const store = new ProjectStore();
    store.dispatch({ type: 'addChannel', channel: createChannel('drums', 0, 'Mi kick') });
    return store;
  }

  it('el formulario guarda la elección y por defecto añade', () => {
    expect(defaultForm(1).placement).toBe('append');
    expect(parseForm({ placement: 'new-arrangement' }, 1).placement).toBe('new-arrangement');
    expect(parseForm({ placement: 'raro' }, 1).placement).toBe('append');
  });

  it('en un arreglo nuevo: se crea, se activa y el beat va allí, en un solo deshacer', () => {
    const store = storeWithBeat();
    const before = store.project.activeArrangementId;
    const plan = composeBeat({ genre: 'trap', seed: 2, shape: 'loop', loopBars: 4 });
    const placed = placePlan(store.project, plan, 'new-arrangement', true, newArrangementName(store.project, 'Trap'));
    expect(placed.arrangement?.name).toMatch(/Trap/);
    store.dispatch({ type: 'batch', commands: placed.commands }, { label: 'Componer' });
    const active = store.project.activeArrangementId;
    expect(active).toBe(placed.arrangement!.id);
    const tracks = Object.values(store.project.playlistTracks).filter((t) => t.arrangementId === active);
    expect(tracks.length).toBeGreaterThan(0);
    expect(placed.applied.startBar).toBe(0);
    store.undo();
    expect(store.project.activeArrangementId).toBe(before);
    expect(store.project.arrangements[placed.arrangement!.id]).toBeUndefined();
  });

  it('con el proyecto vacío no se crea arreglo aunque se pida', () => {
    const store = new ProjectStore();
    const plan = composeBeat({ genre: 'trap', seed: 2, shape: 'loop', loopBars: 4 });
    expect(placePlan(store.project, plan, 'new-arrangement', false, 'x').arrangement).toBeNull();
  });

  it('lo que cambió del proyecto se dice en la línea de estado', () => {
    expect(projectChanges({ tempo: 142, key: undefined }, { tempo: 141, key: undefined })[0]).toMatch(/142 → 141/);
    const changes = projectChanges({ tempo: 142, key: undefined }, { tempo: 142, key: { root: 2, scale: 'Menor natural', source: 'composer' } });
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatch(/compositor|composer/);
    expect(projectChanges({ tempo: 142, key: minor }, { tempo: 142, key: minor })).toEqual([]);
  });
});

describe('panel (código fuente real)', () => {
  it('«Componer» vive en un pie fijo, fuera de lo que se desplaza (C-02)', () => {
    const src = readSource('composer/ComposerPanel.tsx');
    const scrollEnd = src.indexOf('<footer className="cmp-footer">');
    expect(scrollEnd).toBeGreaterThan(src.indexOf('<div className="cmp-scroll">'));
    const footer = src.slice(scrollEnd, src.indexOf('</footer>'));
    expect(footer).toContain("tr('Componer', 'Compose')");
    const css = readSource('composer/composer.css');
    expect(css).toMatch(/\.cmp-scroll \{[^}]*overflow: auto/);
    expect(css).toMatch(/\.cmp-footer \{[^}]*flex: none/);
    expect(css).toMatch(/\.composer-panel \{[^}]*overflow: hidden/);
  });

  it('el panel pasa el proyecto al formulario y la elección de dónde al componer', () => {
    const src = readSource('composer/ComposerPanel.tsx');
    expect(src).toContain('toComposeOptions({ ...form, seed }, profiles, reference, ctx)');
    expect(src).toContain('composeIntoProject(options, form.placement)');
  });
});
