/**
 * `tune_to_song`: anunciada en `TOOLS`, validada en el executor y ejecutada por
 * el host que cablea la app (la misma operación que el botón «Afinar al tema»
 * del Editor de audio). Aquí el host es de mentira: lo que se prueba es la
 * puerta (qué se rechaza y con qué mensaje), qué le llega al host (origen
 * 'claude', tonalidad manual bien formada) y qué se le cuenta a Claude.
 */

import { describe, expect, it } from 'vitest';
import { ProjectStore, createEmptyProject, type Clip } from '@orbit/core';
import { TOOLS, ToolExecutor } from '../src';
import type { TuneHost, TuneVoiceReport, TuneVoiceRequest } from '../src/executor';

function setup(withHost = true) {
  const project = createEmptyProject();
  const store = new ProjectStore(project);
  const track = Object.values(store.project.playlistTracks)[0]!.id;
  store.dispatch({ type: 'registerSample', sample: { id: 's', name: 'Toma 1', path: 'qa:s', hash: 's', duration: 4 } });
  const clips: Clip[] = [
    { id: 'voz', kind: 'audio', playlistTrackId: track, start: 0, length: 8, muted: false, sampleId: 's' },
    { id: 'pat', kind: 'pattern', playlistTrackId: track, start: 8, length: 4, muted: false },
  ];
  store.dispatch({ type: 'addClips', clips });
  const calls: { clipId: string; request: TuneVoiceRequest; origin: string }[] = [];
  const report: TuneVoiceReport = {
    summary: 'Re menor · acordes Rem–Sib–Fa–Do por compás',
    keyLabel: 'Re menor',
    notes: [
      { start: 0.2, end: 0.8, detectedCents: 6230, targetKey: 62, bypass: false },
      { start: 1, end: 1.5, detectedCents: 6472, targetKey: 65, bypass: true },
    ],
    meanErrorBeforeCents: 29.4,
    meanErrorAfterCents: 1.6,
    synth: 'psola',
  };
  const host: TuneHost = {
    tuneVoice: async (clipId, request, opts) => {
      calls.push({ clipId, request, origin: opts.origin });
      return report;
    },
  };
  const executor = new ToolExecutor(store, undefined, undefined, undefined, undefined, undefined, undefined, withHost ? host : undefined);
  return { store, executor, calls };
}

describe('tune_to_song', () => {
  it('está anunciada con su esquema', () => {
    const tool = TOOLS.find((t) => t.name === 'tune_to_song');
    expect(tool).toBeDefined();
    expect(tool!.inputSchema.required).toEqual(['clipId']);
  });

  it('afina por el host con origen claude y cuenta qué cambió', async () => {
    const { executor, calls } = setup();
    const { text } = await executor.execute('tune_to_song', { clipId: 'voz', style: 'duro', strength: 0.9 });
    expect(calls).toEqual([{ clipId: 'voz', request: { style: 'duro', strength: 0.9 }, origin: 'claude' }]);
    expect(text).toContain('Afinada la voz «Toma 1» (clip voz) contra Re menor · acordes Rem–Sib–Fa–Do por compás.');
    expect(text).toContain('2 notas · error medio por nota 29 → 2 cents.');
    expect(text).toContain('D5+30¢ → D5');
    expect(text).toContain('sin corregir');
    expect(text).toMatch(/un solo paso de undo/);
  });

  it('una tonalidad forzada llega como manual; escala sin tónica se rechaza', async () => {
    const { executor, calls } = setup();
    await executor.execute('tune_to_song', { clipId: 'voz', key: 'D', scale: 'menor' });
    expect(calls[0]!.request.key).toEqual({ root: 2, scale: 'Menor natural', source: 'manual' });
    await expect(executor.execute('tune_to_song', { clipId: 'voz', scale: 'menor' })).rejects.toThrow(/necesita key/);
  });

  it('rechaza lo que no es una voz, estilos inventados y rangos imposibles', async () => {
    const { executor, calls } = setup();
    await expect(executor.execute('tune_to_song', { clipId: 'nada' })).rejects.toThrow(/No existe el clip/);
    await expect(executor.execute('tune_to_song', { clipId: '__proto__' })).rejects.toThrow(/No existe el clip/);
    await expect(executor.execute('tune_to_song', { clipId: 'pat' })).rejects.toThrow(/no es de audio/);
    await expect(executor.execute('tune_to_song', { clipId: 'voz', style: 'robot' })).rejects.toThrow(/style "robot"/);
    await expect(executor.execute('tune_to_song', { clipId: 'voz', strength: 2 })).rejects.toThrow(/fuera de rango/);
    expect(calls).toHaveLength(0);
  });

  it('sin la app (sin host) lo explica en vez de fallar a medias', async () => {
    const { executor } = setup(false);
    await expect(executor.execute('tune_to_song', { clipId: 'voz' })).rejects.toThrow(/Orbit Studio abierto/);
  });
});
