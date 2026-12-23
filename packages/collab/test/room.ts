/**
 * Una sala de dos sin servidor: la red va en la mano y el proyecto trae de todo
 * (canales, notas, efectos, envíos, clips, un LFO, una voz afinada…).
 *
 * Con `vi.useFakeTimers` en la prueba: `settle` adelanta el reloj para que salga
 * lo que esperaba agrupado.
 */
import { expect, vi } from 'vitest';
import * as Y from 'yjs';
import {
  createEmptyProject, defaultEffectParams, parseProject, ProjectStore, serializeProject, type Command, type EffectSlot,
} from '@orbit/core';
import { COALESCE_MS, CommandLogBinding } from '../src/command-log';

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
  store.dispatch({ type: 'setEffect', trackIndex: 2, slotIndex: 1, slot: efecto('eq', 'eq') });
  store.dispatch({ type: 'setInputEffect', trackIndex: 3, slotIndex: 0, slot: efecto('voz', 'autotune') });
  for (const target of [4, 5]) store.dispatch({ type: 'setSend', trackIndex: 2, target, level: 0.5 });
  store.dispatch({ type: 'patchSend', trackIndex: 2, target: 4, patch: { pan: 0 } });
  const arrangementId = store.project.activeArrangementId;
  const nota = (id: string) => ({ id, start: 0, duration: 1, key: 60, velocity: 0.8, pan: 0, slide: false });
  for (const command of [
    { type: 'addPattern', pattern: { id: 'patron', name: 'Voz', color: 'red', length: 4, notes: { c1: [nota('c1n'), nota('c1m')] } } },
    { type: 'addLfos', lfos: [{ id: 'lfo', target: { kind: 'mixer', trackIndex: 1, param: 'volume' }, shape: 'sine', rateBeats: 4, amount: 0.5, phase: 0, enabled: true }] },
    { type: 'addInputRoute', route: { id: 'micro', name: 'Micro', channel: 0, mixerTrack: 3, armed: true, monitor: false, gain: 1 } },
    { type: 'addChannelGroup', group: { id: 'carpeta', name: 'Batería', color: 'red', collapsed: false }, members: ['c1'] },
    { type: 'addMarker', marker: { id: 'marca', time: 4, name: 'Drop', color: 'red' } },
    { type: 'addSections', sections: [{ id: 'seccion', arrangementId, name: 'Coro', start: 0, length: 8, color: 'red' }] },
    { type: 'addPlaylistTrack', track: { id: 'pista', arrangementId, name: 'Voz', color: 'red', height: 1, muted: false, order: 90 } },
    { type: 'registerSample', sample: { id: 'toma', name: 'Toma', path: 'toma.wav', hash: 'h', duration: 4 }, transcript: { sampleId: 'toma', words: [{ text: 'hola', start: 0, end: 1 }] } },
    { type: 'addClips', clips: [{ id: 'clip', kind: 'audio', playlistTrackId: 'pista', start: 0, length: 8, muted: false, sampleId: 'toma' }] },
    { type: 'setVocalTune', clipId: 'clip', tune: {
      clipId: 'clip', sourceSampleId: 'toma', style: 'natural', retuneMs: 50, humanize: 0.3, keepVariation: 0.5, strength: 1,
      notes: [{ id: 'nota', start: 0, end: 1, detectedCents: 6010, targetKey: 60 }, { id: 'otra', start: 1, end: 2, detectedCents: 6210, targetKey: 62 }],
    } },
  ] as Command[]) store.dispatch(command);
  return serializeProject(store.project);
}

export const efecto = (id: string, kind: EffectSlot['kind']): EffectSlot => ({
  id, kind, enabled: true, mix: 1, params: { ...defaultEffectParams(kind) },
});

/** Dos clientes con la red en la mano: nada llega hasta `deliver`. */
export function room(clientA = 1, clientB = 2) {
  const json = base();
  const make = (clientID: number, name: string) => {
    const doc = new Y.Doc();
    doc.clientID = clientID;
    return { store: new ProjectStore(parseProject(json)), doc, inbox: [] as Uint8Array[], replaced: 0, lost: [] as Command[][], name };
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
    onLost: (commands) => { x.lost.push(commands); },
  });
  const bindings = { a: bind(a), b: null as CommandLogBinding | null };
  bindings.a.start();
  receive(b);
  bindings.b = bind(b);
  bindings.b.start();
  a.replaced = b.replaced = 0;
  const deliver = () => { for (let i = 0; i < 4; i++) { receive(a); receive(b); } };
  /** Lo que espera en la red llega de una vez, como al volver de un corte. */
  const merge = () => { for (const { inbox } of [a, b]) if (inbox.length > 1) inbox.splice(0, Infinity, Y.mergeUpdates(inbox)); };
  return {
    a, b, bindings, deliver, merge,
    pattern: Object.keys(a.store.project.patterns)[0]!,
    settle: () => { vi.advanceTimersByTime(COALESCE_MS * 2); deliver(); },
    log: () => a.doc.getArray('commands').length,
    equal: () => expect(serializeProject(b.store.project)).toBe(serializeProject(a.store.project)),
  };
}
