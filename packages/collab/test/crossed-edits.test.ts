/**
 * Dos personas editando a la vez: lo que conmuta no re-deriva el proyecto (ni
 * se lleva el undo de nadie), y un arrastre no llena el log con una entrada por
 * fotograma. Pase lo que pase, las dos salas acaban iguales.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  createEmptyProject, defaultEffectParams, parseProject, ProjectStore, serializeProject, type Command,
} from '@orbit/core';
import { COALESCE_MS, CommandLogBinding } from '../src/command-log';

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }));
afterEach(() => vi.useRealTimers());

function base(): string {
  const store = new ProjectStore(createEmptyProject('Sala'));
  const pattern = Object.keys(store.project.patterns)[0]!;
  for (const id of ['c1', 'c2']) {
    store.dispatch({
      type: 'addChannel',
      channel: {
        id, name: id, kind: 'synth', color: 'red', volume: 0.8, pan: 0, mute: false, solo: false, mixerTrack: 1,
        params: { cutoff: 1000, resonance: 0.2 },
      } as never,
    });
    store.dispatch({
      type: 'addNotes', patternId: pattern, channelId: id,
      notes: [{ id: `${id}n`, start: 0, duration: 1, key: 60, velocity: 0.8, pan: 0, slide: false }] as never,
    });
  }
  store.dispatch({
    type: 'setEffect', trackIndex: 2, slotIndex: 0,
    slot: { id: 'fx', kind: 'delay', enabled: true, mix: 0.5, params: { ...defaultEffectParams('delay') } } as never,
  });
  return serializeProject(store.project);
}

/** Dos clientes con la red en la mano: nada llega hasta `deliver`. */
function room(clientA = 1, clientB = 2) {
  const json = base();
  const make = (clientID: number, name: string) => {
    const doc = new Y.Doc();
    doc.clientID = clientID;
    return { store: new ProjectStore(parseProject(json)), doc, inbox: [] as Uint8Array[], replaced: 0, name };
  };
  const a = make(clientA, 'A');
  const b = make(clientB, 'B');
  for (const [from, to] of [[a, b], [b, a]] as const) {
    from.doc.on('update', (u: Uint8Array, origin: unknown) => { if (origin !== 'red') to.inbox.push(u); });
  }
  const receive = (x: typeof a) => { for (const u of x.inbox.splice(0)) Y.applyUpdate(x.doc, u, 'red'); };
  const bind = (x: typeof a) => new CommandLogBinding(x.store, x.doc, { name: x.name, color: 'red' }, {
    isHost: () => x === a,
    onProjectReplaced: () => { x.replaced++; },
  });
  const bindings = { a: bind(a), b: null as CommandLogBinding | null };
  bindings.a.start();
  receive(b);
  bindings.b = bind(b);
  bindings.b.start();
  a.replaced = b.replaced = 0;
  const deliver = () => { for (let i = 0; i < 4; i++) { receive(a); receive(b); } };
  return {
    a, b, bindings, deliver,
    pattern: Object.keys(a.store.project.patterns)[0]!,
    settle: () => { vi.advanceTimersByTime(COALESCE_MS * 2); deliver(); },
    log: () => a.doc.getArray('commands').length,
    equal: () => expect(serializeProject(b.store.project)).toBe(serializeProject(a.store.project)),
  };
}

const cutoff = (channelId: string, value: number): Command => ({ type: 'setChannelParam', channelId, key: 'cutoff', value });

