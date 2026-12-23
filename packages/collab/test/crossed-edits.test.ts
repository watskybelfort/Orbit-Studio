/**
 * Dos personas editando a la vez: lo que conmuta no re-deriva el proyecto (ni
 * se lleva el undo de nadie), y un arrastre no llena el log con una entrada por
 * fotograma. Pase lo que pase, las dos salas acaban iguales.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  createEmptyProject, defaultEffectParams, parseProject, ProjectStore, serializeProject, type Command, type EffectSlot,
} from '@orbit/core';
import { COALESCE_MS, CommandLogBinding } from '../src/command-log';

// La fecha también: qué se funde en un paso de Deshacer no puede depender de lo cargado que esté el PC.
beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] }));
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

const efecto = (id: string, kind: EffectSlot['kind']): EffectSlot => ({
  id, kind, enabled: true, mix: 1, params: { ...defaultEffectParams(kind) },
});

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

const cutoff = (channelId: string, value: number): Command => ({ type: 'setChannelParam', channelId, key: 'cutoff', value });
const eq = (key: string, value: number): Command => ({ type: 'setEffectParam', trackIndex: 2, slotIndex: 1, key, value });

const voz = (key: string, value: number): Command => ({ type: 'setInputEffectParam', trackIndex: 3, slotIndex: 0, key, value });

/** Lo que manda cada control mientras se arrastra; `v` va de 0 a 1. */
const CONTROLES: Record<string, (v: number) => Command> = {
  'un nodo del EQ: frecuencia y ganancia': (v) => ({
    type: 'batch', commands: [eq('midFreq', 300 + v * 3000), eq('midGain', v * 12)],
  }),
  'un lote dentro de otro': (v) => ({
    type: 'batch', commands: [{ type: 'batch', commands: [eq('midFreq', 300 + v * 3000)] }, eq('midGain', v * 12)],
  }),
  'la «Fuerza» del Autotune con el que se graba': (v) => ({
    type: 'batch',
    commands: [voz('speed', 200 - v * 200), voz('amount', v), voz('humanize', 1 - v), voz('flex', 1 - v), voz('vibrato', 1 - v)],
  }),
  'una perilla de un efecto de entrada': (v) => voz('speed', v * 200),
  'la mezcla de un efecto de entrada': (v) => ({ type: 'patchInputEffect', trackIndex: 3, slotIndex: 0, patch: { mix: v } }),
  'el nivel de un envío': (v) => ({ type: 'setSend', trackIndex: 2, target: 4, level: v }),
  'el pan de un envío': (v) => ({ type: 'patchSend', trackIndex: 2, target: 4, patch: { pan: v - 0.5 } }),
  'la velocidad de un LFO': (v) => ({ type: 'patchLfo', lfoId: 'lfo', patch: { rateBeats: 1 + v * 7 } }),
  'la ganancia de una entrada': (v) => ({ type: 'patchInputRoute', routeId: 'micro', patch: { gain: v } }),
  'el color de una carpeta': (v) => ({ type: 'patchChannelGroup', groupId: 'carpeta', patch: { color: `#${Math.round(v * 99)}` } }),
  'un marcador': (v) => ({ type: 'patchMarker', markerId: 'marca', patch: { time: v * 32 } }),
  'el borde de una sección': (v) => ({ type: 'patchSections', patches: [{ id: 'seccion', start: v * 4, length: 8 - v * 4 }] }),
  'el nombre de una pista': (v) => ({ type: 'patchPlaylistTrack', trackId: 'pista', patch: { name: `Voz ${Math.round(v * 99)}` } }),
  'el compás': (v) => ({ type: 'setTimeSig', timeSig: { num: 1 + Math.round(v * 30), den: 4 } }),
  'el título': (v) => ({ type: 'setMeta', patch: { title: `Tema ${Math.round(v * 999)}` } }),
  'el nombre de una muestra': (v) => ({ type: 'patchSample', sampleId: 'toma', patch: { name: `Toma ${Math.round(v * 99)}` } }),
  'la letra de una toma': (v) => ({
    type: 'setTranscript', sampleId: 'toma', transcript: { sampleId: 'toma', words: [{ text: `hola ${v}`, start: 0, end: 1 }] },
  }),
  'la velocidad de unas notas': (v) => ({
    type: 'patchNotes', patternId: 'patron', channelId: 'c1', patches: ['c1n', 'c1m'].map((id) => ({ id, velocity: v })),
  }),
  'el color de un patrón': (v) => ({ type: 'patchPattern', patternId: 'patron', patch: { color: `#${Math.round(v * 99)}` } }),
  'una nota de la voz': (v) => ({ type: 'patchTunedNote', clipId: 'clip', noteId: 'nota', patch: { targetKey: 48 + Math.round(v * 24) } }),
};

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

    it(`notas distintas conmutan, también en el mismo canal; añadir y mover en el mismo, re-deriva (${ca}/${cb})`, () => {
      const r = room(ca, cb);
      const patch = (channelId: string, id: string, start: number): Command => ({
        type: 'patchNotes', patternId: r.pattern, channelId, patches: [{ id, start }],
      });
      const add = (channelId: string, id: string): Command => ({
        type: 'addNotes', patternId: r.pattern, channelId,
        notes: [{ id, start: 0, duration: 1, key: 60, velocity: 0.8, pan: 0, slide: false }],
      });
      r.a.store.dispatch(add('c1', 'c1m'));
      r.settle();
      r.a.store.dispatch(patch('c1', 'c1n', 1));
      r.b.store.dispatch(patch('c2', 'c2n', 2));
      r.a.store.dispatch(patch('c1', 'c1n', 3));
      r.b.store.dispatch(patch('c1', 'c1m', 4));
      r.settle();
      expect(r.a.replaced + r.b.replaced).toBe(0);
      r.equal();
      expect(r.a.store.project.patterns[r.pattern]!.notes['c1']!.map((n) => n.start)).toEqual([3, 4]);
      r.a.store.dispatch(add('c1', 'c1o'));
      r.b.store.dispatch(patch('c1', 'c1n', 5));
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
          { type: 'batch', commands: [cutoff(ch, 200 + v * 900), { type: 'patchMixerTrack', trackIndex: 1, patch: { volume: v } }] },
          { type: 'batch', commands: [{ type: 'setEffect', trackIndex: 2, slotIndex: 1, slot: null }, cutoff(ch, 300)] },
          { type: 'removeNotes', patternId: 'patron', channelId: 'c1', noteIds: ['c1n'] },
          { type: 'setSend', trackIndex: 2, target: 4, level: rnd(2) === 0 ? null : v },
          { type: 'patchMixerTrack', trackIndex: 4 + rnd(2), patch: { routeTo: rnd(2) * 2 } },
          { type: 'patchTunedNote', clipId: 'clip', noteId: 'nota', patch: rnd(2) === 0 ? { start: v * 2 } : { end: v * 2 } },
          ...Object.values(CONTROLES).map((mandar) => mandar(v)),
        ];
        const cmd = cmds[rnd(cmds.length)]!;
        // Lo que ya no está (un efecto quitado) no se puede mover: su control tampoco está.
        try { who.store.dispatch(cmd, rnd(2) === 0 ? { mergeKey: `${cmd.type}` } : {}); } catch { continue; }
        if (rnd(12) === 0) who.store.undo('local');
        if (rnd(4) === 0) vi.advanceTimersByTime(rnd(80));
        if (rnd(3) === 0) r.merge();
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

describe('V24-13: lo que mueve UN control conmuta, aunque viaje en un lote', () => {
  for (const [control, mandar] of Object.entries(CONTROLES)) {
    for (const [ca, cb] of [[1, 2], [2, 1]] as const) {
      it(`${control}: el Deshacer de los dos queda entero (${ca}/${cb})`, () => {
        const r = room(ca, cb);
        const antes = serializeProject(r.a.store.project);
        // Trabajo anterior de A, que querrá poder deshacer.
        for (let i = 1; i <= 5; i++) r.a.store.dispatch({ type: 'patchMixerTrack', trackIndex: 6, patch: { pan: i / 10 } });
        r.settle();
        const entradas = r.log();
        // Dos segundos: A mueve un fader y B el control, con la red cruzada.
        for (let i = 1; i <= 120; i++) {
          vi.advanceTimersByTime(1000 / 60);
          r.a.store.dispatch({ type: 'patchMixerTrack', trackIndex: 5, patch: { volume: i / 200 } }, { mergeKey: 'a' });
          r.b.store.dispatch(mandar(i / 120), { mergeKey: 'b' });
          if (i % 3 === 0) r.deliver();
        }
        r.settle();
        expect([r.a.replaced, r.b.replaced]).toEqual([0, 0]);
        // Agrupado como cualquier perilla: unas 20 entradas por segundo cada uno, no 60.
        expect(r.log() - entradas).toBeLessThanOrEqual(2 * (2 * (1000 / COALESCE_MS) + 2));
        r.equal();
        let pasos = 0;
        while (r.a.store.undo()) pasos++;
        expect(pasos).toBe(6);
        expect(r.b.store.undo()).toBe(true);
        expect(r.b.store.undo()).toBe(false);
        r.settle();
        r.equal();
        expect(JSON.parse(serializeProject(r.a.store.project))).toEqual(JSON.parse(antes));
      });
    }
  }

  it('si lo posterior tapa solo una parte, el resto se aplica y nadie re-deriva', () => {
    for (const [ca, cb] of [[1, 2], [2, 1]] as const) {
      const r = room(ca, cb);
      r.a.store.dispatch({ type: 'batch', commands: [eq('midFreq', 2500), eq('midGain', 3)] });
      r.b.store.dispatch({ type: 'batch', commands: [eq('midGain', 6), eq('midQ', 2)] });
      r.settle();
      expect([r.a.replaced, r.b.replaced]).toEqual([0, 0]);
      r.equal();
      // De la ganancia, que la tocaron los dos, gana la última del log.
      const { midFreq, midGain, midQ } = r.a.store.project.mixer[2]!.slots[1]!.params;
      expect([midFreq, midGain, midQ]).toEqual([2500, ca < cb ? 6 : 3, 2]);
    }
  });

  it('una mezcla al azar de controles converge sin re-derivar NUNCA', () => {
    let seed = 11;
    const rnd = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % n; };
    const all: ((v: number) => Command)[] = [
      ...Object.values(CONTROLES),
      (v) => eq('midGain', v * 12),
      (v) => eq('midFreq', 300 + v * 3000),
      (v) => cutoff('c1', 200 + v * 900),
      (v) => ({ type: 'patchMixerTrack', trackIndex: 2, patch: { volume: v, pan: v - 0.5 } }),
      (v) => ({ type: 'patchMixerTrack', trackIndex: 2, patch: { pan: v } }),
    ];
    for (let round = 0; round < 20; round++) {
      const r = room(1 + (round % 2), 2 - (round % 2));
      for (let i = 0; i < 80; i++) {
        const who = rnd(2) === 0 ? r.a : r.b;
        const n = rnd(all.length);
        who.store.dispatch(all[n]!(rnd(1000) / 1000), rnd(2) === 0 ? { mergeKey: `k${n}` } : {});
        if (rnd(10) === 0) who.store.undo('local');
        if (rnd(4) === 0) vi.advanceTimersByTime(rnd(80));
        if (rnd(3) === 0) r.merge();
        if (rnd(3) === 0) r.deliver();
      }
      r.settle();
      r.settle();
      expect([r.a.replaced, r.b.replaced]).toEqual([0, 0]);
      r.equal();
    }
  });

  it('si lo de uno decide si vale lo del otro, manda el orden del log', () => {
    for (const [ca, cb] of [[1, 2], [2, 1]] as const) {
      const r = room(ca, cb);
      const nota = (patch: { start?: number; end?: number }): Command => ({ type: 'patchTunedNote', clipId: 'clip', noteId: 'nota', patch });
      // Cada uno vale por su lado (0,8–1 y 0–0,5), pero juntos la nota acabaría antes de empezar.
      r.a.store.dispatch(nota({ start: 0.8 }));
      r.b.store.dispatch(nota({ end: 0.5 }));
      r.settle();
      r.equal();
      const { start, end } = r.a.store.project.vocalTunes!['clip']!.notes[0]!;
      expect([start, end]).toEqual(ca < cb ? [0.8, 1] : [0, 0.5]);
    }
  });

  it('quitar un ajuste y volver a ponerlo lo deja en el mismo sitio en los dos', () => {
    for (const [ca, cb] of [[1, 2], [2, 1]] as const) {
      const r = room(ca, cb);
      const ajuste = (key: string, value: number): Command => ({ type: 'setChannelParam', channelId: 'c1', key, value });
      r.a.store.dispatch(ajuste('nueva', 1));
      r.settle();
      r.a.store.undo(); // la quita…
      r.a.store.dispatch(ajuste('nueva', 2)); // …y la vuelve a crear
      r.b.store.dispatch(ajuste('otra', 3)); // mientras B crea otra
      r.merge();
      r.settle();
      r.equal();
    }
  });

  it('un lote que no se pudo aplicar no tapa lo de nadie', () => {
    const r = room(1, 2);
    // A quita el canal c1 y mueve el EQ. B, a la vez, mueve los dos en un lote:
    // en el log va detrás y no aplica entero, porque el canal ya no está.
    r.a.store.dispatch({ type: 'removeChannel', channelId: 'c1' });
    r.a.store.dispatch(eq('midGain', 5));
    r.b.store.dispatch({ type: 'batch', commands: [eq('midGain', 9), cutoff('c1', 300)] });
    // A B le llega primero el borrado y, en otro envío, la perilla.
    Y.applyUpdate(r.b.doc, r.b.inbox.shift()!, 'red');
    r.settle();
    r.equal();
    expect(r.b.store.project.mixer[2]!.slots[1]!.params['midGain']).toBe(5);
  });

  it('si a un lote le quitan uno de sus efectos, lo demás del lote vale', () => {
    const r = room(1, 2);
    const gone: Command = { type: 'setEffectParam', trackIndex: 2, slotIndex: 0, key: 'feedback', value: 0.1 };
    r.a.store.dispatch({ type: 'setEffect', trackIndex: 2, slotIndex: 0, slot: null });
    r.b.store.dispatch({ type: 'batch', commands: [eq('midGain', 9), gone] });
    r.settle();
    r.equal();
    expect(r.a.store.project.mixer[2]!.slots[0]).toBeNull();
    expect(r.a.store.project.mixer[2]!.slots[1]!.params['midGain']).toBe(9);
  });
});
