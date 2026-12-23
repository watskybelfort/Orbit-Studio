/** Mover un efecto (PLG-18): en su cadena o a otra, y siempre el MISMO efecto. */
import { describe, expect, it } from 'vitest';
import {
  applyCommand, commandProblem, createChannel, createEmptyProject, defaultEffectParams, ProjectStore, serializeProject,
  type ChainRef, type Command, type EffectSlot, type Project,
} from '../src';

const slot = (id: string): EffectSlot => ({ id, kind: 'delay', enabled: true, mix: 1, params: defaultEffectParams('delay') });

const INSERT: ChainRef = { chain: 'insert', trackIndex: 1 };
const OTHER: ChainRef = { chain: 'insert', trackIndex: 2 };
const INPUT: ChainRef = { chain: 'input', trackIndex: 1 };
const CHANNEL: ChainRef = { chain: 'channel', channelId: 'voz' };
const SIZE = { insert: 10, input: 4, channel: 4 };

const chain = (p: Project, at: ChainRef): (EffectSlot | null)[] | undefined =>
  at.chain === 'channel' ? p.channels[at.channelId]!.fx : p.mixer[at.trackIndex]![at.chain === 'insert' ? 'slots' : 'inputSlots'];
const ids = (p: Project, at: ChainRef) => (chain(p, at) ?? []).map((s) => s?.id ?? null);

/** Un proyecto con `at` llena según `names` ('' = hueco), y la pista 2 y el canal sin efectos. */
function project(at: ChainRef, names: readonly string[]): Project {
  const p = createEmptyProject('Tema');
  p.channels['voz'] = { ...createChannel('synth', 0), id: 'voz' };
  p.channelOrder.push('voz');
  fill(p, at, names);
  return p;
}
function fill(p: Project, at: ChainRef, names: readonly string[]): void {
  const slots = Array.from({ length: SIZE[at.chain] }, (_, i) => (names[i] ? slot(names[i]!) : null));
  if (at.chain === 'channel') p.channels[at.channelId]!.fx = slots;
  else if (at.chain === 'insert') p.mixer[at.trackIndex]!.slots = slots;
  else p.mixer[at.trackIndex]!.inputSlots = slots;
}
const move = (at: ChainRef, from: number, to: number, slotId: string, into?: ChainRef): Command =>
  ({ type: 'moveEffect', at, from, to, slotId, ...(into ? { into } : null) });

describe('en su cadena', () => {
  it('los de en medio se corren uno, y los demás no se mueven', () => {
    const p = project(INSERT, ['a', 'b', '', 'c', 'd']);
    applyCommand(p, move(INSERT, 0, 3, 'a'));
    expect(ids(p, INSERT)).toEqual(['b', null, 'c', 'a', 'd', null, null, null, null, null]);
    applyCommand(p, move(INSERT, 4, 1, 'd'));
    expect(ids(p, INSERT)).toEqual(['b', 'd', null, 'c', 'a', null, null, null, null, null]);
  });

  it.each([INSERT, INPUT, CHANNEL])('de cualquier hueco a cualquier otro, y deshacerlo deja el proyecto idéntico ($chain)', (at) => {
    const names = ['a', '', 'b', 'c'];
    for (let from = 0; from < SIZE[at.chain]; from++) {
      if (!names[from]) continue;
      for (let to = 0; to < SIZE[at.chain]; to++) {
        const p = project(at, names);
        const before = serializeProject(p);
        const inverse = applyCommand(p, move(at, from, to, names[from]!));
        expect(ids(p, at)[to]).toBe(names[from]);
        // Los demás siguen en su orden.
        expect(ids(p, at).filter((id) => id !== null && id !== names[from])).toEqual(names.filter((n) => n && n !== names[from]));
        applyCommand(p, inverse);
        expect(serializeProject(p)).toBe(before);
      }
    }
  });
});

