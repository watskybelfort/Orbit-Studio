/**
 * Camino ligero del store al motor (`state/engine-fast-path.ts`).
 *
 * Se prueba la decisión pura —qué cambio admite un mensaje directo y cuál pide
 * snapshot— y, contra un `ProjectStore` de verdad, el cableado que usa
 * `app.ts`: aviso sin comando → microtask → decisión. Lo que importa es el
 * lado seguro: en cualquier duda, snapshot. Y que el camino ligero, cuando se
 * toma, deja el kernel EXACTAMENTE como lo dejaría el snapshot.
 */

import { describe, expect, it } from 'vitest';
import {
  ProjectStore,
  applyCommand,
  createChannel,
  createEmptyProject,
  createLfo,
  defaultEffectParams,
  newId,
  type Command,
  type EffectSlot,
  type Project,
} from '@orbit/core';
import { KernelCore, MAX_BLOCK, compileProject } from '@orbit/engine';
import { decideSync, fastPathMessages, type SyncContext } from '../src/state/engine-fast-path';

function slot(kind: EffectSlot['kind'] = 'autotune'): EffectSlot {
  return { id: newId(), kind, enabled: true, mix: 1, params: defaultEffectParams(kind) };
}

function project(): Project {
  const p = createEmptyProject('Rápido');
  p.mixer[1]!.slots[0] = slot('distortion');
  p.mixer[1]!.inputSlots = [slot('autotune'), null, null, null];
  return p;
}

/** Dos canales sonando; el segundo, con un efecto propio. */
function withChannel(): { p: Project; channelId: string } {
  const p = project();
  for (const i of [0, 1]) {
    const channel = createChannel('synth', i, `Canal ${i + 1}`);
    channel.mixerTrack = i + 1;
    applyCommand(p, { type: 'addChannel', channel });
  }
  const channelId = p.channelOrder[1]!;
  applyCommand(p, { type: 'setChannelEffect', channelId, slotIndex: 0, slot: slot('distortion') });
  return { p, channelId };
}

/** Aplica `cmd` en un store y devuelve el proyecto resultante y el comando emitido. */
function applied(cmd: Command, base = project()): { p: Project; cmd: Command } {
  const store = new ProjectStore(base);
  let emitted: Command = cmd;
  store.subscribeCommands((c) => (emitted = c));
  store.dispatch(cmd);
  return { p: store.project, cmd: emitted };
}

