/**
 * C-10: lo que se carga desde el Browser nace en su insert libre cuando
 * «Cada canal a su insert» está encendido, en el mismo paso de deshacer.
 * Con la preferencia apagada, o con una pista pedida, como siempre.
 */

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SoundEntry } from '@orbit/sound-library';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function rig(autoRoute: boolean) {
  vi.resetModules();
  vi.stubGlobal('window', {
    orbit: {
      library: { read: async () => new ArrayBuffer(8) },
      settings: { get: async () => ({}), set: async () => ({}) },
    },
  });
  vi.stubGlobal('navigator', {});
  vi.spyOn(globalThis.crypto.subtle, 'digest').mockImplementation(async () => new ArrayBuffer(20));
  const core = await import('@orbit/core');
  const app = await import('../src/state/app');
  const route = await import('../src/editors/mixer/auto-route');
  const sounds = await import('../src/browser/sound-actions');
  app.store.replaceProject(core.createEmptyProject('Auto'));
  vi.spyOn(app.engine, 'loadSample').mockResolvedValue({ duration: 2 } as never);
  route.useAutoRoute.setState({ enabled: autoRoute });
  const entry = (id: string): SoundEntry =>
    ({ id, name: id, file: `${id}.wav`, category: 'drums', tags: [], durationSec: 2 }) as SoundEntry;
  return { app, sounds, entry };
}

const newChannels = (app: Awaited<ReturnType<typeof rig>>['app']) =>
  app.store.project.channelOrder.map((id) => app.store.project.channels[id]!);

// La primera carga de la app, en frío, cuesta segundos: fuera del cronómetro de la primera prueba.
beforeAll(async () => {
  await import('../src/state/app');
  vi.resetModules();
});

describe('Browser → rack con «Cada canal a su insert» (C-10)', () => {
  it('encendido: cada canal nuevo a su pista libre, todo en un deshacer', async () => {
    const { app, sounds, entry } = await rig(true);
    const before = app.store.history.length;
    await sounds.addSamplerChannels([entry('kick'), entry('clap'), entry('hat')]);
    const tracks = newChannels(app).map((c) => c.mixerTrack);
    expect(tracks).toEqual([1, 2, 3]);
    expect(app.store.history.length).toBe(before + 1);
  });

  it('apagado: al Master como siempre', async () => {
    const { app, sounds, entry } = await rig(false);
    await sounds.addSamplerChannels([entry('kick'), entry('clap')]);
    expect(newChannels(app).map((c) => c.mixerTrack)).toEqual([0, 0]);
  });

  it('con una pista pedida (el puente de Claude), manda la pedida', async () => {
    const { app, sounds, entry } = await rig(true);
    await sounds.addSamplerChannels([entry('kick')], { mixerTrack: 5 });
    expect(newChannels(app).map((c) => c.mixerTrack)).toEqual([5]);
  });
});
