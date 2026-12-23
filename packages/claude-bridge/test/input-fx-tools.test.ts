/**
 * Efectos de entrada y tomas impresas (v3.20) desde Claude: las tools leen y
 * ponen la cadena de ENTRADA, la mueven de/a inserts y conmutan entre la toma
 * cruda y la impresa, siempre por el bus (un paso de undo de Claude). Y el
 * asesor de mezcla y «voz por encima del beat» ven esa cadena.
 */

import { describe, expect, it } from 'vitest';
import { createEmptyProject, defaultEffectParams, ProjectStore, type Clip, type EffectSlot, type Project } from '@orbit/core';
import type { MixAnalysis } from '@orbit/engine';
import { TOOLS, ToolExecutor, adviseMix, findVoiceTrack, STREAMING_LUFS } from '../src';

function setup(project?: Project) {
  const store = new ProjectStore(project ?? createEmptyProject());
  const executor = new ToolExecutor(store);
  return { store, executor };
}

const autotune = (id: string): EffectSlot => ({
  id, kind: 'autotune', enabled: true, mix: 1, params: defaultEffectParams('autotune'),
});

describe('tools anunciadas', () => {
  it('move_effect y use_take existen; add/set/remove_effect aceptan chain', () => {
    const names = TOOLS.map((t) => t.name);
    expect(names).toContain('move_effect');
    expect(names).toContain('use_take');
    for (const name of ['add_effect', 'set_effect', 'remove_effect']) {
      const tool = TOOLS.find((t) => t.name === name)!;
      expect(Object.keys(tool.inputSchema.properties ?? {})).toContain('chain');
    }
  });
});

