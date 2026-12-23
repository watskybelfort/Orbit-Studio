/**
 * Dos personas en las mismas cadenas de efectos: uno mueve, quita o pone mientras
 * el otro gira una perilla. Nadie pierde un efecto, nadie pierde su Deshacer, y
 * las dos copias acaban iguales.
 *
 * La pista 2 empieza con [delay `fx`, EQ `eq`]; la entrada de la 3, con `voz`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serializeProject, type ChainRef, type Command, type Project } from '@orbit/core';
import { checkRole, touchesMaster } from '../src/roles';
import { efecto, room } from './room';

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] }));
afterEach(() => vi.useRealTimers());

const TRACK: ChainRef = { chain: 'insert', trackIndex: 2 };
const OTHER: ChainRef = { chain: 'insert', trackIndex: 5 };
const INPUT: ChainRef = { chain: 'input', trackIndex: 3 };
const CHANNEL: ChainRef = { chain: 'channel', channelId: 'c1' };

const slots = (p: Project, at: ChainRef) =>
  (at.chain === 'channel' ? p.channels[at.channelId]?.fx : p.mixer[at.trackIndex]![at.chain === 'insert' ? 'slots' : 'inputSlots']) ?? [];
const ids = (p: Project, at: ChainRef = TRACK) => slots(p, at).map((s) => s?.id ?? null);
const gain = (p: Project, at: ChainRef = TRACK) => slots(p, at).find((s) => s?.id === 'eq')?.params['midGain'];

const turn = (slotIndex: number, value: number): Command => ({ type: 'setEffectParam', trackIndex: 2, slotIndex, key: 'midGain', value });
const put = (slotIndex: number, id: string | null, trackIndex = 2): Command =>
  ({ type: 'setEffect', trackIndex, slotIndex, slot: id === null ? null : efecto(id, 'delay') });
const move = (from: number, to: number, slotId: string, at = TRACK, into?: ChainRef): Command =>
  ({ type: 'moveEffect', at, from, to, slotId, ...(into ? { into } : null) });

// Quién queda delante en el log lo decide el número de cliente: se prueban los dos.
describe.each([[1, 2], [2, 1]] as const)('a la vez (%i/%i)', (ca, cb) => {
  it('uno mueve el EQ y el otro le gira una perilla: el giro le llega, y cada uno deshace lo suyo', () => {
    const r = room(ca, cb);
    r.a.store.dispatch(move(1, 0, 'eq'));
    r.b.store.dispatch(turn(1, 7));
    r.settle();
    r.equal();
    expect([ids(r.a.store.project).slice(0, 2), gain(r.a.store.project)]).toEqual([['eq', 'fx'], 7]);
    expect([r.a.replaced, r.b.replaced]).toEqual([0, 0]);
    expect(r.a.store.undo()).toBe(true);
    expect(r.b.store.undo()).toBe(true);
    r.settle();
    r.equal();
    expect([ids(r.a.store.project).slice(0, 2), gain(r.a.store.project)]).toEqual([['fx', 'eq'], 0]);
    expect([r.a.replaced, r.b.replaced]).toEqual([0, 0]);
  });

  it('uno quita el EQ mientras el otro lo gira: se queda quitado y se puede recuperar', () => {
    const r = room(ca, cb);
    r.b.store.dispatch({ type: 'setTempo', tempo: 91 });
    r.settle();
    r.a.store.dispatch(put(1, null));
    for (let i = 1; i <= 6; i++) r.b.store.dispatch(turn(1, i), { mergeKey: 'eq' });
    r.settle();
    r.equal();
    expect(ids(r.a.store.project).slice(0, 2)).toEqual(['fx', null]);
    expect([r.a.replaced, r.b.replaced]).toEqual([0, 0]);
    // A lo recupera; y Ctrl+Z de B no toca a nadie: pasa a lo suyo anterior.
    expect(r.b.store.undo()).toBe(true);
    expect(r.a.store.undo()).toBe(true);
    r.settle();
    r.equal();
    expect(ids(r.a.store.project).slice(0, 2)).toEqual(['fx', 'eq']);
    expect(r.a.store.project.tempo).toBe(140);
  });

  it('uno se lo lleva a otra pista mientras el otro lo gira: el giro viaja con él', () => {
    for (const into of [OTHER, CHANNEL]) {
      const r = room(ca, cb);
      r.b.store.dispatch(turn(1, 7));
      r.a.store.dispatch(move(1, 0, 'eq', TRACK, into));
      r.settle();
      r.equal();
      expect(ids(r.a.store.project).slice(0, 2)).toEqual(['fx', null]);
      expect(ids(r.a.store.project, into)[0]).toBe('eq');
      // Quien va primero en el log es quien manda: si el giro llega cuando ya no está, se pierde, y en los dos igual.
      expect(gain(r.a.store.project, into)).toBe(cb < ca ? 7 : 0);
    }
  });

  it('uno se lo lleva y lo trae de vuelta mientras el otro lo gira: el giro le llega', () => {
    const r = room(ca, cb);
    r.a.store.dispatch(move(1, 0, 'eq', TRACK, OTHER));
    r.a.store.dispatch(move(0, 1, 'eq', OTHER, TRACK));
    r.b.store.dispatch(turn(1, 7));
    r.settle();
    r.equal();
    expect([ids(r.a.store.project).slice(0, 2), gain(r.a.store.project)]).toEqual([['fx', 'eq'], 7]);
  });

  it('los dos recuperan el que se quitó y uno lo gira: hay uno solo, y con el giro', () => {
    const r = room(ca, cb);
    r.a.store.dispatch(put(1, null));
    r.settle();
    r.a.store.dispatch(put(1, 'eq'));
    r.b.store.dispatch(put(1, 'eq'));
    r.b.store.dispatch(turn(1, 7));
    r.settle();
    r.equal();
    expect([ids(r.a.store.project).filter(Boolean), gain(r.a.store.project)]).toEqual([['fx', 'eq'], 7]);
  });

  it('los dos mueven, o ponen un efecto en el mismo hueco: están todos y ninguno dos veces', () => {
    const r = room(ca, cb);
    r.a.store.dispatch(move(0, 1, 'fx'));
    r.b.store.dispatch(move(1, 0, 'eq'));
    r.a.store.dispatch(put(2, 'de-a'));
    r.b.store.dispatch(put(2, 'de-b'));
    r.settle();
    r.equal();
    expect(ids(r.a.store.project).filter(Boolean).sort()).toEqual(['de-a', 'de-b', 'eq', 'fx']);
  });

  it('uno lo quita y el otro lo mueve: gana quitarlo', () => {
    for (const into of [undefined, OTHER]) {
      const r = room(ca, cb);
      r.a.store.dispatch(put(1, null));
      r.b.store.dispatch(move(1, 0, 'eq', TRACK, into));
      r.settle();
      r.equal();
      const left = [...ids(r.a.store.project), ...ids(r.a.store.project, OTHER)].filter(Boolean);
      // A otra pista, si el que lo mueve va primero, ya no estaba donde el otro lo quitó.
      expect(left).toEqual(into && cb < ca ? ['fx', 'eq'] : ['fx']);
    }
  });

  it('poner, quitar o mover en una pista no le cuesta el Deshacer a quien trabaja en otra', () => {
    const r = room(ca, cb);
    const edits = [put(0, 'x', 5), put(1, 'y', 5), move(0, 1, 'x', OTHER), put(0, null, 5), move(1, 0, 'x', OTHER, TRACK)];
    for (const [i, edit] of edits.entries()) {
      r.a.store.dispatch(edit);
      r.b.store.dispatch({ type: 'patchMixerTrack', trackIndex: 6, patch: { pan: (i + 1) / 10 } });
      r.b.store.dispatch({ type: 'setInputEffectParam', trackIndex: 3, slotIndex: 0, key: 'speed', value: i + 1 });
    }
    r.settle();
    r.equal();
    expect([r.a.replaced, r.b.replaced]).toEqual([0, 0]);
    let steps = 0;
    while (r.b.store.undo()) steps++;
    expect(steps).toBe(edits.length * 2);
    r.settle();
    r.equal();
  });
});

it('mil órdenes al azar en las mismas cadenas: las dos copias acaban iguales y ningún efecto sale dos veces', () => {
  let seed = 11;
  const rnd = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % n; };
  const chains = [TRACK, OTHER, INPUT, CHANNEL];
  const size = { insert: 5, input: 4, channel: 4 };
  for (let round = 0; round < 12; round++) {
    const r = room(1 + (round % 2), 2 - (round % 2));
    for (let i = 0; i < 90; i++) {
      const who = rnd(2) === 0 ? r.a : r.b;
      const at = chains[rnd(4)]!;
      const list = slots(who.store.project, at);
      const full = list.flatMap((s, n) => (s ? [n] : []));
      const slotIndex = full.length > 0 ? full[rnd(full.length)]! : 0;
      const slot = list[slotIndex];
      const owner = at.chain === 'channel' ? { channelId: at.channelId } : { trackIndex: at.trackIndex };
      const family = { insert: 'Effect', input: 'InputEffect', channel: 'ChannelEffect' }[at.chain];
      const into = chains[rnd(4)]!;
      const cmds = [
        { type: `set${family}`, ...owner, slotIndex: rnd(size[at.chain]), slot: efecto(`n${round}-${i}`, 'delay') },
        ...(slot
          ? [
              { type: `set${family}`, ...owner, slotIndex, slot: null },
              ...[1, 2, 3].map(() => ({ type: `set${family}Param`, ...owner, slotIndex, key: Object.keys(slot.params)[rnd(3)]!, value: rnd(100) / 100 })),
              { type: `patch${family}`, ...owner, slotIndex, patch: { mix: rnd(100) / 100 } },
              { type: 'moveEffect', at, from: slotIndex, to: rnd(size[at.chain]), slotId: slot.id },
              { type: 'moveEffect', at, from: slotIndex, to: rnd(size[into.chain]), slotId: slot.id, into },
            ]
          : []),
        { type: 'patchLfo', lfoId: 'lfo', patch: { target: { kind: 'effect', trackIndex: 2, slotIndex: rnd(3), param: 'time' } } },
        { type: 'patchMixerTrack', trackIndex: 1, patch: { volume: rnd(100) / 100 } },
      ] as Command[];
      who.store.dispatch(cmds[rnd(cmds.length)]!, rnd(2) === 0 ? { mergeKey: 'k' } : {});
      if (rnd(6) === 0) who.store.undo();
      if (rnd(12) === 0) who.store.redo();
      if (rnd(4) === 0) vi.advanceTimersByTime(rnd(80));
      if (rnd(3) === 0) r.merge();
      if (rnd(3) === 0) r.deliver();
    }
    r.settle();
    r.settle();
    r.equal();
    const all = chains.flatMap((at) => ids(r.a.store.project, at)).filter(Boolean);
    expect(new Set(all).size).toBe(all.length);
    // Y deshacerlo todo tampoco las separa.
    for (const { store } of [r.a, r.b]) while (store.undo());
    r.settle();
    r.equal();
  }
});

it('un invitado no mueve efectos en el máster, ni los saca ni los mete', () => {
  const master: ChainRef = { chain: 'insert', trackIndex: 0 };
  for (const cmd of [move(0, 1, 'eq', master), move(0, 1, 'eq', master, TRACK), move(0, 1, 'eq', TRACK, { chain: 'input', trackIndex: 0 })]) {
    expect(touchesMaster(cmd)).toBe(true);
    expect(checkRole('invitado', cmd).allowed).toBe(false);
    expect(checkRole('invitado', { type: 'batch', commands: [cmd] }).allowed).toBe(false);
    expect(checkRole('productor', cmd).allowed).toBe(true);
  }
  expect(checkRole('invitado', move(0, 1, 'eq', TRACK, CHANNEL)).allowed).toBe(true);
  expect(checkRole('oyente', move(0, 1, 'eq')).allowed).toBe(false);
});

it('el proyecto de prueba trae los efectos que se dicen arriba', () => {
  const r = room();
  expect(JSON.parse(serializeProject(r.a.store.project))).toBeTruthy();
  expect([ids(r.a.store.project).slice(0, 3), ids(r.a.store.project, INPUT), ids(r.a.store.project, CHANNEL)]).toEqual([['fx', 'eq', null], ['voz', null, null, null], []]);
});
