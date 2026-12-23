/**
 * Una curva, un LFO o un mando MIDI apuntan a un EFECTO, no a un hueco (PLG-06).
 * Se mira lo que se nota: qué efecto se lee y se escribe a través del destino
 * después de mover, quitar o cambiar efectos.
 */
import { describe, expect, it } from 'vitest';
import {
  createEmptyProject, createLfo, defaultEffectParams, describeParamRef, liveRef, paramRefCommand, paramRefKey, paramRefNorm,
  parseProject, ProjectStore, resolveSlot, serializeProject,
  type Command, type EffectSlot, type ParamRef, type Project,
} from '../src';

const slot = (id: string, kind: EffectSlot['kind'], params: Record<string, number> = {}): EffectSlot => ({
  id, kind, enabled: true, mix: 1, params: { ...defaultEffectParams(kind), ...params },
});

/** Pista 1: EQ, compresor y reverb. Canal «voz», con un delay. */
function rig() {
  const project = createEmptyProject('Tema');
  project.channels['voz'] = {
    id: 'voz', name: 'Voz', kind: 'synth', color: 'red', volume: 0.8, pan: 0, mute: false, solo: false, mixerTrack: 1,
    params: {}, fx: [slot('delay', 'delay'), null, null, null],
  };
  project.channelOrder.push('voz');
  project.mixer[1]!.slots[0] = slot('eq', 'eq');
  project.mixer[1]!.slots[1] = slot('comp', 'compressor');
  project.mixer[1]!.slots[2] = slot('reverb', 'reverb', { size: 0.9 });
  return new ProjectStore(project);
}

const insert = (slotIndex: number, slotId?: string, param = 'size') =>
  ({ kind: 'effect', trackIndex: 1, slotIndex, ...(slotId ? { slotId } : null), param }) satisfies ParamRef;

/** Mover como lo hace hoy un lote: quitar de aquí y poner allí, con el mismo id. */
const move = (project: Project, from: number, to: number): Command => ({
  type: 'batch', commands: [
    { type: 'setEffect', trackIndex: 1, slotIndex: from, slot: null },
    { type: 'setEffect', trackIndex: 1, slotIndex: to, slot: structuredClone(project.mixer[1]!.slots[from]!) },
  ],
});

/** Lo que mueve de verdad un destino: escribe por él y mira qué efecto cambió. */
function writes(store: ProjectStore, ref: ParamRef): string | null {
  const command = paramRefCommand(ref, 0.25, store.project);
  if (!command) return null;
  const all = (p: Project) => [...p.mixer.flatMap((t) => [...t.slots, ...(t.inputSlots ?? [])]), ...Object.values(p.channels).flatMap((c) => c.fx ?? [])];
  const before = new Map(all(store.project).flatMap((s) => (s ? [[s.id, JSON.stringify(s)] as const] : [])));
  store.dispatch(command);
  const changed = all(store.project).filter((s) => s && before.get(s.id) !== JSON.stringify(s)).map((s) => s!.id);
  store.undo();
  return changed.join();
}

