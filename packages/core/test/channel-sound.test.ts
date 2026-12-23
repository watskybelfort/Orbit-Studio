/**
 * PRO-07: cambiar el sonido de un canal sin perder las notas, y duplicarlo.
 *
 * «Probar 20 kicks sobre un patrón no toca ni una nota y se deshace de una vez.»
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  commandProblem,
  createChannel,
  createEmptyProject,
  createKeymapZone,
  createLfo,
  createPattern,
  defaultEffectParams,
  defaultInstrumentParams,
  duplicateChannelCommands,
  findNovaPreset,
  NOVA_PRESETS,
  ProjectStore,
  swapSoundCommands,
  type Channel,
  type Command,
  type InstrumentKind,
  type Note,
  type Project,
} from '../src';

afterEach(() => {
  vi.useRealTimers();
});

const note = (id: string, start: number, key = 60, velocity = 0.8): Note => ({ id, key, start, duration: 0.25, velocity, pan: 0, slide: false });

const ref = (id: string, name = id) => ({ id, name, path: `factory:${id}.wav`, hash: id, duration: 0.4 });

/** Un canal con pasos en dos patrones y todo lo que un cambio de sonido no puede tocar. */
function programmed(kind: InstrumentKind = 'sampler', edit: (channel: Channel) => void = () => {}) {
  const project = createEmptyProject('Manos rápidas');
  const channel = createChannel(kind, 0, 'Kick Trap 01');
  channel.volume = 0.63;
  channel.pan = -0.2;
  channel.mixerTrack = 3;
  channel.color = '#5aa9e6';
  if (kind === 'sampler' || kind === 'slicer') {
    project.samples['kick-01'] = ref('kick-01', 'Kick Trap 01');
    channel.sampleId = 'kick-01';
  }
  edit(channel);
  project.channels[channel.id] = channel;
  project.channelOrder.push(channel.id);
  const [a, b] = [project.patterns[project.patternOrder[0]!]!, createPattern(1)];
  project.patterns[b.id] = b;
  project.patternOrder.push(b.id);
  a.notes[channel.id] = [0, 0.75, 1.5, 2.5, 3.25].map((start, i) => note(`a${i}`, start));
  b.notes[channel.id] = [note('b0', 0, 62, 0.4), note('b1', 2, 60, 1)];
  const store = new ProjectStore(project);
  return { store, id: channel.id, a: a.id, b: b.id };
}

function dispatchValid(store: ProjectStore, commands: Command[], options: Parameters<ProjectStore['dispatch']>[1] = {}) {
  for (const command of commands) expect(commandProblem(JSON.parse(JSON.stringify(command)))).toBeNull();
  store.dispatch({ type: 'batch', label: 'prueba', commands }, options);
}

const snapshot = (project: Project) => JSON.parse(JSON.stringify(project)) as Project;