describe('a otra cadena', () => {
  const PLACES = { INSERT, OTHER, INPUT, CHANNEL };
  const pairs = Object.entries(PLACES).flatMap(([a, at]) => Object.entries(PLACES).filter(([b]) => b !== a).map(([b, into]) => [a, b, at, into] as const));

  it.each(pairs)('de %s a %s, y deshacerlo deja el proyecto idéntico', (_a, _b, at, into) => {
    const p = project(at, ['a', 'b']);
    const before = serializeProject(p);
    const inverse = applyCommand(p, move(at, 0, 2, 'a', into));
    expect(ids(p, at).slice(0, 3)).toEqual([null, 'b', null]);
    expect(ids(p, into).slice(0, 3)).toEqual([null, null, 'a']);
    const after = serializeProject(p);
    const redo = applyCommand(p, inverse);
    expect(serializeProject(p)).toBe(before);
    applyCommand(p, redo);
    expect(serializeProject(p)).toBe(after);
  });

  it('si el hueco está ocupado va al primero libre, sin pisar a nadie; y si no cabe, no se mueve', () => {
    const p = project(INSERT, ['a']);
    fill(p, INPUT, ['x', '', 'y', '']);
    applyCommand(p, move(INSERT, 0, 0, 'a', INPUT));
    expect(ids(p, INPUT)).toEqual(['x', 'a', 'y', null]);
    fill(p, INSERT, ['b']);
    fill(p, INPUT, ['x', 'a', 'y', 'z']);
    const before = serializeProject(p);
    const inverse = applyCommand(p, move(INSERT, 0, 0, 'b', INPUT));
    applyCommand(p, inverse);
    expect(serializeProject(p)).toBe(before);
  });
});

describe('con otra persona en medio', () => {
  const other = { origin: 'remote:otro' };
  const time = (p: Project, at: ChainRef, id: string) => chain(p, at)!.find((s) => s?.id === id)?.params['time'];

  it('sale de donde esté; y si lo quitaron, no hace nada', () => {
    const p = project(INSERT, ['a', 'b', 'c']);
    applyCommand(p, move(INSERT, 0, 2, 'a'));
    applyCommand(p, move(INSERT, 0, 1, 'a'));
    expect(ids(p, INSERT).slice(0, 3)).toEqual(['b', 'a', 'c']);
    applyCommand(p, { type: 'setEffect', trackIndex: 1, slotIndex: 1, slotId: 'a', slot: null });
    const before = serializeProject(p);
    for (const cmd of [move(INSERT, 1, 0, 'a'), move(INSERT, 2, 0, 'a', OTHER)]) {
      applyCommand(p, applyCommand(p, cmd));
      expect(serializeProject(p)).toBe(before);
    }
  });

  it('deshacer un movimiento conserva lo que el otro le giró después', () => {
    for (const into of [undefined, OTHER, CHANNEL]) {
      const store = new ProjectStore(project(INSERT, ['a', 'b']));
      store.dispatch(move(INSERT, 0, 1, 'a', into));
      const at = into ?? INSERT;
      const turn = at.chain === 'channel'
        ? { type: 'setChannelEffectParam', channelId: 'voz', slotIndex: 1, slotId: 'a', key: 'time', value: 2 } as const
        : { type: 'setEffectParam', trackIndex: (at as { trackIndex: number }).trackIndex, slotIndex: 1, slotId: 'a', key: 'time', value: 2 } as const;
      store.dispatch(turn, other);
      expect(store.undo()).toBe(true);
      expect(ids(store.project, INSERT).slice(0, 2)).toEqual(['a', 'b']);
      expect(time(store.project, INSERT, 'a')).toBe(2);
    }
  });

  it('un efecto está en un solo sitio: recuperar el que otro se llevó a otra pista no crea dos', () => {
    const quit: Command = { type: 'setEffect', trackIndex: 1, slotIndex: 0, slot: null };
    const swap: Command = { type: 'setEffect', trackIndex: 1, slotIndex: 0, slot: slot('nuevo') };
    for (const [mine, left] of [[quit, [null, 'b']], [swap, [null, 'b']]] as const) {
      const store = new ProjectStore(project(INSERT, ['a', 'b']));
      store.dispatch({ type: 'setTempo', tempo: 91 });
      store.dispatch(mine);
      // En el orden de la sala, el otro se lo había llevado antes.
      store.dispatch({ type: 'setEffect', trackIndex: 2, slotIndex: 0, slotId: null, slot: slot('a') }, other);
      expect(store.undo()).toBe(true);
      expect(ids(store.project, INSERT).slice(0, 2)).toEqual(left);
      expect(ids(store.project, OTHER)[0]).toBe('a');
      // Quitarlo ya no tenía nada que devolver: Ctrl+Z pasó a lo anterior.
      if (mine === quit) expect(store.project.tempo).toBe(140);
    }
  });

  it('si el otro lo quitó, Deshacer pasa a lo anterior', () => {
    const store = new ProjectStore(project(INSERT, ['a', 'b']));
    store.dispatch({ type: 'setTempo', tempo: 91 });
    store.dispatch(move(INSERT, 0, 1, 'a'));
    store.dispatch({ type: 'setEffect', trackIndex: 1, slotIndex: 1, slotId: 'a', slot: null }, other);
    expect(store.undo()).toBe(true);
    expect(store.project.tempo).toBe(140);
  });
});

