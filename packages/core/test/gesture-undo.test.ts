/**
 * Un gesto, un Deshacer, escriba lo que escriba en cada tic (90 §8.8).
 *
 * Los tics de un arrastre comparten `mergeKey` y valen por un paso. Antes el paso
 * se quedaba con lo que deshacía el PRIMERO: si un tic posterior tocaba otra cosa
 * —la nota que ya estaba al tope, el carril de la toma que cambia de pista—, el
 * Deshacer no la devolvía.
 */
import { describe, expect, it } from 'vitest';
import {
  applyCommand, createEmptyProject, createPlaylistTrack, defaultEffectParams, moveEffectCommand, ProjectStore,
  type Clip, type Command, type EffectSlot, type Note, type Project,
} from '../src';

const slot = (id: string, kind: EffectSlot['kind'] = 'eq'): EffectSlot =>
  ({ id, kind, enabled: true, mix: 1, params: { ...defaultEffectParams(kind) } });
const note = (id: string, start: number, velocity = 0.8): Note => ({ id, start, duration: 1, key: 60, velocity, pan: 0, slide: false });

function base(): Project {
  const p = createEmptyProject('Tema');
  const arrangementId = p.activeArrangementId;
  ['voz', 'coros'].forEach((id, order) => {
    p.playlistTracks[id] = { ...createPlaylistTrack(arrangementId, order, id), id };
  });
  p.channels['bajo'] = {
    id: 'bajo', name: 'Bajo', kind: 'synth', color: 'red', volume: 0.8, pan: 0, mute: false, solo: false, mixerTrack: 1,
    params: { cutoff: 1000 }, bend: 0,
  };
  p.channelOrder.push('bajo');
  p.patterns[p.patternOrder[0]!]!.notes['bajo'] = [note('suave', 0, 0.9), note('fuerte', 1, 1)];
  p.clips['toma'] = { id: 'toma', kind: 'audio', playlistTrackId: 'voz', start: 4, length: 4, muted: false, lane: 2 };
  p.mixer[1]!.slots[0] = slot('eq');
  p.mixer[1]!.slots[1] = slot('comp', 'compressor');
  p.key = { root: 9, scale: 'Menor natural', source: 'manual' };
  p.mixer[3]!.slots[0] = slot('tune', 'autotune');
  p.samples['cruda'] = { id: 'cruda', name: 'Toma', path: 'toma.wav', hash: 'h', duration: 8 };
  p.vocalTunes = {
    toma: {
      clipId: 'toma', sourceSampleId: 'cruda', style: 'natural', retuneMs: 50, humanize: 0.3, keepVariation: 0.5, strength: 1,
      notes: [{ id: 'silaba', start: 0, end: 1, detectedCents: 6010, targetKey: 60 }],
    },
  };
  p.mixer[1]!.sends = [{ target: 4, level: 0.5 }];
  return p;
}

const copy = <T>(value: T): T => structuredClone(value);

/** Un gesto entero. Devuelve el proyecto de antes y el de después. */
function gesture(store: ProjectStore, ticks: readonly Command[]): { before: Project; after: Project } {
  const before = copy(store.project);
  store.beginGesture();
  for (const tick of ticks) store.dispatch(copy(tick), { mergeKey: 'gesto' });
  store.endGesture();
  return { before, after: copy(store.project) };
}

/** Un paso que se deshace y se rehace entero, y que dice de verdad lo que hizo. */
function oneStep(ticks: readonly Command[]): ProjectStore {
  const store = new ProjectStore(base());
  const { before, after } = gesture(store, ticks);
  expect(store.history).toHaveLength(1);
  // Lo que apunta el historial sirve para rehacer el proyecto desde el principio (cambio de idioma).
  const replayed = copy(before);
  applyCommand(replayed, copy(store.history[0]!.command));
  expect(replayed).toEqual(after);
  expect(store.undo()).toBe(true);
  expect(store.project).toEqual(before);
  expect(store.redo()).toBe(true);
  expect(store.project).toEqual(after);
  return store;
}