describe('a qué efecto apunta un destino', () => {
  it('sin id, al hueco de siempre', () => {
    const store = rig();
    expect(writes(store, insert(2))).toBe('reverb');
    expect(resolveSlot(insert(2), store.project)).toMatchObject({ chain: 'insert', trackIndex: 1, slotIndex: 2 });
    expect(resolveSlot(insert(7), store.project)).toBeNull();
  });

  it('con id, lo sigue de hueco, de pista y a un canal', () => {
    const store = rig();
    const ref = insert(2, 'reverb');
    const size = paramRefNorm(ref, store.project);
    for (const place of [
      { type: 'setEffect', trackIndex: 1, slotIndex: 5 },
      { type: 'setEffect', trackIndex: 4, slotIndex: 0 },
      { type: 'setChannelEffect', channelId: 'voz', slotIndex: 3 },
    ] as const) {
      const fresh = rig();
      const reverb = structuredClone(fresh.project.mixer[1]!.slots[2]!);
      fresh.dispatch({ type: 'setEffect', trackIndex: 1, slotIndex: 2, slot: slot('otro', 'convolver') });
      fresh.dispatch({ ...place, slot: reverb } as Command);
      expect(paramRefNorm(ref, fresh.project)).toBe(size);
      expect(writes(fresh, ref)).toBe('reverb');
      expect(describeParamRef(ref, fresh.project)).toBe(describeParamRef(liveRef(ref, fresh.project)!, fresh.project));
    }
  });

  it('quitado o cambiado por otro, no mueve nada; no salta al que ocupa su hueco', () => {
    const store = rig();
    const ref = insert(2, 'reverb');
    store.dispatch({ type: 'setEffect', trackIndex: 1, slotIndex: 2, slot: slot('nueva', 'reverb') });
    expect(resolveSlot(ref, store.project)).toBeNull();
    expect(liveRef(ref, store.project)).toBeNull();
    expect(paramRefNorm(ref, store.project)).toBeNull();
    expect(paramRefCommand(ref, 0.5, store.project)).toBeNull();
    expect(describeParamRef(ref, store.project)).toContain('efecto quitado');
    store.undo();
    expect(writes(store, ref)).toBe('reverb');
  });

  it('en la entrada queda en espera: se sabe cuál es, pero no se automatiza', () => {
    const store = rig();
    const ref = insert(2, 'reverb');
    store.dispatch({ type: 'moveEffectToInput', trackIndex: 1, slotIndex: 2 });
    expect(resolveSlot(ref, store.project)).toMatchObject({ chain: 'input', slotIndex: 0 });
    expect(liveRef(ref, store.project)).toBeNull();
    expect(paramRefNorm(ref, store.project)).toBeNull();
    store.dispatch({ type: 'moveInputToEffect', trackIndex: 1, slotIndex: 0 });
    expect(writes(store, ref)).toBe('reverb');
  });

  it('dos maneras de decir el mismo destino dan la misma clave', () => {
    const store = rig();
    expect(paramRefKey(insert(2), store.project)).toBe(paramRefKey(insert(2, 'reverb'), store.project));
    const before = paramRefKey(insert(2, 'reverb'), store.project);
    store.dispatch(move(store.project, 2, 6));
    expect(paramRefKey(insert(2, 'reverb'), store.project)).toBe(before);
    expect(paramRefKey(insert(6), store.project)).toBe(before);
    expect(paramRefKey(insert(1), store.project)).not.toBe(before);
  });
});

