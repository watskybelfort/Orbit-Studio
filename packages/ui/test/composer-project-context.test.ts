import { afterEach, describe, expect, it } from 'vitest';
import { createChannel, ProjectStore, setLocale, type ProjectKey } from '@orbit/core';
import { COMPOSER_ROLES, composeBeat, type SongContext } from '@orbit/sound-library';
import {
  bpmHint,
  composeNotices,
  defaultForm,
  formParts,
  keyHints,
  missingPartsNote,
  parseForm,
  toComposeOptions,
  toggledRoles,
  type ComposerForm,
} from '../src/composer/composer-form';
import { newArrangementName, placePlan, projectChanges } from '../src/composer/compose-placement';
import { readSource } from './read-source';

/** El Compositor respeta el tema en el que compone (C-08, V24-03). La regla se prueba en sound-library. */
const minor: ProjectKey = { root: 0, scale: 'Menor natural', source: 'manual' };
const withBeat = (tempo: number, key?: ProjectKey): SongContext => ({ tempo, key, hasContent: true });
const blank = (tempo = 140, key?: ProjectKey): SongContext => ({ ...withBeat(tempo, key), hasContent: false });

describe('«Auto» respeta el tema', () => {
  it('su tempo se compone tal cual', () => {
    const opts = toComposeOptions(defaultForm(1), [], null, withBeat(142));
    expect(opts.bpm).toBe(142);
    expect(composeBeat(opts).bpm).toBe(142);
  });

  it('también en un proyecto en blanco, si se pusieron a mano', () => {
    const opts = toComposeOptions(defaultForm(1), [], null, blank(150, { ...minor, root: 5 }));
    expect(opts).toMatchObject({ bpm: 150, keyRoot: 5, scale: 'Menor natural' });
    // El de fábrica no lo puso nadie: decide el género.
    const auto = toComposeOptions(defaultForm(1), [], null, blank());
    expect(auto.bpm).toBeUndefined();
    expect(auto.keyRoot).toBeUndefined();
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

  it('los campos en Auto dicen lo que va a salir', () => {
    expect(bpmHint('trap', null, withBeat(97.5))).toBe('97,5 del tema');
    expect(bpmHint('trap', null, blank())).toBe('142 (130–160)');
    const form = defaultForm(1);
    expect(keyHints(form, blank(140, minor))).toEqual({ root: 'Auto · Do del tema', scale: 'Escala del tema' });
    expect(keyHints(form, blank())).toEqual({ root: 'Auto', scale: 'Escala del género' });
    // Con otra tónica, la escala del tema ya no pinta nada.
    expect(keyHints({ ...form, keyRoot: 7 }, blank(140, minor)).scale).toBe('Escala del género');
  });
});

describe('dice lo que no coincide antes de pulsar, con su salida al lado', () => {
  /** Lo que queda en el formulario tras elegir una salida del aviso. */
  const choose = (form: ComposerForm, song: SongContext, label: RegExp) => {
    const choice = composeNotices(form, song).flatMap((n) => n.choices).find((c) => label.test(c.label));
    expect(choice, String(label)).toBeDefined();
    return { form: { ...form, ...choice!.form }, song: { ...song, key: choice!.key ?? song.key } };
  };
  const composed = (form: ComposerForm, song: SongContext) => toComposeOptions(form, [], null, song);

  it('nada que decir si coincide, o si nadie eligió nada', () => {
    expect(composeNotices(defaultForm(1), withBeat(142, minor))).toEqual([]);
    expect(composeNotices(defaultForm(1), blank(150, minor))).toEqual([]);
    expect(composeNotices(defaultForm(1), blank())).toEqual([]);
  });

  it('un tempo raro para el género se respeta y se ofrece el del género', () => {
    const form = defaultForm(1);
    const song = blank(100);
    expect(composeNotices(form, song).map((n) => n.text)).toEqual(['Trap suele ir de 130 a 160 BPM y el tema va a 100: el beat saldrá a 100.']);
    const changed = choose(form, song, /^Usar 142$/);
    expect(composed(changed.form, song).bpm).toBe(142);
    // Elegido el otro, el aviso cuenta lo que cambia y deja volver.
    const back = choose(changed.form, song, /^Dejarlo en 100$/);
    expect(composed(back.form, song).bpm).toBe(100);
  });

  it('el tempo del beat anterior lo cambia otro género, y se puede conservar', () => {
    const form: ComposerForm = { ...defaultForm(1), genre: 'reggaeton' };
    const song = { ...withBeat(142, minor), composedTempo: 142 };
    expect(composeNotices(form, song)[0]!.text).toBe('Componer cambia el tempo del tema, de 142 a unos 96 BPM: Reggaetón va de 90 a 102.');
    expect(composed(form, song).bpm).toBeUndefined();
    expect(composed(choose(form, song, /^Dejarlo en 142$/).form, song).bpm).toBe(142);
  });

  it('otra tónica que la puesta a mano: se usa la del tema o se cambia el tema, y deja de avisar', () => {
    const song = blank(140, { ...minor, root: 5 });
    const form: ComposerForm = { ...defaultForm(1), keyRoot: 11 };
    expect(composeNotices(form, song).map((n) => n.text)).toEqual(['El beat va en Si y el tema en Fa menor natural.']);

    const usar = choose(form, song, /^Usar Fa/);
    expect(composed(usar.form, usar.song)).toMatchObject({ keyRoot: 5, scale: 'Menor natural' });
    expect(composeNotices(usar.form, usar.song)).toEqual([]);

    const cambiar = choose(form, song, /^Cambiar el tema$/);
    expect(cambiar.song.key).toEqual({ root: 11, scale: 'Menor natural', source: 'manual' });
    expect(composed(cambiar.form, cambiar.song)).toMatchObject({ keyRoot: 11, scale: 'Menor natural' });
    expect(composeNotices(cambiar.form, cambiar.song)).toEqual([]);
  });

  it('la misma tónica con otra escala también se dice', () => {
    const form: ComposerForm = { ...defaultForm(1), scale: 'Dórico' };
    expect(composeNotices(form, blank(140, minor))[0]!.text).toBe('El beat va en Do dórico y el tema en Do menor natural.');
  });

  it('una tonalidad deducida la cambia el beat, y se avisa', () => {
    const form: ComposerForm = { ...defaultForm(1), keyRoot: 2 };
    const [notice] = composeNotices(form, withBeat(142, { ...minor, source: 'audio' }));
    expect(notice!.text).toBe('Componer cambia la tonalidad del tema de Do menor natural a Re.');
    expect(notice!.choices.map((c) => c.label)).toEqual(['Dejar Do menor natural']);
  });

  it('tema empezado y sin tonalidad: la fija el compositor', () => {
    expect(composeNotices(defaultForm(1), withBeat(142))[0]!.text).toMatch(/no tiene tonalidad/);
  });

  it('un tempo al que no sabe componer no se ofrece conservarlo', () => {
    const [notice] = composeNotices(defaultForm(1), blank(300));
    expect(notice!.choices).toEqual([]);
    expect(composeBeat(composed(defaultForm(1), blank(300))).bpm).toBeLessThan(160);
  });

  it('con una referencia el tempo es el suyo; la tonalidad a mano sigue mandando', () => {
    const form: ComposerForm = { ...defaultForm(1), keyRoot: 11 };
    expect(composeNotices(form, blank(100, minor), true).map((n) => n.text)).toEqual(['El beat va en Si y el tema en Do menor natural.']);
  });
});

describe('las partes que un género no trae, dichas antes de componer (V24-09)', () => {
  afterEach(() => setLocale('es'));
  const form = (over: Partial<ComposerForm>): ComposerForm => ({ ...defaultForm(1), ...over });

  it('el trap no escribe percusión con ninguna semilla: no se pide y no se manda a probar otra', () => {
    const trap = form({ genre: 'trap' });
    expect(formParts(trap)).toEqual({
      roles: ['kick', 'snare', 'hats', 'bass', 'chords', 'melody'],
      never: ['perc', 'fx'],
      note: 'El trap melódico de Orbit todavía no escribe percusión ni FX en un tema completo.',
    });
    for (let seed = 1; seed <= 20; seed++) {
      const opts = toComposeOptions({ ...trap, seed }, []);
      expect(missingPartsNote(opts.roles!, composeBeat(opts).parts.map((p) => p.role))).toBeNull();
    }
    // En un bucle sí lleva el golpe del 1.
    expect(formParts({ ...trap, shape: 'loop' }).note).toBe('El trap melódico de Orbit todavía no escribe percusión.');
  });

  it('lo que un género no lleva por estilo se ve apagado y no se explica', () => {
    expect(formParts(form({ genre: 'trap', variant: 'crudo' })).never).toEqual(['perc', 'chords', 'melody']);
    expect(formParts(form({ genre: 'trap', variant: 'crudo' })).note).toBe('El trap sin melodía de Orbit todavía no escribe percusión.');
    expect(formParts(form({ genre: 'boombap' })).never).toEqual(['perc', 'fx']);
    expect(formParts(form({ genre: 'boombap' })).note).toBe('El boom bap de Orbit todavía no escribe percusión.');
    expect(formParts(form({ genre: 'techno' }))).toEqual({ roles: [...COMPOSER_ROLES], never: [], note: null });
  });

  it('en inglés, las partes y el estilo también', () => {
    setLocale('en');
    expect(formParts(form({ genre: 'boombap' })).note).toBe('Orbit’s boom bap doesn’t write percussion yet.');
    expect(missingPartsNote(['kick', 'perc'], ['kick'])).toBe('Percussion didn’t come out with this seed: try another one.');
  });

  it('solo se manda a probar otra semilla cuando otra la trae', () => {
    const opts = toComposeOptions(form({ genre: 'reggaeton', shape: 'loop', loopBars: 4 }), []);
    const notes = Array.from({ length: 40 }, (_, seed) =>
      missingPartsNote(opts.roles!, composeBeat({ ...opts, seed }).parts.map((p) => p.role)));
    expect(new Set(notes)).toEqual(new Set([null, 'Percusión no salió con esta semilla: prueba otra.']));
  });

  it('marcar y quitar no olvida lo que se eligió para otro género', () => {
    const noKick = toggledRoles(form({ genre: 'trap' }), 'kick');
    expect(noKick).toEqual(COMPOSER_ROLES.filter((r) => r !== 'kick'));
    expect(formParts(form({ genre: 'techno', roles: noKick })).roles).toContain('perc');
    // La última que queda no se puede quitar, y si lo marcado no sale, sale lo del género.
    const onlyPerc = form({ genre: 'reggaeton', roles: ['perc'] });
    expect(toggledRoles(onlyPerc, 'perc')).toEqual(['perc']);
    expect(formParts({ ...onlyPerc, genre: 'trap' }).roles).toHaveLength(6);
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
    const placed = placePlan(store.project, plan, 'new-arrangement', true, newArrangementName(store.project, 'Trap'), true, false);
    expect(placed.arrangement?.name).toMatch(/Trap/);
    store.dispatch({ type: 'batch', commands: placed.commands }, { label: 'Componer' });
    const active = store.project.activeArrangementId;
    expect(active).toBe(placed.arrangement!.id);
    expect(store.project.meta.genre).toBe('trap');
    const tracks = Object.values(store.project.playlistTracks).filter((t) => t.arrangementId === active);
    expect(tracks.length).toBeGreaterThan(0);
    expect(placed.applied.startBar).toBe(0);
    store.undo();
    expect(store.project.activeArrangementId).toBe(before);
    expect(store.project.meta.genre).toBeUndefined();
    expect(store.project.arrangements[placed.arrangement!.id]).toBeUndefined();
  });

  it('con el proyecto vacío no se crea arreglo aunque se pida', () => {
    const store = new ProjectStore();
    const plan = composeBeat({ genre: 'trap', seed: 2, shape: 'loop', loopBars: 4 });
    expect(placePlan(store.project, plan, 'new-arrangement', false, 'x', true, false).arrangement).toBeNull();
  });

  it('lo que cambió del proyecto se dice en la línea de estado', () => {
    expect(projectChanges({ tempo: 142, key: undefined }, { tempo: 141, key: undefined })[0]).toMatch(/142 → 141/);
    const changes = projectChanges({ tempo: 142, key: undefined }, { tempo: 142, key: { root: 2, scale: 'Menor natural', source: 'composer' } });
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatch(/compositor|composer/);
    expect(projectChanges({ tempo: 142, key: minor }, { tempo: 142, key: minor })).toEqual([]);
    // Compuesto a sabiendas en otra tonalidad: el tema se queda en la suya y se dice.
    const song = { tempo: 142, key: minor };
    expect(projectChanges(song, song, { keyRoot: 0, scaleName: 'Menor natural' })).toEqual([]);
    expect(projectChanges(song, song, { keyRoot: 11, scaleName: 'Frigio' })).toEqual(['El beat va en Si frigio y el tema sigue en Do menor natural.']);
  });
});

describe('panel (código fuente real)', () => {
  it('«Componer» vive en un pie fijo, fuera de lo que se desplaza (C-02)', () => {
    const src = readSource('composer/ComposerPanel.tsx');
    // Los dos acabados llevan los botones en el pie de `Form`, que va fuera del cuerpo.
    const actions = src.slice(src.indexOf('const actions = ('), src.indexOf('const said = ('));
    expect(actions).toContain("tr('Componer', 'Compose')");
    expect(src).toContain('end={actions}');
    const footer = src.slice(src.indexOf('<footer className="cmp-footer">'), src.indexOf('</footer>'));
    expect(footer).toContain('{actions}');
    const css = readSource('composer/composer.css');
    expect(css).toMatch(/\.cmp-scroll \{[^}]*overflow: auto/);
    expect(css).toMatch(/\.cmp-footer \{[^}]*flex: none/);
    expect(css).toMatch(/\.composer-panel \{[^}]*overflow: hidden/);
  });

  it('el panel pasa el proyecto al formulario y la elección de dónde al componer', () => {
    const src = readSource('composer/ComposerPanel.tsx');
    expect(src).toContain('toComposeOptions({ ...form, seed }, profiles, reference, ctx)');
    expect(src).toContain('composeIntoProject(optionsFor(form.seed), form.placement)');
  });
});