describe('cambiar el sonido de un canal', () => {
  it('veinte kicks seguidos: ni una nota tocada, y un solo deshacer', () => {
    vi.useFakeTimers();
    const { store, id, a, b } = programmed();
    const before = snapshot(store.project);
    for (let i = 1; i <= 20; i++) {
      const sound = { sampleId: `prueba-${i}`, name: `Kick de prueba ${i}` };
      dispatchValid(
        store,
        [{ type: 'registerSample', sample: ref(sound.sampleId, sound.name) }, ...swapSoundCommands(store.project, id, sound)],
        { label: 'Cambiar el sonido', mergeKey: `swap:${id}`, mergeWindowMs: 60_000 },
      );
      vi.advanceTimersByTime(4_000); // escuchar cada uno
    }
    const now = store.project.channels[id]!;
    expect(now.sampleId).toBe('prueba-20');
    expect(now.name).toBe('Kick de prueba 20');
    expect(store.project.patterns[a]!.notes).toEqual(before.patterns[a]!.notes);
    expect(store.project.patterns[b]!.notes).toEqual(before.patterns[b]!.notes);
    expect({ ...now, sampleId: 'kick-01', name: 'Kick Trap 01' }).toEqual(before.channels[id]);

    expect(store.history).toHaveLength(1);
    expect(store.undo()).toBe(true);
    expect(store.project.channels[id]).toEqual(before.channels[id]);
    expect(store.redo()).toBe(true);
    expect(store.project.channels[id]!.sampleId).toBe('prueba-20');
  });

  it('un cambio que pasa de la ventana es otra prueba, y otro deshacer', () => {
    vi.useFakeTimers();
    const { store, id } = programmed();
    const options = { mergeKey: `swap:${id}`, mergeWindowMs: 60_000 };
    dispatchValid(store, swapSoundCommands(store.project, id, { sampleId: 'x', name: 'X' }), options);
    vi.advanceTimersByTime(61_000);
    dispatchValid(store, swapSoundCommands(store.project, id, { sampleId: 'y', name: 'Y' }), options);
    expect(store.history).toHaveLength(2);
    store.undo();
    expect(store.project.channels[id]!.sampleId).toBe('x');
  });

  it('un nombre puesto a mano se queda', () => {
    const { store, id } = programmed('sampler', (c) => { c.name = 'Bombo'; });
    dispatchValid(store, swapSoundCommands(store.project, id, { sampleId: 'x', name: 'Kick 2' }));
    expect(store.project.channels[id]!.name).toBe('Bombo');
  });

  it('el recorte del sample viejo no vale para el nuevo; el resto de perillas, sí', () => {
    const { store, id } = programmed('sampler', (c) => {
      c.params = { ...defaultInstrumentParams('sampler'), start: 0.2, end: 0.7, pitch: -3, release: 0.4 };
    });
    const before = snapshot(store.project).channels[id]!;
    dispatchValid(store, swapSoundCommands(store.project, id, { sampleId: 'x', name: 'X' }));
    expect(store.project.channels[id]!.params).toEqual({ ...before.params, start: 0, end: 1 });
    store.undo();
    expect(store.project.channels[id]).toEqual(before);
  });

  it('un sinte pasa a sampler con sus notas, y la ráfaga entera vuelve al sinte', () => {
    const preset = NOVA_PRESETS[0]!;
    const { store, id, a } = programmed('nova', (c) => { c.novaPreset = preset.id; c.name = findNovaPreset(preset.id)!.name; });
    const before = snapshot(store.project);
    const options = { mergeKey: `swap:${id}`, mergeWindowMs: 60_000 };
    for (const sampleId of ['x', 'y']) {
      const sample = ref(sampleId, `Sonido ${sampleId}`);
      store.dispatch({ type: 'registerSample', sample }, { origin: 'otro' });
      dispatchValid(store, swapSoundCommands(store.project, id, { sampleId, name: sample.name }), options);
    }
    const now = store.project.channels[id]!;
    expect([now.kind, now.name, now.sampleId, now.novaPreset]).toEqual(['sampler', 'Sonido y', 'y', undefined]);
    expect(now.params).toEqual(defaultInstrumentParams('sampler'));
    expect(store.project.patterns[a]!.notes[id]).toHaveLength(5);
    store.undo();
    expect(store.project.channels[id]).toEqual(before.channels[id]);
  });

  it('una caja de ritmos pasa a sampler sin seguir la tecla: su bombo era Do3, no una altura', () => {
    const { store, id } = programmed('drums');
    dispatchValid(store, swapSoundCommands(store.project, id, { sampleId: 'x', name: 'X' }));
    expect(store.project.channels[id]!.params['keytrack']).toBe(0);
  });

  it('el canal de un plugin deja el plugin; un Slicer sigue siendo Slicer, sin los cortes del sample viejo', () => {
    const plugin = programmed('synth', (c) => { c.instrumentPluginId = 'mio'; c.params = { raro: 3 }; });
    dispatchValid(plugin.store, swapSoundCommands(plugin.store.project, plugin.id, { sampleId: 'x', name: 'X' }));
    expect(plugin.store.project.channels[plugin.id]).toMatchObject({ kind: 'sampler', params: defaultInstrumentParams('sampler') });
    expect(plugin.store.project.channels[plugin.id]!.instrumentPluginId).toBeUndefined();

    const slicer = programmed('slicer', (c) => { c.slicePoints = [0, 0.25, 0.5]; });
    dispatchValid(slicer.store, swapSoundCommands(slicer.store.project, slicer.id, { sampleId: 'x', name: 'X' }));
    expect(slicer.store.project.channels[slicer.id]).toMatchObject({ kind: 'slicer', sampleId: 'x' });
    expect(slicer.store.project.channels[slicer.id]!.slicePoints).toBeUndefined();
  });

  it('un instrumento con varias grabaciones trae sus zonas, y el siguiente se las lleva', () => {
    const { store, id } = programmed();
    const keymap = [createKeymapZone('p1', { keyRoot: 48 }), createKeymapZone('p2', { keyRoot: 60 })];
    dispatchValid(store, swapSoundCommands(store.project, id, { sampleId: 'p1', name: 'Piano', keymap }));
    expect(store.project.channels[id]!.keymap).toHaveLength(2);
    dispatchValid(store, swapSoundCommands(store.project, id, { sampleId: 'x', name: 'X' }));
    expect(store.project.channels[id]!.keymap).toBeUndefined();
  });

  it('un canal que ya no está no da comandos', () => {
    expect(swapSoundCommands(createEmptyProject('vacío'), 'no-existe', { sampleId: 'x', name: 'X' })).toEqual([]);
  });
});