describe('efectos de entrada por las tools', () => {
  it('add_effect con chain=input pone el efecto en la entrada (0..3) y un undo lo quita', async () => {
    const { store, executor } = setup();
    const { text } = await executor.execute('add_effect', { trackIndex: 2, slotIndex: 1, kind: 'autotune', chain: 'input' });
    expect(text).toMatch(/ENTRADA/);
    expect(store.project.mixer[2]!.inputSlots![1]?.kind).toBe('autotune');
    expect(store.project.mixer[2]!.slots.every((s) => s === null)).toBe(true);
    await expect(executor.execute('add_effect', { trackIndex: 2, slotIndex: 4, kind: 'eq', chain: 'input' })).rejects.toThrow(/0\.\.3/);
    await expect(executor.execute('add_effect', { trackIndex: 2, slotIndex: 1, kind: 'eq', chain: 'input' })).rejects.toThrow(/ya tiene/);
    await expect(executor.execute('add_effect', { trackIndex: 2, slotIndex: 0, kind: 'eq', chain: 'loquesea' })).rejects.toThrow(/chain/);
    await executor.execute('undo', {});
    expect('inputSlots' in store.project.mixer[2]!).toBe(false);
  });

  it('set_effect y remove_effect sobre la entrada; midiSource por nombre de canal y quitarlo con null', async () => {
    const { store, executor } = setup();
    await executor.execute('add_channel', { kind: 'synth', name: 'Acordes' });
    const channelId = store.project.channelOrder[store.project.channelOrder.length - 1]!;
    await executor.execute('add_effect', { trackIndex: 2, slotIndex: 0, kind: 'autotune', chain: 'input' });
    await executor.execute('set_effect', {
      trackIndex: 2, slotIndex: 0, chain: 'input', params: { speed: 0 }, mix: 0.8, midiSource: 'Acordes',
    });
    const slot = store.project.mixer[2]!.inputSlots![0]!;
    expect(slot.params['speed']).toBe(0);
    expect(slot.mix).toBeCloseTo(0.8);
    expect(slot.midiSource).toBe(channelId);
    await executor.execute('set_effect', { trackIndex: 2, slotIndex: 0, chain: 'input', midiSource: null });
    expect('midiSource' in store.project.mixer[2]!.inputSlots![0]!).toBe(false);
    // midiSource solo para el autotune.
    await executor.execute('add_effect', { trackIndex: 2, slotIndex: 1, kind: 'eq', chain: 'input' });
    await expect(executor.execute('set_effect', { trackIndex: 2, slotIndex: 1, chain: 'input', midiSource: 'Acordes' })).rejects.toThrow(/autotune/);
    await executor.execute('remove_effect', { trackIndex: 2, slotIndex: 1, chain: 'input' });
    expect(store.project.mixer[2]!.inputSlots![1]).toBeNull();
    await expect(executor.execute('set_effect', { trackIndex: 2, slotIndex: 3, chain: 'input', mix: 1 })).rejects.toThrow(/vacío/);
  });

  it('move_effect: a la entrada y de vuelta, cada uno un paso de undo', async () => {
    const { store, executor } = setup();
    await executor.execute('add_effect', { trackIndex: 3, slotIndex: 5, kind: 'autotune' });
    const id = store.project.mixer[3]!.slots[5]!.id;
    const { text } = await executor.execute('move_effect', { trackIndex: 3, slotIndex: 5, to: 'input' });
    expect(text).toMatch(/entrada/);
    expect(store.project.mixer[3]!.inputSlots![0]?.id).toBe(id);
    expect(store.project.mixer[3]!.slots[5]).toBeNull();
    await executor.execute('move_effect', { trackIndex: 3, slotIndex: 0, to: 'insert' });
    expect(store.project.mixer[3]!.slots[0]?.id).toBe(id);
    await executor.execute('undo', {});
    expect(store.project.mixer[3]!.inputSlots![0]?.id).toBe(id);
    await executor.execute('undo', {});
    expect(store.project.mixer[3]!.slots[5]?.id).toBe(id);
    await expect(executor.execute('move_effect', { trackIndex: 3, slotIndex: 0, to: 'input' })).rejects.toThrow(/vacío/);
    await expect(executor.execute('move_effect', { trackIndex: 3, slotIndex: 5, to: 'lado' })).rejects.toThrow(/to/);
  });

  it('get_project enseña la entrada aparte de los inserts, y la toma impresa con cuál suena', async () => {
    const p = createEmptyProject();
    p.mixer[2]!.inputSlots = [autotune('at'), null, null, null];
    p.samples['raw'] = { id: 'raw', name: 'cruda', path: '/r.wav', hash: 'r', duration: 4 };
    p.samples['imp'] = { id: 'imp', name: 'impresa', path: '/i.wav', hash: 'i', duration: 4 };
    const lane = Object.values(p.playlistTracks).find((t) => t.arrangementId === p.activeArrangementId)!;
    p.clips['c1'] = { id: 'c1', kind: 'audio', playlistTrackId: lane.id, start: 0, length: 8, muted: false, sampleId: 'imp' };
    p.printedTakes = { c1: { clipId: 'c1', rawSampleId: 'raw', printedSampleId: 'imp', chain: [autotune('at')] } };
    const { executor } = setup(p);
    const { text } = await executor.execute('get_project', {});
    expect(text).toMatch(/entrada \(se graba impresa\): \[0\] autotune/);
    expect(text).toMatch(/toma impresa \(suena la impresa\)/);
  });
});

describe('use_take', () => {
  function conToma(): Project {
    const p = createEmptyProject();
    p.samples['raw'] = { id: 'raw', name: 'cruda', path: '/r.wav', hash: 'r', duration: 4 };
    p.samples['imp'] = { id: 'imp', name: 'impresa', path: '/i.wav', hash: 'i', duration: 4 };
    const lane = Object.values(p.playlistTracks)[0]!;
    lane.mixerTrack = 2;
    const clip: Clip = { id: 'c1', kind: 'audio', playlistTrackId: lane.id, start: 0, length: 8, muted: false, sampleId: 'imp' };
    p.clips['c1'] = clip;
    p.printedTakes = { c1: { clipId: 'c1', rawSampleId: 'raw', printedSampleId: 'imp', chain: [autotune('at')] } };
    return p;
  }

  it('raw pone la cruda y copia la cadena a inserts; printed vuelve; undo exacto', async () => {
    const { store, executor } = setup(conToma());
    const { text } = await executor.execute('use_take', { clipId: 'c1', use: 'raw' });
    expect(text).toMatch(/copió/);
    expect(store.project.clips['c1']!.sampleId).toBe('raw');
    expect(store.project.mixer[2]!.slots[0]?.kind).toBe('autotune');
    await executor.execute('use_take', { clipId: 'c1', use: 'printed' });
    expect(store.project.clips['c1']!.sampleId).toBe('imp');
    await executor.execute('undo', {});
    await executor.execute('undo', {});
    expect(store.project.clips['c1']!.sampleId).toBe('imp');
    expect(store.project.mixer[2]!.slots.every((s) => s === null)).toBe(true);
  });

  it('errores con nombre: clip sin toma, clip inexistente, use inválido', async () => {
    const p = conToma();
    const lane = Object.values(p.playlistTracks)[0]!;
    p.clips['c2'] = { id: 'c2', kind: 'audio', playlistTrackId: lane.id, start: 8, length: 8, muted: false, sampleId: 'raw' };
    const { executor } = setup(p);
    await expect(executor.execute('use_take', { clipId: 'c2', use: 'raw' })).rejects.toThrow(/no tiene toma impresa/);
    await expect(executor.execute('use_take', { clipId: 'zz', use: 'raw' })).rejects.toThrow(/No existe/);
    await expect(executor.execute('use_take', { clipId: '__proto__', use: 'raw' })).rejects.toThrow(/No existe/);
    await expect(executor.execute('use_take', { clipId: 'c1', use: 'ambas' })).rejects.toThrow(/raw/);
  });
});