describe('mover y quitar fijan antes las referencias que van sin id', () => {
  /** Una curva y un LFO de un cliente viejo o de Claude, solo con número: entran por la sala. */
  function old() {
    const store = rig();
    const remote = { origin: 'remote:otro' };
    const track = Object.values(store.project.playlistTracks)[0]!;
    store.dispatch({ type: 'addClips', clips: [{
      id: 'curva', kind: 'automation', playlistTrackId: track.id, start: 0, length: 4, muted: false,
      target: insert(2), points: [{ id: 'p', time: 0, value: 0.5, tension: 0 }],
    }] }, remote);
    store.dispatch({ type: 'addLfos', lfos: [{ ...createLfo(insert(2)), id: 'lfo' }] }, remote);
    return store;
  }
  const targets = (store: ProjectStore) => [store.project.clips['curva']!.target!, store.project.lfos['lfo']!.target];

  it('mover: la curva y el LFO se van con su efecto, y Deshacer lo deja idéntico', () => {
    const store = old();
    const before = serializeProject(store.project);
    const steps = store.history.length;
    store.dispatch(move(store.project, 2, 6));
    expect(store.history.length).toBe(steps + 1);
    for (const target of targets(store)) {
      // Con su id, y el número de ahora: así una versión vieja también acierta.
      expect(target).toEqual(insert(6, 'reverb'));
      expect(writes(store, target)).toBe('reverb');
    }
    const after = serializeProject(store.project);
    store.undo();
    expect(serializeProject(store.project)).toBe(before);
    store.redo();
    expect(serializeProject(store.project)).toBe(after);
  });

  it('quitar y poner otro en ese hueco: la curva espera al suyo, no se engancha al nuevo', () => {
    const store = old();
    const before = serializeProject(store.project);
    store.dispatch({ type: 'setEffect', trackIndex: 1, slotIndex: 2, slot: null });
    store.dispatch({ type: 'setEffect', trackIndex: 1, slotIndex: 2, slot: slot('nueva', 'reverb') });
    for (const target of targets(store)) expect(writes(store, target)).toBeNull();
    store.undo();
    store.undo();
    expect(serializeProject(store.project)).toBe(before);
    for (const target of targets(store)) expect(writes(store, target)).toBe('reverb');
  });

  it('lo que se crea aquí sin id sale ya con él, aunque el efecto nazca en el mismo lote', () => {
    const store = rig();
    store.dispatch({ type: 'batch', commands: [
      { type: 'setEffect', trackIndex: 3, slotIndex: 4, slot: slot('coro', 'chorus') },
      { type: 'addLfos', lfos: [{ ...createLfo({ kind: 'effect', trackIndex: 3, slotIndex: 4, param: 'rate' }), id: 'lfo' }] },
    ] });
    expect(store.project.lfos['lfo']!.target).toMatchObject({ slotId: 'coro' });
    expect(store.history).toHaveLength(1);
  });

  it('un giro de perilla no arrastra nada de esto', () => {
    const store = old();
    store.dispatch({ type: 'setEffectParam', trackIndex: 1, slotIndex: 2, key: 'size', value: 0.3 });
    expect(targets(store)[0]).toEqual(insert(2));
    expect(store.history.at(-1)!.command.type).toBe('setEffectParam');
  });

  it('lo que llega de la sala se aplica tal cual: fijarlo aquí separaría las dos copias', () => {
    const store = old();
    store.dispatch({ type: 'setEffect', trackIndex: 1, slotIndex: 2, slot: null }, { origin: 'remote:otro' });
    expect(targets(store)[0]).toEqual(insert(2));
  });
});

describe('al abrir y al guardar', () => {
  /** Un `.orbit` de la v3.24: curvas y LFO solo con número, y sin marcas. */
  function v324(): Record<string, unknown> {
    const project = rig().project;
    project.lfos['lfo'] = { ...createLfo(insert(2)), id: 'lfo' };
    project.lfos['canal'] = { ...createLfo({ kind: 'channelFx', channelId: 'voz', slotIndex: 0, param: 'feedback' }), id: 'canal' };
    project.lfos['vacio'] = { ...createLfo(insert(8)), id: 'vacio' };
    const { migrations: _, ...rest } = project;
    return rest;
  }

  it('abrir uno viejo pone a cada destino el id del efecto que hoy ocupa el hueco', () => {
    const project = parseProject(JSON.stringify(v324()));
    expect(project.lfos['lfo']!.target).toEqual(insert(2, 'reverb'));
    expect(project.lfos['canal']!.target).toMatchObject({ slotId: 'delay' });
    expect(project.lfos['vacio']!.target).toEqual(insert(8));
    expect(project.migrations).toContain('slot-ids');
  });

  it('guardar deja el número al día, para que una versión vieja acierte, sin tocar el proyecto', () => {
    const store = rig();
    store.dispatch({ type: 'addLfos', lfos: [{ ...createLfo(insert(2, 'reverb')), id: 'lfo' }] });
    // Lo mueve un cliente viejo: solo sabe de huecos y no arregla los números.
    store.dispatch(move(store.project, 2, 0), { origin: 'remote:otro' });
    const saved = JSON.parse(serializeProject(store.project)) as Project;
    expect(saved.lfos['lfo']!.target).toEqual(insert(0, 'reverb'));
    expect(store.project.lfos['lfo']!.target).toEqual(insert(2, 'reverb'));
  });
});