describe('fastPathMessages: qué comandos van por el camino ligero', () => {
  it('setEffectParam → effectParam con el valor YA aplicado', () => {
    const { p, cmd } = applied({ type: 'setEffectParam', trackIndex: 1, slotIndex: 0, key: 'drive', value: 0.7 });
    expect(fastPathMessages(cmd, p)).toEqual([
      { type: 'effectParam', trackIndex: 1, slotIndex: 0, key: 'drive', value: 0.7 },
    ]);
  });

  it('patchEffect solo con enabled/mix → effectState', () => {
    const { p, cmd } = applied({ type: 'patchEffect', trackIndex: 1, slotIndex: 0, patch: { mix: 0.4 } });
    expect(fastPathMessages(cmd, p)).toEqual([
      { type: 'effectState', trackIndex: 1, slotIndex: 0, enabled: true, mix: 0.4 },
    ]);
  });

  it('patchEffect con sidechainSource → snapshot', () => {
    const { p, cmd } = applied({ type: 'patchEffect', trackIndex: 1, slotIndex: 0, patch: { sidechainSource: 2 } });
    expect(fastPathMessages(cmd, p)).toBeNull();
    const mixed = applied({ type: 'patchEffect', trackIndex: 1, slotIndex: 0, patch: { mix: 0.5, sidechainSource: 2 } });
    expect(fastPathMessages(mixed.cmd, mixed.p)).toBeNull();
  });

  it('setInputEffectParam → inputEffectParam', () => {
    const { p, cmd } = applied({ type: 'setInputEffectParam', trackIndex: 1, slotIndex: 0, key: 'speed', value: 60 });
    expect(fastPathMessages(cmd, p)).toEqual([
      { type: 'inputEffectParam', trackIndex: 1, slotIndex: 0, key: 'speed', value: 60 },
    ]);
  });

  it('patchInputEffect con params → inputEffectParams entero (copia) y con enabled → inputEffectState', () => {
    const params = { ...defaultEffectParams('autotune'), speed: 30 };
    const { p, cmd } = applied({
      type: 'patchInputEffect',
      trackIndex: 1,
      slotIndex: 0,
      patch: { params, enabled: false },
    });
    const msgs = fastPathMessages(cmd, p)!;
    expect(msgs).toEqual([
      { type: 'inputEffectParams', trackIndex: 1, slotIndex: 0, params },
      { type: 'inputEffectState', trackIndex: 1, slotIndex: 0, enabled: false, mix: 1 },
    ]);
    const sent = msgs[0] as { params: Record<string, number> };
    expect(sent.params).not.toBe(p.mixer[1]!.inputSlots![0]!.params);
  });

  it('patchInputEffect con midiSource → snapshot (hay que resolverlo al compilar)', () => {
    const { p, cmd } = applied({ type: 'patchInputEffect', trackIndex: 1, slotIndex: 0, patch: { midiSource: 'x' } });
    expect(fastPathMessages(cmd, p)).toBeNull();
  });

  it('un inverso con dropKey → snapshot (la clave desaparece del modelo)', () => {
    const store = new ProjectStore(project());
    let emitted: Command | null = null;
    store.subscribeCommands((c) => (emitted = c));
    store.dispatch({ type: 'setEffectParam', trackIndex: 1, slotIndex: 0, key: 'nueva', value: 1 });
    store.undo();
    expect(emitted).toMatchObject({ type: 'setEffectParam', dropKey: true });
    expect(fastPathMessages(emitted!, store.project)).toBeNull();
  });

  it('undo y redo de una perilla van por el camino ligero con el valor resultante', () => {
    const store = new ProjectStore(project());
    let emitted: Command | null = null;
    store.subscribeCommands((c) => (emitted = c));
    const before = store.project.mixer[1]!.slots[0]!.params['drive']!;
    store.dispatch({ type: 'setEffectParam', trackIndex: 1, slotIndex: 0, key: 'drive', value: 0.9 });
    store.undo();
    expect(fastPathMessages(emitted!, store.project)).toEqual([
      { type: 'effectParam', trackIndex: 1, slotIndex: 0, key: 'drive', value: before },
    ]);
    store.redo();
    expect(fastPathMessages(emitted!, store.project)).toEqual([
      { type: 'effectParam', trackIndex: 1, slotIndex: 0, key: 'drive', value: 0.9 },
    ]);
  });

  it('batch solo de perillas (la «Fuerza» del Autotune) → un mensaje por perilla', () => {
    const { p, cmd } = applied({
      type: 'batch',
      label: 'Fuerza',
      commands: [
        { type: 'setInputEffectParam', trackIndex: 1, slotIndex: 0, key: 'speed', value: 30 },
        { type: 'setInputEffectParam', trackIndex: 1, slotIndex: 0, key: 'flex', value: 0.1 },
      ],
    });
    expect(fastPathMessages(cmd, p)).toEqual([
      { type: 'inputEffectParam', trackIndex: 1, slotIndex: 0, key: 'speed', value: 30 },
      { type: 'inputEffectParam', trackIndex: 1, slotIndex: 0, key: 'flex', value: 0.1 },
    ]);
  });

  it('una perilla de un instrumento → channelParam; una macro de Prisma o con un LFO encima → snapshot', () => {
    const synth = createChannel('synth', 0, 'Synth');
    const prisma = createChannel('prisma', 1, 'Prisma');
    const project = createEmptyProject('Perillas');
    for (const c of [synth, prisma]) {
      project.channels[c.id] = c;
      project.channelOrder.push(c.id);
    }
    synth.params['cutoff'] = 900;
    const set = (channelId: string, key: string): Command => ({ type: 'setChannelParam', channelId, key, value: 1 });
    // El valor, del proyecto ya aplicado.
    expect(fastPathMessages(set(synth.id, 'cutoff'), project)).toEqual([{ type: 'channelParam', channelIndex: 0, key: 'cutoff', value: 900 }]);
    expect(fastPathMessages(set(prisma.id, 'cutoff'), project)).toHaveLength(1);
    expect(fastPathMessages(set(prisma.id, 'macro1'), project)).toBeNull();
    expect(fastPathMessages({ ...set(synth.id, 'cutoff'), dropKey: true } as Command, project)).toBeNull();
    expect(fastPathMessages(set('no-existe', 'cutoff'), project)).toBeNull();
    project.lfos = { l: { id: 'l', target: { kind: 'channel', channelId: synth.id, param: 'cutoff' }, shape: 'sine', rateBeats: 1, amount: 0.5, phase: 0, enabled: true } };
    expect(fastPathMessages(set(synth.id, 'cutoff'), project)).toBeNull();
    expect(fastPathMessages(set(synth.id, 'resonance'), project)).toHaveLength(1);
  });

  it('un efecto de un canal: su perilla y su estado, por el índice del canal', () => {
    const { p: base, channelId } = withChannel();
    const at = { channelId, slotIndex: 0 };
    const knob = applied({ type: 'setChannelEffectParam', ...at, key: 'drive', value: 0.7 }, base);
    expect(fastPathMessages(knob.cmd, knob.p)).toEqual([
      { type: 'channelEffectParam', channelIndex: 1, slotIndex: 0, key: 'drive', value: 0.7 },
    ]);
    const off = applied({ type: 'patchChannelEffect', ...at, patch: { enabled: false } }, knob.p);
    expect(fastPathMessages(off.cmd, off.p)).toEqual([
      { type: 'channelEffectState', channelIndex: 1, slotIndex: 0, enabled: false, mix: 1 },
    ]);
  });

  it('un efecto de un canal que hay que resolver al compilar, o que no existe → snapshot', () => {
    const { p: base, channelId } = withChannel();
    const side = applied({ type: 'patchChannelEffect', channelId, slotIndex: 0, patch: { mix: 0.5, sidechainSource: 2 } }, base);
    expect(fastPathMessages(side.cmd, side.p)).toBeNull();
    const knob = { type: 'setChannelEffectParam', channelId, slotIndex: 0, key: 'drive', value: 0.2 } as const;
    expect(fastPathMessages({ ...knob, dropKey: true }, base)).toBeNull();
    expect(fastPathMessages({ ...knob, slotIndex: 2 }, base)).toBeNull();
    expect(fastPathMessages({ ...knob, channelId: 'borrado' }, base)).toBeNull();
  });

  it('batch de un preajuste: todas las perillas y la mezcla, en un insert y en un canal', () => {
    const { p: base, channelId } = withChannel();
    const { p, cmd } = applied(
      {
        type: 'batch',
        label: 'Preajuste',
        commands: [
          { type: 'setEffectParam', trackIndex: 1, slotIndex: 0, key: 'drive', value: 0.6 },
          { type: 'patchEffect', trackIndex: 1, slotIndex: 0, patch: { mix: 0.8 } },
          { type: 'setChannelEffectParam', channelId, slotIndex: 0, key: 'drive', value: 0.3 },
          { type: 'patchChannelEffect', channelId, slotIndex: 0, patch: { mix: 0.4 } },
        ],
      },
      base,
    );
    expect(fastPathMessages(cmd, p)?.map((m) => m.type)).toEqual([
      'effectParam',
      'effectState',
      'channelEffectParam',
      'channelEffectState',
    ]);
  });

  it('batch con algo más que perillas, comandos estructurales y slots que no existen → snapshot', () => {
    const p = project();
    const knob: Command = { type: 'setEffectParam', trackIndex: 1, slotIndex: 0, key: 'drive', value: 0.2 };
    const mixed: Command = {
      type: 'batch',
      label: 'mixto',
      commands: [knob, { type: 'setEffect', trackIndex: 1, slotIndex: 1, slot: slot() }],
    };
    expect(fastPathMessages(mixed, p)).toBeNull();
    expect(fastPathMessages({ type: 'batch', label: 'vacío', commands: [] }, p)).toBeNull();
    expect(fastPathMessages({ type: 'setEffect', trackIndex: 1, slotIndex: 1, slot: slot() }, p)).toBeNull();
    expect(
      fastPathMessages({ type: 'setEffectParam', trackIndex: 1, slotIndex: 5, key: 'drive', value: 0.2 }, p),
    ).toBeNull();
    expect(
      fastPathMessages({ type: 'setInputEffectParam', trackIndex: 2, slotIndex: 0, key: 'speed', value: 1 }, p),
    ).toBeNull();
  });

  it('un insert con un LFO encima → snapshot (su base se calcula al compilar)', () => {
    const base = project();
    const id = newId();
    base.lfos[id] = {
      id,
      enabled: true,
      target: { kind: 'effect', trackIndex: 1, slotIndex: 0, param: 'drive' },
      shape: 'sine',
      rateBeats: 1,
      amount: 0.5,
      phase: 0,
    } as Project['lfos'][string];
    const { p, cmd } = applied({ type: 'setEffectParam', trackIndex: 1, slotIndex: 0, key: 'tone', value: 0.3 }, base);
    expect(fastPathMessages(cmd, p)).toBeNull();
  });

  it('un efecto de canal con un LFO encima → snapshot; con el LFO en otro hueco, no', () => {
    const { p: base, channelId } = withChannel();
    const lfo = { ...createLfo({ kind: 'channelFx', channelId, slotIndex: 0, param: 'drive' }), enabled: true };
    base.lfos[lfo.id] = lfo;
    const cmd: Command = { type: 'setChannelEffectParam', channelId, slotIndex: 0, key: 'tone', value: 0.3 };
    expect(fastPathMessages(cmd, applied(cmd, base).p)).toBeNull();
    base.lfos[lfo.id] = { ...lfo, target: { kind: 'channelFx', channelId, slotIndex: 1, param: 'drive' } };
    expect(fastPathMessages(cmd, applied(cmd, base).p)).toHaveLength(1);
  });
});