describe('el asesor de mezcla y «voz por encima» ven la entrada', () => {
  const SANA: MixAnalysis = {
    lufsIntegrated: -14,
    peakDb: -1.2,
    bands: { low: -1.1, lowMid: -10.2, highMid: -11.3, high: -13 },
    stereoCorrelation: 0.72,
  };

  it('avisa de lo que la voz graba impreso, y de no comprimir dos veces', () => {
    const advice = adviseMix(SANA, {
      genre: 'trap',
      targetLufs: STREAMING_LUFS,
      master: { index: 0, name: 'Master', slots: [null, null, null, null] },
      voice: { index: 2, name: 'Voz', slots: [null, null, null, null], inputSlots: ['autotune', 'compressor', null, null] },
    });
    const aviso = advice.warnings.find((w) => /ENTRADA/.test(w));
    expect(aviso).toMatch(/autotune, compressor/);
    expect(aviso).toMatch(/dos veces/);
    // La cadena propuesta sigue siendo de inserts: no reserva los huecos de la entrada.
    expect(advice.chain.filter((s) => s.trackIndex === 2).map((s) => s.slotIndex)).toEqual([0, 1]);
  });

  it('sin entrada, ningún aviso nuevo', () => {
    const advice = adviseMix(SANA, {
      genre: 'trap',
      targetLufs: STREAMING_LUFS,
      master: { index: 0, name: 'Master', slots: [null, null, null, null] },
      voice: { index: 2, name: 'Voz', slots: [null, null, null, null] },
    });
    expect(advice.warnings.some((w) => /ENTRADA/.test(w))).toBe(false);
  });

  it('findVoiceTrack reconoce la voz por el Autotune de su ENTRADA aunque no se llame «Voz»', () => {
    const p = createEmptyProject();
    for (const t of p.mixer) t.name = `Pista ${t.id.slice(0, 3)}`;
    for (const t of Object.values(p.playlistTracks)) t.name = 'Carril';
    expect(findVoiceTrack(p)).toBeNull();
    p.mixer[4]!.inputSlots = [autotune('at'), null, null, null];
    expect(findVoiceTrack(p)).toBe(4);
  });
});

describe('un efecto de una versión más nueva', () => {
  const future = { id: 'raro', kind: 'multibanda-2028', enabled: true, mix: 1, params: { cruce: 180 } } as unknown as EffectSlot;

  it('se lee, se apaga y se quita; pedirle una perilla lo dice en vez de romper', async () => {
    const { store, executor } = setup();
    store.dispatch({ type: 'setEffect', trackIndex: 2, slotIndex: 1, slot: future });
    expect((await executor.execute('get_project', { detail: 'full' })).text).toContain('multibanda-2028');
    await expect(executor.execute('set_effect', { trackIndex: 2, slotIndex: 1, params: { cruce: 90 } })).rejects.toThrow(/\(ninguno\)/);
    await executor.execute('set_effect', { trackIndex: 2, slotIndex: 1, enabled: false });
    expect(store.project.mixer[2]!.slots[1]).toEqual({ ...future, enabled: false });
    await executor.execute('remove_effect', { trackIndex: 2, slotIndex: 1 });
    expect(store.project.mixer[2]!.slots[1]).toBeNull();
  });
});