const eq = (key: string, value: number): Command => ({ type: 'setEffectParam', trackIndex: 1, slotIndex: 0, slotId: 'eq', key, value });
const batch = (...commands: Command[]): Command => ({ type: 'batch', commands });

describe('un gesto se deshace entero', () => {
  it('un nodo del EQ que empieza subiendo y acaba también de lado', () => {
    oneStep([eq('midGain', 3), batch(eq('midFreq', 2500), eq('midGain', 5)), eq('midGain', 6)]);
  });

  it('una toma que cambia de pista a mitad del arrastre vuelve a su carril', () => {
    const store = oneStep([
      { type: 'patchClips', patches: [{ id: 'toma', start: 5, playlistTrackId: 'voz' }] },
      { type: 'patchClips', patches: [{ id: 'toma', start: 6, playlistTrackId: 'coros', lane: 0 }] },
    ]);
    store.undo();
    expect(store.project.clips['toma']).toMatchObject({ start: 4, playlistTrackId: 'voz', lane: 2 });
  });

  it('la nota que estaba al tope, y que solo cambia al bajar, también vuelve', () => {
    const p = base();
    const id = p.patternOrder[0]!;
    const force = (...patches: { id: string; velocity: number }[]): Command => ({ type: 'patchNotes', patternId: id, channelId: 'bajo', patches });
    const store = new ProjectStore(p);
    gesture(store, [force({ id: 'suave', velocity: 1 }), force({ id: 'suave', velocity: 0.9 }, { id: 'fuerte', velocity: 0.9 })]);
    store.undo();
    expect(store.project.patterns[id]!.notes['bajo']!.map((n) => n.velocity)).toEqual([0.9, 1]);
  });

  it('duplicar un clip y arrastrar la copia: ni rastro de la copia', () => {
    const twin: Clip = { ...base().clips['toma']!, id: 'copia' };
    oneStep([
      { type: 'addClips', clips: [twin] },
      ...[5, 6, 7].map((start): Command => ({ type: 'patchClips', patches: [{ id: 'copia', start }] })),
    ]);
  });

  // Casos en los que lo del principio cuenta aunque luego se vuelva a escribir.
  it('un envío que nace en el gesto, con su paneo', () => {
    const send = { trackIndex: 1, target: 5 };
    oneStep([{ type: 'setSend', ...send, level: 0.5 }, { type: 'patchSend', ...send, patch: { pan: 0.3 } }, { type: 'setSend', ...send, level: 0.7 }]);
  });

  it('en un lote que mueve efectos, el de un hueco es el que hay en ese momento', () => {
    const chain = { chain: 'insert', trackIndex: 1 } as const;
    const on = (slotIndex: number, enabled: boolean): Command => ({ type: 'patchEffect', trackIndex: 1, slotIndex, patch: { enabled } });
    oneStep([batch(moveEffectCommand(base(), 'comp', chain, 'eq')!, on(1, false)), on(0, true), moveEffectCommand(base(), 'eq', chain, null)!]);
  });

  it('estirar una sílaba, correrla y volver a estirarla', () => {
    const silaba = (patch: { start?: number; end?: number }): Command => ({ type: 'patchTunedNote', clipId: 'toma', noteId: 'silaba', patch });
    oneStep([silaba({ end: 10 }), silaba({ start: 9 }), silaba({ end: 12 })]);
  });

  it('un efecto que cambia de pista se lleva lo que se le giró antes', () => {
    const chain = (trackIndex: number) => ({ chain: 'insert', trackIndex }) as const;
    oneStep([
      eq('midGain', 5),
      moveEffectCommand(base(), 'eq', chain(2), null)!,
      batch({ type: 'setEffect', trackIndex: 1, slotIndex: 0, slotId: 'eq', slot: null }, { type: 'setTempo', tempo: 99 }),
    ]);
  });

  it('un Autotune con su tonalidad puesta a mano no se va con la del tema', () => {
    const root = (value: number): Command => ({ type: 'setEffectParam', trackIndex: 3, slotIndex: 0, slotId: 'tune', key: 'root', value });
    oneStep([root(5), { type: 'setProjectKey', key: { root: 0, scale: 'Mayor', source: 'manual' } }, root(7)]);
  });

  it('un gesto larguísimo pesa lo mismo que uno corto', () => {
    const weigh = (ticks: number): number => {
      const store = new ProjectStore(base());
      gesture(store, Array.from({ length: ticks }, (_, i) => (i % 3 ? batch(eq('midFreq', 300 + i), eq('midGain', i % 12)) : eq('midGain', i % 7))));
      const { command, inverse } = store.history[0]!;
      return JSON.stringify([command, inverse]).length;
    };
    expect(weigh(900)).toBeLessThan(weigh(9) * 1.2);
  });

  it('el historial dice dónde quedó el tempo, no por dónde pasó', () => {
    const store = new ProjectStore(base());
    gesture(store, [101, 118, 140].map((tempo) => ({ type: 'setTempo', tempo })));
    expect(store.historyView().entries.map((e) => e.label)).toEqual(['Tempo → 140 BPM']);
  });

  it('un sonido que se probó de pasada no se queda en el historial', () => {
    const p = base();
    p.samples['de antes'] = { id: 'de antes', name: 'de antes', path: 'a.wav', hash: 'a', duration: 1 };
    p.channels['bajo']!.sampleId = 'de antes';
    const store = new ProjectStore(p);
    const sounds = ['uno', 'dos', 'tres', 'cuatro'];
    gesture(store, sounds.map((id) => batch(
      { type: 'registerSample', sample: { id, name: id, path: `${id}.wav`, hash: id, duration: 1 } },
      { type: 'patchChannel', channelId: 'bajo', patch: { sampleId: id } },
    )));
    expect(store.unreachableIds(['de antes', ...sounds])).toEqual(['dos', 'tres']);
    store.undo();
    expect(store.project.channels['bajo']!.sampleId).toBe('de antes');
    store.redo();
    expect(store.project.channels['bajo']!.sampleId).toBe('cuatro');
  });
});

