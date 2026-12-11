/**
 * La toma impresa del grabador (docs/AUTOTUNE.md §3.3): juntar la impresa con
 * la cruda trozo a trozo, quitarle el retardo de la cadena y registrar la toma
 * en el mismo batch. Aritmética pura: `state/printed-capture.ts`.
 */
import { describe, expect, it } from 'vitest';
import { ProjectStore, createEmptyProject, defaultEffectParams, type EffectSlot } from '@orbit/core';
import {
  activeInputChain,
  alignPrinted,
  assemblePrinted,
  hasPrintedParts,
  joinPrinted,
  printedTakeCommands,
  rawTakeName,
} from '../src/state/printed-capture';

const ramp = (from: number, n: number) => Float32Array.from({ length: n }, (_, i) => from + i);
const fill = (v: number, n: number) => new Float32Array(n).fill(v);

describe('juntar la impresa con la cruda', () => {
  it('sin ningún paquete impreso no hay toma impresa', () => {
    expect(hasPrintedParts([null, null])).toBe(false);
    expect(joinPrinted([ramp(0, 4)], [ramp(0, 4)], [null])).toBeNull();
    expect(assemblePrinted([ramp(0, 4)], [ramp(0, 4)], [], 0)).toBeNull();
  });

  it('cada trozo impreso ocupa el sitio de su crudo; los que faltan se rellenan con la cruda', () => {
    const rawL = [ramp(0, 3), ramp(3, 3), ramp(6, 3)];
    const rawR = rawL.map((p) => p.map((v) => -v));
    const printed = [{ left: fill(100, 3), right: fill(-100, 3) }, null, { left: fill(200, 3), right: fill(-200, 3) }];
    const out = joinPrinted(rawL, rawR, printed)!;
    expect(Array.from(out.left)).toEqual([100, 100, 100, 3, 4, 5, 200, 200, 200]);
    expect(Array.from(out.right)).toEqual([-100, -100, -100, -3, -4, -5, -200, -200, -200]);
  });

  it('un trozo impreso más corto no acorta la toma: lo que falta sale de la cruda', () => {
    const out = joinPrinted([ramp(0, 4)], [ramp(0, 4)], [{ left: fill(9, 2), right: fill(9, 2) }])!;
    expect(Array.from(out.left)).toEqual([9, 9, 2, 3]);
  });
});

describe('alinear: la impresa llega retrasada `inputLatency` muestras', () => {
  it('se descartan las primeras y se rellena con silencio al final: mismo largo que la cruda', () => {
    const take = { left: ramp(0, 6), right: ramp(10, 6) };
    const out = alignPrinted(take, 2);
    expect(Array.from(out.left)).toEqual([2, 3, 4, 5, 0, 0]);
    expect(Array.from(out.right)).toEqual([12, 13, 14, 15, 0, 0]);
    expect(out.left.length).toBe(take.left.length);
  });

  it('una cadena con retardo, alineada, cae muestra a muestra sobre la cruda', () => {
    // La "cadena" de mentira es un retardo puro de 37 muestras × 0.5.
    const latency = 37;
    const raw = Float32Array.from({ length: 512 }, (_, i) => Math.sin(i / 5));
    const printed = Float32Array.from({ length: 512 }, (_, i) => (i >= latency ? raw[i - latency]! * 0.5 : 0));
    const chunks = (a: Float32Array) => [a.subarray(0, 128), a.subarray(128, 256), a.subarray(256, 384), a.subarray(384)];
    const parts = chunks(printed).map((p) => ({ left: p, right: p }));
    const out = assemblePrinted(chunks(raw), chunks(raw), parts, latency)!;
    for (let i = 0; i < 512 - latency; i++) expect(out.left[i]).toBeCloseTo(raw[i]! * 0.5, 6);
    // La cola que no llegó a salir de la cadena es silencio, no basura.
    for (let i = 512 - latency; i < 512; i++) expect(out.left[i]).toBe(0);
  });

  it('latencia 0, negativa o NaN no mueve nada; mayor que la toma deja silencio', () => {
    const take = { left: ramp(1, 3), right: ramp(1, 3) };
    expect(alignPrinted(take, 0)).toBe(take);
    expect(alignPrinted(take, -5)).toBe(take);
    expect(alignPrinted(take, Number.NaN)).toBe(take);
    expect(Array.from(alignPrinted(take, 99).left)).toEqual([0, 0, 0]);
  });
});

describe('la cadena y el registro de la toma', () => {
  const tune: EffectSlot = { id: 'at', kind: 'autotune', enabled: true, mix: 1, params: { speed: 0 } };
  const off: EffectSlot = { id: 'eq', kind: 'eq', enabled: false, mix: 1, params: {} };

  it('la cadena es la de los efectos de entrada ENCENDIDOS, copiada (no compartida)', () => {
    const track = { inputSlots: [null, tune, off, null] };
    const chain = activeInputChain(track);
    expect(chain.map((s) => s.id)).toEqual(['at']);
    chain[0]!.params['speed'] = 50;
    expect(tune.params['speed']).toBe(0);
    expect(activeInputChain({})).toEqual([]);
    expect(activeInputChain(undefined)).toEqual([]);
  });

  it('un setPrintedTake por clip, con la cruda y la impresa, y el core lo acepta en el mismo batch', () => {
    const p = createEmptyProject('Impresa');
    const trackId = Object.keys(p.playlistTracks)[0]!;
    const store = new ProjectStore(p);
    const raw = { id: 'raw', name: 'Voz · toma 1 (cruda)', path: 'recording:a.wav', hash: 'a', duration: 2 };
    const printed = { id: 'imp', name: 'Voz · toma 1', path: 'recording:b.wav', hash: 'b', duration: 2 };
    const clips = ['c1', 'c2'].map((id, i) => ({
      id, kind: 'audio' as const, playlistTrackId: trackId, start: i * 4, length: 4, muted: i === 0,
      sampleId: 'imp', audioOffset: 0, audioGain: 1,
    }));
    const chain = [{ ...tune, params: { ...defaultEffectParams('autotune') } }];
    const commands = printedTakeCommands(clips.map((c) => c.id), 'raw', 'imp', chain);
    expect(commands).toHaveLength(2);
    store.dispatch({
      type: 'batch',
      label: 'Grabar',
      commands: [
        { type: 'registerSample', sample: printed },
        { type: 'registerSample', sample: raw },
        { type: 'addClips', clips },
        ...commands,
      ],
    });
    expect(store.project.printedTakes?.['c1']).toMatchObject({ clipId: 'c1', rawSampleId: 'raw', printedSampleId: 'imp' });
    expect(store.project.printedTakes?.['c2']?.chain[0]?.kind).toBe('autotune');
    // Cada clip con SU copia de la cadena.
    expect(store.project.printedTakes?.['c1']?.chain[0]).not.toBe(store.project.printedTakes?.['c2']?.chain[0]);
    // Un paso de undo se lleva todo.
    store.undo();
    expect(store.project.printedTakes).toBeUndefined();
    expect(store.project.samples['raw']).toBeUndefined();
  });

  it('la cruda se llama como la toma, con «(cruda)»', () => {
    expect(rawTakeName('Voz · toma 3')).toBe('Voz · toma 3 (cruda)');
  });
});
