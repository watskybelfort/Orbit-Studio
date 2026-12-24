/**
 * PRO-07, de punta a punta por el bus: veinte kicks probados en un canal con sus
 * pasos puestos no tocan ni una nota, y se deshacen de una vez.
 */

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SoundEntry } from '@orbit/sound-library';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const KICKS = Array.from({ length: 21 }, (_, i) => `Kick ${String(i).padStart(2, '0')}`);

async function rig() {
  vi.resetModules();
  const read = vi.fn(async (_file: string) => new ArrayBuffer(8));
  vi.stubGlobal('window', {
    orbit: {
      library: { read, manifest: async () => null },
      pack: { list: async () => [] },
      folder: { read, scan: async (dir: string) => [...KICKS, 'Snare 01'].map((name) => ({ file: `${dir}/${name}.wav`, name })) },
      settings: { get: async () => ({ userFolders: ['C:/Sonidos'] }), set: async () => ({}) },
    },
  });
  vi.stubGlobal('navigator', {});
  vi.spyOn(globalThis.crypto.subtle, 'digest').mockImplementation(async () => new ArrayBuffer(20));
  const core = await import('@orbit/core');
  const app = await import('../src/state/app');
  const sounds = await import('../src/browser/sound-actions');
  const trial = await import('../src/browser/sound-trial');
  const library = await import('../src/browser/library-index');
  vi.spyOn(app.engine, 'init').mockResolvedValue(undefined as never);
  vi.spyOn(app.engine, 'loadSample').mockResolvedValue({ duration: 0.4 } as never);
  const preview = vi.spyOn(app.engine, 'previewNote').mockReturnValue(undefined);
  app.store.replaceProject(core.createEmptyProject('Veinte kicks'));
  await library.refreshLibraryIndex();
  const kick = (n: number): SoundEntry => library.userSoundEntry(`C:/Sonidos/${KICKS[n]}.wav`, KICKS[n]!);
  await sounds.addSamplerChannels([kick(0)]);
  const { store } = app;
  const channelId = store.project.channelOrder[0]!;
  const patternId = store.project.patternOrder[0]!;
  store.dispatch({
    type: 'addNotes',
    patternId,
    channelId,
    notes: [0, 0.75, 1.5, 2.5, 3.25].map((start) => ({ id: core.newId(), key: 60, start, duration: 0.25, velocity: 0.8, pan: 0, slide: false })),
  });
  return { core, app, store, sounds, trial, preview, kick, channelId, patternId, read };
}

/** Lo que aún estuviera leyéndose tiene tiempo de llegar, y de estropearlo. */
const settled = () => new Promise((done) => setTimeout(done, 60));

// La primera carga de la app, en frío, cuesta segundos: fuera del cronómetro de la primera prueba.
beforeAll(async () => {
  await import('../src/state/app');
  vi.resetModules();
});

describe('probar sonidos en un canal', () => {
  it('veinte seguidos: las notas, intactas; un solo deshacer vuelve al primero', async () => {
    const { store, trial, channelId, patternId } = await rig();
    const before = JSON.parse(JSON.stringify(store.project));
    const steps = store.history.length;
    for (let i = 1; i <= 20; i++) {
      expect(trial.stepSound(channelId, 1)).toBe(true);
      await vi.waitFor(() => expect(store.project.channels[channelId]!.name).toBe(KICKS[i]));
    }
    expect(store.project.patterns[patternId]!.notes).toEqual(before.patterns[patternId].notes);
    expect(store.history).toHaveLength(steps + 1);
    expect(store.history.at(-1)!.label).toContain('Kick 00');
    expect(store.undo()).toBe(true);
    expect(store.project.channels[channelId]).toEqual(before.channels[channelId]);
  });

  it('más deprisa de lo que se leen: manda la última pulsación, y cuenta todas', async () => {
    const { store, trial, channelId } = await rig();
    for (let i = 0; i < 7; i++) trial.stepSound(channelId, 1);
    trial.stepSound(channelId, -1);
    await vi.waitFor(() => expect(store.project.channels[channelId]!.name).toBe('Kick 06'));
    await settled();
    expect(store.project.channels[channelId]!.name).toBe('Kick 06');
    expect(store.history.at(-1)!.inverse).toBeDefined();
  });

  it('dar la vuelta no se cuela en las cajas de la misma carpeta', async () => {
    const { store, trial, channelId } = await rig();
    trial.stepSound(channelId, -1);
    await vi.waitFor(() => expect(store.project.channels[channelId]!.name).toBe('Kick 20'));
  });

  it('parado se oye al ponerlo; sonando ya se oye en el tema', async () => {
    const { app, trial, channelId, preview, store } = await rig();
    const { useUiStore } = await import('../src/state/ui');
    trial.stepSound(channelId, 1);
    await vi.waitFor(() => expect(preview).toHaveBeenCalledWith(0, 60, true));
    preview.mockClear();
    useUiStore.setState({ playing: true, playMode: 'pattern' });
    trial.stepSound(channelId, 1);
    await vi.waitFor(() => expect(store.project.channels[channelId]!.name).toBe('Kick 02'));
    await settled();
    expect(preview.mock.calls.filter(([, , on]) => on)).toEqual([]);
    expect(app.store).toBe(store);
  });

  it('los sonidos por los que se pasó de largo no se quedan en el proyecto', async () => {
    const { store, trial, sounds, channelId } = await rig();
    for (let i = 1; i <= 6; i++) {
      trial.stepSound(channelId, 1);
      await vi.waitFor(() => expect(store.project.channels[channelId]!.name).toBe(KICKS[i]));
    }
    expect(Object.keys(store.project.samples)).toHaveLength(7);
    sounds.collectSessionSamples();
    // Quedan el de antes, el primero de la ráfaga (los nombra el deshacer) y el puesto.
    expect(Object.values(store.project.samples).map((s) => s.name).sort()).toEqual(['Kick 00', 'Kick 01', 'Kick 06']);
    expect(store.undo()).toBe(true);
    expect(store.project.channels[channelId]!.name).toBe('Kick 00');
    expect(store.redo()).toBe(true);
    expect(store.project.channels[channelId]!.name).toBe('Kick 06');
  });

  it('un sonido que no está en la librería no tiene flechas', async () => {
    const { store, trial, channelId } = await rig();
    store.dispatch({ type: 'patchChannel', channelId, patch: { sampleId: 'recording:toma' } });
    expect(trial.stepSound(channelId, 1)).toBe(false);
  });
});

describe('soltar sonidos en el rack', () => {
  it('entre dos canales nace ahí, y en una carpeta, dentro de ella', async () => {
    const { store, sounds, kick, channelId } = await rig();
    await sounds.addSamplerChannels([kick(3)]);
    const names = () => store.project.channelOrder.map((id) => store.project.channels[id]!.name);
    await sounds.addSamplerChannels([kick(7), kick(8)], { at: { kind: 'row', channelId, before: false } });
    expect(names()).toEqual(['Kick 00', 'Kick 07', 'Kick 08', 'Kick 03']);

    store.dispatch({ type: 'addChannelGroup', group: { id: 'g', name: 'Drums', color: '#5aa9e6', collapsed: false } });
    store.dispatch({ type: 'patchChannel', channelId, patch: { groupId: 'g' } });
    await sounds.addSamplerChannels([kick(9)], { at: { kind: 'group', groupId: 'g' } });
    const born = Object.values(store.project.channels).find((c) => c.name === 'Kick 09')!;
    expect(born.groupId).toBe('g');
    expect(names()[1]).toBe('Kick 09');
  });
});