describe('duplicar canal', () => {
  it('debajo del original, en su carpeta, con sus notas en todos los patrones e ids nuevos', () => {
    const { store, id, a, b } = programmed('sampler', (c) => {
      c.groupId = 'baterias';
      c.fx = [{ id: 'fx1', kind: 'eq', enabled: true, mix: 1, params: defaultEffectParams('eq') }, null, null, null];
    });
    const last = createChannel('synth', 1, 'Último');
    store.dispatch({ type: 'addChannel', channel: last });
    const slotId = store.project.channels[id]!.fx![0]!.id;
    store.dispatch({
      type: 'addLfos',
      lfos: [
        createLfo({ kind: 'channel', channelId: id, param: 'pitch' }),
        createLfo({ kind: 'channelMix', channelId: id, param: 'pan' }),
        createLfo({ kind: 'channelFx', channelId: id, slotIndex: 0, slotId, param: 'lowGain' }),
        createLfo({ kind: 'channelMix', channelId: last.id, param: 'pan' }),
      ],
    });
    const before = snapshot(store.project);

    const plan = duplicateChannelCommands(store.project, id, true)!;
    dispatchValid(store, plan.commands);
    const { project } = store;
    expect(project.channelOrder.map((c) => project.channels[c]!.name)).toEqual(['Kick Trap 01', 'Kick Trap 01 (copia)', 'Último']);
    const copy = project.channels[plan.channelId]!;
    const original = project.channels[id]!;
    expect({ ...copy, id, name: original.name, fx: null }).toEqual({ ...original, fx: null });
    expect(copy.fx![0]!.kind).toBe('eq');
    expect(copy.fx![0]!.id).not.toBe(slotId);

    for (const patternId of [a, b]) {
      const notes = project.patterns[patternId]!.notes;
      const bare = (list: Note[]) => list.map(({ id: _id, ...rest }) => rest);
      expect(bare(notes[copy.id]!)).toEqual(bare(notes[id]!));
    }
    const ids = [a, b].flatMap((p) => Object.values(project.patterns[p]!.notes).flat().map((n) => n.id));
    expect(new Set(ids).size).toBe(ids.length);

    const mine = Object.values(project.lfos).map((l) => l.target).filter((t) => 'channelId' in t && t.channelId === copy.id);
    expect(mine).toHaveLength(3);
    expect(mine).toContainEqual({ kind: 'channelFx', channelId: copy.id, slotIndex: 0, slotId: copy.fx![0]!.id, param: 'lowGain' });

    store.undo();
    expect(store.project).toEqual(before);
  });

  it('sin notas: el mismo canal, vacío', () => {
    const { store, id, a, b } = programmed();
    const plan = duplicateChannelCommands(store.project, id, false)!;
    dispatchValid(store, plan.commands);
    expect(store.project.channels[plan.channelId]!.sampleId).toBe('kick-01');
    for (const patternId of [a, b]) expect(store.project.patterns[patternId]!.notes[plan.channelId] ?? []).toEqual([]);
  });

  it('un canal que ya no está no se duplica', () => {
    expect(duplicateChannelCommands(createEmptyProject('vacío'), 'no-existe', true)).toBeNull();
  });
});
