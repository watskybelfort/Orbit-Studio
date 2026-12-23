import { describe, expect, it } from 'vitest';
import {
  ProjectStore,
  chop,
  commandProblem,
  createChannel,
  createEmptyProject,
  decodeMidi,
  encodeMidi,
  nextRepeatHits,
  noteEditCommands,
  parseProject,
  repeatCommands,
  repeatHits,
  repeatOf,
  serializeProject,
  withRepeat,
  type Command,
  type Note,
} from '../src/index';

const note = (id: string, start: number, duration: number, extra: Partial<Note> = {}): Note => ({
  id, start, duration, key: 42, velocity: 0.8, pan: 0, slide: false, ...extra,
});
const starts = (notes: readonly Note[]) => notes.map((n) => Number(n.start.toFixed(4)));

function song(notes: Note[]) {
  const project = createEmptyProject();
  const store = new ProjectStore(project);
  const channel = createChannel('drums', 0);
  const patternId = project.patternOrder[0]!;
  store.dispatch({ type: 'addChannel', channel });
  store.dispatch({ type: 'addNotes', patternId, channelId: channel.id, notes });
  return { store, patternId, channelId: channel.id, list: () => store.project.patterns[patternId]!.notes[channel.id]! };
}

describe('los golpes de un redoble', () => {
  it('se reparten iguales en lo que dura la nota: el tresillo de semicorchea son tres en dos pasos', () => {
    const hits = repeatHits(note('a', 1, 0.5, { repeat: { hits: 3 } }), []);
    expect(starts(hits)).toEqual([1, 1.1667, 1.3333]);
    expect(hits.every((h) => Math.abs(h.duration - 0.5 / 3) < 1e-9 && h.repeat === undefined && h.velocity === 0.8)).toBe(true);
  });

  it('la fuerza acaba o empieza en la de la nota, y el tono llega justo al final', () => {
    const up = repeatHits(note('a', 0, 1, { repeat: { hits: 5, ramp: 1, pitch: 12 } }), []);
    expect(up.map((h) => h.key)).toEqual([42, 45, 48, 51, 54]);
    expect(up[0]!.velocity).toBe(0.05);
    expect(up[4]!.velocity).toBe(0.8);
    const down = repeatHits(note('a', 0, 1, { repeat: { hits: 3, ramp: -0.5 } }), []);
    expect(down.map((h) => Number(h.velocity.toFixed(3)))).toEqual([0.8, 0.6, 0.4]);
    // Un golpe mudo sigue mudo.
    expect(repeatHits(note('a', 0, 1, { velocity: 0, repeat: { hits: 3, ramp: 1 } }), []).every((h) => h.velocity === 0)).toBe(true);
  });

  it('se cortan donde empieza el siguiente golpe de la misma tecla, contando el swing', () => {
    const a = note('a', 0, 0.5, { repeat: { hits: 4 } });
    expect(starts(repeatHits(a, [a, note('b', 0.25, 0.25)]))).toEqual([0, 0.125]);
    expect(starts(repeatHits(a, [a, note('b', 0.25, 0.25, { key: 43 })]))).toHaveLength(4);
    expect(starts(repeatHits(a, [a, note('b', 0.25, 0.25)], (n) => (n.id === 'b' ? 0.06 : 0)))).toEqual([0, 0.125, 0.25]);
  });

  it('un slide no redobla, y un dato roto no rompe nada', () => {
    expect(repeatOf(note('a', 0, 1, { slide: true, repeat: { hits: 4 } }))).toBeNull();
    expect(repeatOf(note('a', 0, 1, { repeat: { hits: Number.NaN } }))).toBeNull();
    expect(repeatOf(note('a', 0, 1, { repeat: { hits: 1e9, ramp: Number.NaN, pitch: 999 } }))).toEqual({ hits: 32, ramp: 0, pitch: 24 });
  });

  it('la rueda recorre 1, 2, 3, 4, 6 y 8 y se para en los topes', () => {
    expect([1, 2, 3, 4, 6, 8].map((n) => nextRepeatHits(n, 1))).toEqual([2, 3, 4, 6, 8, 8]);
    expect([1, 2, 3, 4, 6, 8].map((n) => nextRepeatHits(n, -1))).toEqual([1, 1, 2, 3, 4, 6]);
    expect(nextRepeatHits(5, -1)).toBe(4);
  });
});

describe('cambiar un redoble', () => {
  it('una ráfaga es un solo deshacer y ninguna nota cambia de sitio en la lista', () => {
    const { store, patternId, channelId, list } = song([note('a', 0, 0.25), note('b', 0, 0.25, { key: 36 }), note('c', 1, 0.25)]);
    const before = structuredClone(list());
    for (const hits of [2, 3, 4]) {
      const commands = repeatCommands(patternId, channelId, list(), new Set(['a', 'c']), (n) => withRepeat(n, { hits }));
      store.dispatch({ type: 'batch', label: 'r', commands }, { mergeKey: 'roll' });
    }
    expect(list().map((n) => [n.id, n.repeat?.hits])).toEqual([['a', 4], ['b', undefined], ['c', 4]]);
    store.undo();
    expect(list()).toEqual(before);
    store.redo();
    expect(list().map((n) => n.repeat?.hits)).toEqual([4, undefined, 4]);
  });

  it('volver a un golpe deja la nota como si nunca lo hubiera tenido', () => {
    expect(withRepeat(note('a', 0, 0.5, { repeat: { hits: 3, ramp: 1 } }), { hits: 1, duration: 0.25 })).toEqual(note('a', 0, 0.25));
  });

  it('nunca viaja en un parche: una sala con la v3.24 rechazaría el lote', () => {
    const rolled = note('a', 0, 1, { repeat: { hits: 4 } });
    expect(noteEditCommands('p', 'c', [rolled], [note('a', 0, 1)]).map((c) => c.type)).toEqual(['removeNotes', 'addNotes']);
    // Trocear lo cambia por trozos.
    expect(chop([rolled], { grid: 0.5 }).every((n) => n.repeat === undefined)).toBe(true);
    const patch = { type: 'patchNotes', patternId: 'p', channelId: 'c', patches: [{ id: 'a', repeat: { hits: 2 } }] } as Command;
    expect(commandProblem(patch)).not.toBeNull();
  });
});

describe('un redoble fuera de la app', () => {
  it('el .orbit lo conserva', () => {
    const { store, patternId, channelId } = song([note('a', 0, 0.5, { repeat: { hits: 3, ramp: 0.5, pitch: -7 } })]);
    const back = parseProject(serializeProject(store.project));
    expect(back.patterns[patternId]!.notes[channelId]![0]!.repeat).toEqual({ hits: 3, ramp: 0.5, pitch: -7 });
  });

  it('el .mid sale igual que con los golpes escritos a mano', () => {
    const roll = song([note('a', 0, 0.5, { repeat: { hits: 3, ramp: 1, pitch: 4 } }), note('b', 1, 0.25)]);
    const byHand = song([...repeatHits(roll.list()[0]!, roll.list()).map((n, i) => ({ ...n, id: `h${i}` })), note('b', 1, 0.25)]);
    const midi = (s: typeof roll) => encodeMidi(s.store.project, { mode: 'pattern', patternId: s.patternId });
    const tones = (s: typeof roll) => decodeMidi(midi(s)).tracks.flatMap((t) => t.notes).map(({ start, key, velocity }) => [start, key, velocity]);
    expect(tones(roll)).toHaveLength(4);
    expect(tones(roll)).toEqual(tones(byHand));
  });
});
