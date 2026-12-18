/**
 * La librería de Claude lee el disco UNA vez por `load_sample`, no dos
 * (auditoría 2026-12-17, puente, hallazgo 17): `list()` resuelve los nombres y
 * `load(ids)` reutiliza esa lectura en vez de repetir el IPC del manifest de
 * fábrica, la carpeta de packs y el manifest de cada pack.
 */
import { describe, expect, it, vi } from 'vitest';
import { ProjectStore } from '@orbit/core';
import { ToolExecutor } from '@orbit/claude-bridge';
import type { SoundEntry } from '@orbit/sound-library';

const manifest = (pack: string, ids: string[]) =>
  JSON.stringify({
    version: '1.0.0',
    pack,
    generatedWith: 'test',
    entries: ids.map((id) => ({
      id, name: id.toUpperCase(), category: 'drums', file: `${id}.wav`, tags: [], durationSec: 0.5,
    })),
  });

function fakeApi() {
  const api = {
    library: { manifest: vi.fn(async () => manifest('Fábrica', ['kick', 'snare'])), read: vi.fn() },
    pack: {
      list: vi.fn(async () => [{ slug: 'hats', manifest: manifest('Hats', ['hats/hat-01']) }]),
      save: vi.fn(), read: vi.fn(), remove: vi.fn(),
    },
  };
  return api;
}

describe('makeClaudeLibrary', () => {
  it('load_sample lee la librería una sola vez y respeta el orden pedido', async () => {
    const { makeClaudeLibrary } = await import('../src/state/claude');
    const api = fakeApi();
    const added: SoundEntry[][] = [];
    const library = makeClaudeLibrary(api as never, async (entries) => { added.push([...entries]); });
    const executor = new ToolExecutor(new ProjectStore(), undefined, undefined, undefined, library);
    await executor.execute('load_sample', { sonidos: ['pack:hats/hat-01', 'KICK'] }).catch(() => undefined);
    expect(api.library.manifest).toHaveBeenCalledTimes(1);
    expect(api.pack.list).toHaveBeenCalledTimes(1);
    expect(added[0]!.map((e) => e.id)).toEqual(['pack:hats/hat-01', 'kick']);
  });

  it('cada list() vuelve a leer (un pack borrado no sigue ofreciéndose)', async () => {
    const { makeClaudeLibrary } = await import('../src/state/claude');
    const api = fakeApi();
    const library = makeClaudeLibrary(api as never, async () => undefined);
    expect((await library.list()).map((s) => s.id)).toContain('pack:hats/hat-01');
    api.pack.list.mockResolvedValueOnce([]);
    expect((await library.list()).map((s) => s.id)).not.toContain('pack:hats/hat-01');
  });

  it('load de un id que no salió en la última lectura relee antes de rendirse', async () => {
    const { makeClaudeLibrary } = await import('../src/state/claude');
    const api = fakeApi();
    const added: SoundEntry[][] = [];
    const library = makeClaudeLibrary(api as never, async (entries) => { added.push([...entries]); });
    await library.load(['snare'], {});
    expect(api.library.manifest).toHaveBeenCalledTimes(1);
    expect(added[0]!.map((e) => e.id)).toEqual(['snare']);
  });

  it('pasa a addSamplerChannels las opciones del puente (origen, etiqueta y mixerTrack en el mismo paso)', async () => {
    // Es lo que hace innecesaria la vieja «red de seguridad» de load_sample,
    // que reenrutaba en un segundo dispatch por si el renderer no las leía.
    const { makeClaudeLibrary } = await import('../src/state/claude');
    const seen: unknown[] = [];
    const library = makeClaudeLibrary(fakeApi() as never, async (_entries, opts) => { seen.push(opts); });
    await library.load(['kick'], { mixerTrack: 3, origin: 'claude', label: 'Cargar' });
    expect(seen).toEqual([{ mixerTrack: 3, origin: 'claude', label: 'Cargar' }]);
  });
});