describe('lo que apunta al efecto', () => {
  const curve = { kind: 'effect', trackIndex: 1, slotIndex: 0, param: 'time' } as const;
  function withCurve(): ProjectStore {
    const p = project(INSERT, ['a', 'b']);
    const playlistTrackId = Object.keys(p.playlistTracks)[0]!;
    p.clips['curva'] = { id: 'curva', kind: 'automation', playlistTrackId, start: 0, length: 4, muted: false, target: curve, points: [{ time: 0, value: 0.5, tension: 0 }] } as never;
    p.lfos['lfo'] = { id: 'lfo', target: curve, shape: 'sine', rateBeats: 4, amount: 0.5, phase: 0, enabled: true };
    return new ProjectStore(p);
  }

  it('lo sigue a donde vaya, y vuelve con él al deshacer', () => {
    for (const [into, expected] of [
      [undefined, { kind: 'effect', trackIndex: 1, slotIndex: 1, slotId: 'a' }],
      [OTHER, { kind: 'effect', trackIndex: 2, slotIndex: 1, slotId: 'a' }],
      [CHANNEL, { kind: 'channelFx', channelId: 'voz', slotIndex: 1, slotId: 'a' }],
    ] as const) {
      const store = withCurve();
      const before = serializeProject(store.project);
      store.dispatch(move(INSERT, 0, 1, 'a', into));
      expect(store.project.clips['curva']!.target).toMatchObject(expected);
      expect(store.project.lfos['lfo']!.target).toMatchObject(expected);
      store.undo();
      expect(serializeProject(store.project)).toBe(before);
    }
  });
});

it('la sala solo admite cadenas que existen', () => {
  expect(commandProblem(move(INSERT, 0, 1, 'a', CHANNEL))).toBeNull();
  const wrong = [
    { ...move(INSERT, 0, 1, 'a'), at: { chain: 'bus', trackIndex: 1 } },
    { ...move(INSERT, 0, 1, 'a'), at: { chain: 'insert', channelId: 'voz' } },
    { ...move(INSERT, 0, 1, 'a'), at: { chain: 'insert', trackIndex: 1, channelId: 'voz' } },
    { ...move(INSERT, 0, 1, 'a'), into: { chain: 'channel', trackIndex: 1 } },
    { ...move(INSERT, 0, 1, 'a'), at: undefined },
    { ...move(INSERT, 0, 1, 'a'), slotId: undefined },
  ];
  for (const cmd of wrong) expect(commandProblem(cmd)).not.toBeNull();
  const p = project(INSERT, ['a']);
  expect(() => applyCommand(p, move(INSERT, 0, 10, 'a'))).toThrow('fuera de rango');
  expect(() => applyCommand(p, move(INSERT, 0, 0, 'a', { chain: 'channel', channelId: 'nadie' }))).toThrow('No existe');
  expect(() => applyCommand(p, move(INSERT, 0, 0, 'a', { chain: 'channel', channelId: '__proto__' }))).toThrow();
  expect(ids(p, INSERT)[0]).toBe('a');
});
