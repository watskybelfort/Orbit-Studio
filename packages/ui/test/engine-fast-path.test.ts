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
  createEmptyProject,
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
});