describe('decideSync: las guardas del cableado', () => {
  const cmd: Command = { type: 'setEffectParam', trackIndex: 1, slotIndex: 0, key: 'drive', value: 0.5 };
  const ok = (): SyncContext => ({
    version: 7,
    currentVersion: 7,
    lastCommand: { cmd, version: 7 },
    project: applied(cmd).p,
    syncedOnce: true,
    snapshotPending: false,
    frozen: false,
  });

  it('todo en orden → camino ligero', () => {
    expect(decideSync(ok()).kind).toBe('fast');
  });

  it.each([
    ['el kernel aún no tiene snapshot', { syncedOnce: false }],
    ['hay un snapshot en cola', { snapshotPending: true }],
    ['el motor está congelado', { frozen: true }],
    ['aviso sin comando', { lastCommand: null }],
    ['el comando es de otro aviso', { lastCommand: { cmd, version: 6 } }],
    ['pasó algo después del aviso', { currentVersion: 8 }],
  ] as const)('%s → snapshot', (_why, patch) => {
    expect(decideSync({ ...ok(), ...patch }).kind).toBe('snapshot');
  });
});

describe('cableado contra un store de verdad (el patrón de app.ts)', () => {
  /** Reproduce el cableado de `app.ts` y cuenta snapshots y mensajes. */
  function wire(store: ProjectStore) {
    const log = { snapshots: 0, fast: [] as string[] };
    let last: { cmd: Command; version: number } | null = null;
    let pending = false;
    store.subscribeCommands((c) => (last = { cmd: c, version: store.version }));
    store.subscribe(() => {
      const version = store.version;
      queueMicrotask(() => {
        const d = decideSync({
          version,
          currentVersion: store.version,
          lastCommand: last,
          project: store.project,
          syncedOnce: true,
          snapshotPending: pending,
          frozen: false,
        });
        if (d.kind === 'fast') log.fast.push(...d.messages.map((m) => m.type));
        else {
          log.snapshots++;
          pending = true;
        }
      });
    });
    return { log, flush: () => (pending = false) };
  }
  const tick = () => new Promise<void>((r) => setTimeout(r, 0));

  it('una perilla: ningún snapshot', async () => {
    const store = new ProjectStore(project());
    const { log } = wire(store);
    store.dispatch({ type: 'setEffectParam', trackIndex: 1, slotIndex: 0, key: 'drive', value: 0.3 });
    await tick();
    expect(log).toEqual({ snapshots: 0, fast: ['effectParam'] });
  });

  it('una perilla y un cambio estructural en el mismo tick: snapshot', async () => {
    const store = new ProjectStore(project());
    const { log } = wire(store);
    store.dispatch({ type: 'setEffectParam', trackIndex: 1, slotIndex: 0, key: 'drive', value: 0.3 });
    store.dispatch({ type: 'setEffect', trackIndex: 1, slotIndex: 1, slot: slot('reverb') });
    await tick();
    expect(log.fast).toEqual([]);
    expect(log.snapshots).toBeGreaterThan(0);
  });

  it('sustituir el proyecto (sin comando): snapshot', async () => {
    const store = new ProjectStore(project());
    const { log } = wire(store);
    store.dispatch({ type: 'setEffectParam', trackIndex: 1, slotIndex: 0, key: 'drive', value: 0.3 });
    await tick();
    store.replaceProject(project());
    await tick();
    expect(log.snapshots).toBe(1);
  });
});

