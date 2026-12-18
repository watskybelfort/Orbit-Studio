/**
 * El fader y el panorama por el camino ligero (`state/engine-fast-path.ts`,
 * v3.23): el fader del Mixer llegaba al motor por snapshot, con 40–120 ms de
 * retardo. `patchMixerTrack` de volumen/pan/anchura/EQ va como `mixerParam` y
 * `patchChannel` de volumen/pan como `channelMix`; todo lo demás, snapshot.
 */

import { describe, expect, it } from 'vitest';
import { ProjectStore, createChannel, createEmptyProject, newId, type Command, type Project } from '@orbit/core';
import { KernelCore, MAX_BLOCK, compileProject } from '@orbit/engine';
import { decideSync, fastPathMessages } from '../src/state/engine-fast-path';

function base(): Project {
  const p = createEmptyProject('Fader');
  const kick = createChannel('drums', 0, 'Kick');
  const hat = createChannel('drums', 1, 'Hat');
  p.channels[kick.id] = kick;
  p.channels[hat.id] = hat;
  p.channelOrder.push(kick.id, hat.id);
  return p;
}

function applied(cmd: Command, p = base()): { p: Project; cmd: Command } {
  const store = new ProjectStore(p);
  let emitted: Command = cmd;
  store.subscribeCommands((c) => (emitted = c));
  store.dispatch(cmd);
  return { p: store.project, cmd: emitted };
}

describe('pistas del Mixer', () => {
  it('volumen → mixerParam con el valor ya aplicado', () => {
    const { p, cmd } = applied({ type: 'patchMixerTrack', trackIndex: 2, patch: { volume: 0.42 } });
    expect(fastPathMessages(cmd, p)).toEqual([{ type: 'mixerParam', trackIndex: 2, key: 'volume', value: 0.42 }]);
  });

  it('volumen y pan a la vez → dos mensajes', () => {
    const { p, cmd } = applied({ type: 'patchMixerTrack', trackIndex: 0, patch: { volume: 0.9, pan: -0.3 } });
    expect(fastPathMessages(cmd, p)).toEqual([
      { type: 'mixerParam', trackIndex: 0, key: 'volume', value: 0.9 },
      { type: 'mixerParam', trackIndex: 0, key: 'pan', value: -0.3 },
    ]);
  });

  it.each<[string, Command]>([
    ['mute', { type: 'patchMixerTrack', trackIndex: 2, patch: { mute: true } }],
    ['nombre', { type: 'patchMixerTrack', trackIndex: 2, patch: { name: 'Bombo' } }],
    ['volumen + nombre', { type: 'patchMixerTrack', trackIndex: 2, patch: { volume: 0.5, name: 'Bombo' } }],
    ['pista que no existe', { type: 'patchMixerTrack', trackIndex: 999, patch: { volume: 0.5 } }],
  ])('%s → snapshot', (_n, cmd) => {
    const p = base();
    expect(fastPathMessages(cmd, p)).toBeNull();
  });

  it('con un LFO sobre ese volumen → snapshot; sobre otro parámetro, no', () => {
    const p = base();
    const id = newId();
    (p as { lfos?: Record<string, unknown> }).lfos = {
      [id]: { id, enabled: true, target: { kind: 'mixer', trackIndex: 2, param: 'volume' } },
    };
    expect(fastPathMessages({ type: 'patchMixerTrack', trackIndex: 2, patch: { volume: 0.3 } }, p)).toBeNull();
    expect(fastPathMessages({ type: 'patchMixerTrack', trackIndex: 2, patch: { pan: 0.3 } }, p)).not.toBeNull();
  });
});

describe('canales del rack', () => {
  it('volumen → channelMix por su índice en channelOrder, con audible', () => {
    const p0 = base();
    const hatId = p0.channelOrder[1]!;
    const { p, cmd } = applied({ type: 'patchChannel', channelId: hatId, patch: { volume: 0.6 } }, p0);
    expect(fastPathMessages(cmd, p)).toEqual([
      { type: 'channelMix', channelIndex: 1, volume: 0.6, pan: p.channels[hatId]!.pan, audible: true },
    ]);
  });

  it('audible se resuelve como al compilar: con otro canal en solo, este está mudo', () => {
    const p0 = base();
    const [kickId, hatId] = p0.channelOrder as [string, string];
    p0.channels[kickId]!.solo = true;
    const { p, cmd } = applied({ type: 'patchChannel', channelId: hatId, patch: { pan: 0.5 } }, p0);
    const [msg] = fastPathMessages(cmd, p)!;
    expect(msg).toMatchObject({ type: 'channelMix', channelIndex: 1, pan: 0.5, audible: false });
    const compiled = compileProject(p, { mode: 'song' });
    expect(compiled.channels[1]!.audible).toBe(false);
  });

  it.each<[string, Partial<Record<string, unknown>>]>([
    ['mute', { mute: true }],
    ['canal de mixer', { mixerTrack: 3 }],
    ['bend', { bend: 2 }],
    ['nombre', { name: 'Otro' }],
  ])('%s → snapshot', (_n, patch) => {
    const p = base();
    expect(fastPathMessages({ type: 'patchChannel', channelId: p.channelOrder[0]!, patch } as Command, p)).toBeNull();
  });

  it('decideSync lo toma solo si es el último comando y no hay snapshot en cola', () => {
    const { p, cmd } = applied({ type: 'patchMixerTrack', trackIndex: 1, patch: { volume: 0.5 } });
    const ctx = { version: 3, currentVersion: 3, lastCommand: { cmd, version: 3 }, project: p, syncedOnce: true, snapshotPending: false, frozen: false };
    expect(decideSync(ctx).kind).toBe('fast');
    expect(decideSync({ ...ctx, snapshotPending: true }).kind).toBe('snapshot');
  });
});

describe('el fader por el camino ligero suena igual que con snapshot', () => {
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
    ['volumen de pista', { type: 'patchMixerTrack', trackIndex: 1, patch: { volume: 0.4 } }],
    ['pan de pista', { type: 'patchMixerTrack', trackIndex: 1, patch: { pan: -0.7 } }],
    ['volumen del master', { type: 'patchMixerTrack', trackIndex: 0, patch: { volume: 0.5 } }],
  ])('%s', (_n, cmd) => {
    const fresh = () => {
      const store = new ProjectStore(base());
      const core = new KernelCore(48000);
      core.handleMessage({ type: 'snapshot', project: compileProject(store.project, { mode: 'song' }) });
      core.handleMessage({ type: 'setLiveInput', listening: true, monitor: true, trackIndex: 1, gain: 1 });
      return { store, core };
    };
    const a = fresh();
    let emitted: Command = cmd;
    a.store.subscribeCommands((c) => (emitted = c));
    a.store.dispatch(cmd);
    const msgs = fastPathMessages(emitted, a.store.project);
    expect(msgs).not.toBeNull();
    for (const m of msgs!) a.core.handleMessage(m);
    const b = fresh();
    b.store.dispatch(cmd);
    b.core.handleMessage({ type: 'snapshot', project: compileProject(b.store.project, { mode: 'song' }) });
    const outA = render(a.core);
    const outB = render(b.core);
    expect(Array.from(outA)).toEqual(Array.from(outB));
    const untouched = render(fresh().core);
    expect(outA.some((v) => Math.abs(v) > 0.01)).toBe(true);
    expect(Array.from(outA)).not.toEqual(Array.from(untouched));
  });
});