describe('ediciones cruzadas que conmutan', () => {
  // Quién queda delante en el log lo decide el clientID: se prueban los dos.
  for (const [ca, cb] of [[1, 2], [2, 1]] as const) {
    it(`dos perillas a la vez: cero re-derivaciones y el undo entero (${ca}/${cb})`, () => {
      const r = room(ca, cb);
      for (let i = 0; i < 30; i++) {
        r.a.store.dispatch(cutoff('c1', 500 + i));
        r.b.store.dispatch({ type: 'patchMixerTrack', trackIndex: 1, patch: { volume: i / 60 } });
        r.deliver();
      }
      r.settle();
      expect([r.a.replaced, r.b.replaced]).toEqual([0, 0]);
      expect(r.a.store.history.length).toBe(60);
      expect(r.b.store.history.length).toBe(60);
      r.equal();
    });

    it(`la MISMA perilla a la vez: gana la última del log en los dos (${ca}/${cb})`, () => {
      const r = room(ca, cb);
      r.a.store.dispatch(cutoff('c1', 700));
      r.b.store.dispatch(cutoff('c1', 900));
      r.settle();
      expect([r.a.replaced, r.b.replaced]).toEqual([0, 0]);
      r.equal();
    });

    it(`notas en canales distintos conmutan; en el mismo, re-deriva (${ca}/${cb})`, () => {
      const r = room(ca, cb);
      const patch = (channelId: string, start: number): Command => ({
        type: 'patchNotes', patternId: r.pattern, channelId, patches: [{ id: `${channelId}n`, start }],
      });
      r.a.store.dispatch(patch('c1', 1));
      r.b.store.dispatch(patch('c2', 2));
      r.settle();
      expect(r.a.replaced + r.b.replaced).toBe(0);
      r.equal();
      r.a.store.dispatch(patch('c1', 3));
      r.b.store.dispatch(patch('c1', 4));
      r.settle();
      expect(r.a.replaced + r.b.replaced).toBe(1);
      r.equal();
    });

    it(`borrar el canal que el otro está moviendo re-deriva y converge (${ca}/${cb})`, () => {
      const r = room(ca, cb);
      r.a.store.dispatch({ type: 'removeChannel', channelId: 'c1' });
      r.b.store.dispatch(cutoff('c1', 900));
      r.settle();
      expect(r.a.replaced + r.b.replaced).toBe(1);
      r.equal();
    });
  }

  it('converge con una mezcla al azar de comandos, retenciones y arrastres', () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % n; };
    for (let round = 0; round < 25; round++) {
      const r = room(1 + (round % 2), 2 - (round % 2));
      for (let i = 0; i < 60; i++) {
        const who = rnd(2) === 0 ? r.a : r.b;
        const ch = rnd(2) === 0 ? 'c1' : 'c2';
        const v = rnd(1000) / 1000;
        const cmds: Command[] = [
          cutoff(ch, 200 + v * 900),
          { type: 'setChannelParam', channelId: ch, key: `nueva${rnd(3)}`, value: v },
          { type: 'patchChannel', channelId: ch, patch: { volume: v } },
          { type: 'patchMixerTrack', trackIndex: rnd(3), patch: { volume: v, pan: v - 0.5 } },
          { type: 'patchMixerTrack', trackIndex: rnd(3), patch: { pan: v } },
          { type: 'setEffectParam', trackIndex: 2, slotIndex: 0, key: 'feedback', value: v },
          { type: 'patchNotes', patternId: r.pattern, channelId: ch, patches: [{ id: `${ch}n`, start: v }] },
          { type: 'addNotes', patternId: r.pattern, channelId: ch, notes: [{ id: `x${round}-${i}`, start: v, duration: 1, key: 60, velocity: 1, pan: 0, slide: false }] as never },
          { type: 'setTempo', tempo: 90 + v * 50 },
        ];
        const cmd = cmds[rnd(cmds.length)]!;
        who.store.dispatch(cmd, rnd(2) === 0 ? { mergeKey: `${cmd.type}` } : {});
        if (rnd(12) === 0) who.store.undo('local');
        if (rnd(4) === 0) vi.advanceTimersByTime(rnd(80));
        if (rnd(3) === 0) r.deliver();
      }
      r.settle();
      r.settle();
      // Mismo contenido; el orden de las claves nuevas también.
      r.equal();
    }
  });
});

describe('01-H3(1): un arrastre no es una entrada por fotograma', () => {
  it('manda la primera al momento, unas 20 por segundo y siempre la última', () => {
    const r = room();
    const before = r.log();
    r.a.store.dispatch(cutoff('c1', 500), { mergeKey: 'k' });
    expect(r.log()).toBe(before + 1);
    for (let i = 1; i <= 120; i++) {
      vi.advanceTimersByTime(1000 / 60);
      r.a.store.dispatch(cutoff('c1', 500 + i), { mergeKey: 'k' });
    }
    r.settle();
    const sent = r.log() - before;
    expect(sent).toBeLessThanOrEqual(2 * (1000 / COALESCE_MS) + 2);
    expect(sent).toBeGreaterThan(20);
    expect(r.b.store.project.channels['c1']!.params['cutoff']).toBe(620);
    r.equal();
    // Sigue siendo UN paso de undo en los dos lados.
    r.a.store.undo('local');
    r.settle();
    expect(r.b.store.project.channels['c1']!.params['cutoff']).toBe(1000);
    r.equal();
  });

  it('otro comando manda antes lo que esperaba, y salir de la sala también', () => {
    const r = room();
    r.a.store.dispatch(cutoff('c1', 500), { mergeKey: 'k' });
    r.a.store.dispatch(cutoff('c1', 501), { mergeKey: 'k' });
    r.a.store.dispatch({ type: 'removeChannel', channelId: 'c1' });
    r.deliver();
    r.equal();
    r.a.store.dispatch(cutoff('c2', 500), { mergeKey: 'k2' });
    r.a.store.dispatch(cutoff('c2', 502), { mergeKey: 'k2' });
    r.bindings.a.destroy();
    r.deliver();
    expect(r.b.store.project.channels['c2']!.params['cutoff']).toBe(502);
  });

  it('otra persona moviendo otra cosa no rompe el ritmo del arrastre', () => {
    const r = room();
    const before = r.log();
    for (let i = 0; i < 60; i++) {
      vi.advanceTimersByTime(1000 / 60);
      r.a.store.dispatch(cutoff('c1', 500 + i), { mergeKey: 'a' });
      r.b.store.dispatch(cutoff('c2', 500 + i), { mergeKey: 'b' });
      r.deliver();
    }
    r.settle();
    expect(r.log() - before).toBeLessThanOrEqual(2 * (1000 / COALESCE_MS + 2));
    expect([r.a.replaced, r.b.replaced]).toEqual([0, 0]);
    r.equal();
  });
});