describe('el camino ligero deja el kernel igual que el snapshot', () => {
  function render(core: KernelCore): Float32Array {
    const out = new Float32Array(MAX_BLOCK * 40);
    const l = new Float32Array(MAX_BLOCK);
    const r = new Float32Array(MAX_BLOCK);
    const voice = new Float32Array(MAX_BLOCK);
    for (let b = 0; b < 40; b++) {
      for (let i = 0; i < MAX_BLOCK; i++) voice[i] = 0.3 * Math.sin((2 * Math.PI * 233 * (b * MAX_BLOCK + i)) / 48000);
      core.process(l, r, MAX_BLOCK, voice, voice);
      out.set(l, b * MAX_BLOCK);
    }
    return out;
  }

  it.each<[string, Command]>([
    ['insert', { type: 'setEffectParam', trackIndex: 1, slotIndex: 0, key: 'drive', value: 0.8 }],
    ['insert (estado)', { type: 'patchEffect', trackIndex: 1, slotIndex: 0, patch: { mix: 0.3 } }],
    ['entrada', { type: 'setInputEffectParam', trackIndex: 1, slotIndex: 0, key: 'transpose', value: 3 }],
    [
      'entrada (params enteros)',
      {
        type: 'patchInputEffect',
        trackIndex: 1,
        slotIndex: 0,
        patch: { params: { ...defaultEffectParams('autotune'), formant: 4 }, mix: 0.7 },
      },
    ],
  ])('%s', (_name, cmd) => {
    const fresh = (): { store: ProjectStore; core: KernelCore } => {
      const store = new ProjectStore(project());
      const core = new KernelCore(48000);
      core.handleMessage({ type: 'snapshot', project: compileProject(store.project, { mode: 'song' }) });
      core.handleMessage({ type: 'setLiveInput', listening: true, monitor: true, trackIndex: 1, gain: 1 });
      return { store, core };
    };
    // Camino ligero.
    const a = fresh();
    let emitted: Command = cmd;
    a.store.subscribeCommands((c) => (emitted = c));
    a.store.dispatch(cmd);
    const msgs = fastPathMessages(emitted, a.store.project);
    expect(msgs).not.toBeNull();
    for (const m of msgs!) a.core.handleMessage(m);
    // Snapshot completo.
    const b = fresh();
    b.store.dispatch(cmd);
    b.core.handleMessage({ type: 'snapshot', project: compileProject(b.store.project, { mode: 'song' }) });
    const outA = render(a.core);
    const outB = render(b.core);
    expect(Array.from(outA)).toEqual(Array.from(outB));
    // Y no pasa en vacío: suena, y el cambio cambia el sonido.
    const untouched = render(fresh().core);
    expect(outA.some((v) => Math.abs(v) > 0.01)).toBe(true);
    expect(Array.from(outA)).not.toEqual(Array.from(untouched));
  });

  it.each<[string, (channelId: string) => Command]>([
    ['efecto de canal', (channelId) => ({ type: 'setChannelEffectParam', channelId, slotIndex: 0, key: 'drive', value: 0.8 })],
    ['efecto de canal (estado)', (channelId) => ({ type: 'patchChannelEffect', channelId, slotIndex: 0, patch: { mix: 0.3 } })],
  ])('%s', (_name, make) => {
    const { p: base, channelId } = withChannel();
    const patternId = base.patternOrder[0]!;
    applyCommand(base, {
      type: 'addNotes', patternId, channelId,
      notes: [{ id: newId(), start: 0, duration: 4, key: 60, velocity: 0.9, pan: 0, slide: false }],
    });
    const compile = (p: Project) => compileProject(p, { mode: 'pattern', patternId });
    const fresh = (): { store: ProjectStore; core: KernelCore } => {
      const store = new ProjectStore(structuredClone(base));
      const core = new KernelCore(48000);
      core.handleMessage({ type: 'snapshot', project: compile(store.project) });
      core.handleMessage({ type: 'play', fromBeat: 0 });
      return { store, core };
    };
    const a = fresh();
    const cmd = make(channelId);
    a.store.dispatch(cmd);
    for (const m of fastPathMessages(cmd, a.store.project)!) a.core.handleMessage(m);
    const b = fresh();
    b.store.dispatch(cmd);
    b.core.handleMessage({ type: 'snapshot', project: compile(b.store.project) });
    const outA = render(a.core);
    expect(Array.from(outA)).toEqual(Array.from(render(b.core)));
    expect(outA.some((v) => Math.abs(v) > 0.01)).toBe(true);
    expect(Array.from(outA)).not.toEqual(Array.from(render(fresh().core)));
  });
});