/** Un generador con semilla: si falla, falla siempre igual. */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('una mezcla al azar de tics', () => {
  /** Un comando que en `p` se puede dar: valores, y también poner, quitar y mover cosas. */
  function tick(p: Project, random: () => number, fresh: () => string): Command {
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
    const pattern = p.patternOrder[0]!;
    const notes = p.patterns[pattern]!.notes['bajo'] ?? [];
    const at = { trackIndex: 1 };
    const live = p.mixer[1]!.slots.flatMap((s, slotIndex) => (s ? [{ slotIndex, id: s.id, kind: s.kind }] : []));
    const free = p.mixer[1]!.slots.flatMap((s, i) => (s ? [] : [i]));
    const sends = p.mixer[1]!.sends;
    const clips = Object.keys(p.clips);
    const some = Math.round(random() * 9);
    const options: (() => Command | null)[] = [
      () => ({ type: 'setChannelParam', channelId: 'bajo', key: pick(['cutoff', 'resonance', 'drive']), value: some }),
      () => ({ type: 'patchChannel', channelId: 'bajo', patch: pick([{ pan: some / 9 }, { volume: some / 9, color: `#${some}` }, { name: `Bajo ${some}` }]) }),
      () => ({ type: 'patchChannel', channelId: 'bajo', patch: { params: { cutoff: some } } }),
      () => ({ type: 'patchMixerTrack', ...at, patch: pick([{ volume: some / 9 }, { pan: some / 9, name: `P${some}` }, { routeTo: pick([0, 3]) }]) }),
      () => (sends[0] ? { type: 'patchSend', ...at, target: sends[0].target, patch: pick([{ pan: some / 9 }, { level: some / 9 }]) } : null),
      () => ({ type: 'setSend', ...at, target: pick([4, 5]), level: some === 0 ? null : some / 9 }),
      () => (live[0] ? { type: 'setEffectParam', ...at, slotIndex: pick(live).slotIndex, key: pick(['midGain', 'midFreq', 'mix']), value: some } : null),
      () => (live[0] ? { type: 'patchEffect', ...at, slotIndex: pick(live).slotIndex, patch: pick([{ mix: some / 9 }, { enabled: some > 4 }]) } : null),
      () => (free[0] !== undefined ? { type: 'setEffect', ...at, slotIndex: pick(free), slot: slot(fresh()) } : null),
      () => (live[0] ? { type: 'setEffect', ...at, slotIndex: pick(live).slotIndex, slot: null } : null),
      () => (live[0] ? moveEffectCommand(p, pick(live).id, { chain: 'insert', trackIndex: pick([1, 2]) }, pick([null, live[0].id])) : null),
      () => (notes[0] ? { type: 'patchNotes', patternId: pattern, channelId: 'bajo', patches: [{ id: pick(notes).id, ...pick([{ start: some }, { velocity: some / 9 }, { key: 50 + some, pan: some / 9 }]) }] } : null),
      () => ({ type: 'addNotes', patternId: pattern, channelId: 'bajo', notes: [note(fresh(), some)] }),
      () => (notes[0] ? { type: 'removeNotes', patternId: pattern, channelId: 'bajo', noteIds: [pick(notes).id] } : null),
      () => (clips[0] ? { type: 'patchClips', patches: [{ id: pick(clips), ...pick([{ start: some }, { lane: some }, { playlistTrackId: pick(['voz', 'coros']), muted: some > 4 }]) }] } : null),
      () => ({ type: 'addClips', clips: [{ id: fresh(), kind: 'audio', playlistTrackId: 'voz', start: some, length: 2, muted: false }] }),
      () => (clips[0] ? { type: 'removeClips', clipIds: [pick(clips)] } : null),
      () => ({ type: 'setTempo', tempo: 100 + some }),
    ];
    for (;;) {
      const command = pick(options)();
      if (command) return command;
    }
  }

  it('sea lo que sea, un gesto se deshace, se rehace y se reproduce entero', { timeout: 60_000 }, () => {
    for (let seed = 1; seed <= 600; seed++) {
      const random = seeded(seed);
      let ids = 0;
      const store = new ProjectStore(base());
      const before = copy(store.project);
      const sent: Command[] = [];
      const ticks = 2 + Math.floor(random() * 12);
      store.beginGesture();
      for (let i = 0; i < ticks; i++) {
        const parts = Array.from({ length: random() < 0.25 ? 2 : 1 }, () => 0);
        const trial = copy(store.project);
        const commands = parts.map(() => {
          const command = tick(trial, random, () => `nuevo-${seed}-${ids++}`);
          applyCommand(trial, copy(command));
          return command;
        });
        const command = commands.length === 1 ? commands[0]! : batch(...commands);
        sent.push(command);
        store.dispatch(copy(command), { mergeKey: 'gesto' });
      }
      store.endGesture();
      const after = copy(store.project);
      const said = `semilla ${seed}: ${JSON.stringify(sent)}`;
      expect(store.history.length, said).toBeLessThanOrEqual(1);
      if (store.history.length === 0) continue;
      const replayed = copy(before);
      applyCommand(replayed, copy(store.history[0]!.command));
      expect(replayed, said).toEqual(after);
      expect(store.undo(), said).toBe(true);
      expect(store.project, said).toEqual(before);
      expect(store.redo(), said).toBe(true);
      expect(store.project, said).toEqual(after);
    }
  });
});
