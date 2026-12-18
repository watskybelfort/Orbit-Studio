/**
 * Tool `voice_over_beat` (auditoría 2026-12-17, puente, hallazgo 21): la regla
 * del producto —la voz siempre por encima del beat— por MCP, con el mismo
 * plan que el botón del mixer y en un solo paso de undo de Claude.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectStore, setLocale } from '@orbit/core';
import { ToolExecutor } from '../src/executor';
import { findTool } from '../src/tools';

afterEach(() => setLocale('es'));

async function scene() {
  const store = new ProjectStore();
  const executor = new ToolExecutor(store);
  await executor.execute('add_channel', { kind: 'drums', name: 'Kit', mixerTrack: 1 });
  await executor.execute('add_channel', { kind: 'sub808', name: '808', mixerTrack: 2 });
  await executor.execute('add_channel', { kind: 'vox', name: 'Adlibs', mixerTrack: 3 });
  return { store, executor };
}

describe('voice_over_beat', () => {
  it('está anunciada', () => {
    expect(findTool('voice_over_beat')).toBeTruthy();
  });

  it('agacha el beat con la voz en un paso de undo de Claude', async () => {
    const { store, executor } = await scene();
    const history = store.history.length;
    const { text } = await executor.execute('voice_over_beat', {});
    expect(text).toMatch(/Voz = mixer 3/);
    expect(store.history.length).toBe(history + 1);
    expect(store.history.at(-1)!.origin).toBe('claude');
    for (const i of [1, 2]) {
      const comp = store.project.mixer[i]!.slots.find((s) => s?.kind === 'compressor');
      expect(comp?.sidechainSource).toBe(3);
      expect(store.project.mixer[i]!.slots.some((s) => s?.kind === 'eq')).toBe(true);
    }
    expect(store.undo('claude')).toBe(true);
    expect(store.project.mixer[1]!.slots.every((s) => s === null)).toBe(true);
  });

  it('es idempotente y responde en español aunque la UI esté en inglés', async () => {
    const { executor } = await scene();
    await executor.execute('voice_over_beat', {});
    setLocale('en');
    await expect(executor.execute('voice_over_beat', {})).rejects.toThrow(/ya se agacha con la voz/);
  });

  it('respeta las pistas forzadas y valida los índices', async () => {
    const { store, executor } = await scene();
    await executor.execute('voice_over_beat', { voiceTrack: 3, beatTracks: [2] });
    expect(store.project.mixer[1]!.slots.every((s) => s === null)).toBe(true);
    expect(store.project.mixer[2]!.slots.some((s) => s?.kind === 'compressor')).toBe(true);
    await expect(executor.execute('voice_over_beat', { voiceTrack: 0 })).rejects.toThrow(/master/);
    await expect(executor.execute('voice_over_beat', { beatTracks: [999] })).rejects.toThrow(/fuera de rango/);
  });

  it('sin voz lo dice', async () => {
    const store = new ProjectStore();
    const executor = new ToolExecutor(store);
    await executor.execute('add_channel', { kind: 'drums', name: 'Kit', mixerTrack: 1 });
    await expect(executor.execute('voice_over_beat', {})).rejects.toThrow(/No encuentro la pista de la voz/);
  });
});
