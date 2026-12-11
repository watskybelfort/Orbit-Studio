/**
 * Respaldo en disco de la toma IMPRESA (docs/AUTOTUNE.md §3.3) mientras se
 * graba, y su recuperación tras un crash. Lo que se fija:
 *
 *  1. Lo que el grabador manda al diario (`PrintedJournalStream`) y lo que la
 *     recuperación rehace (`restoreJournaledPrinted`) dan, muestra a muestra,
 *     lo MISMO que `assemblePrinted` al parar normalmente: misma alineación
 *     (sin `inputLatency`) y misma duración que la cruda.
 *  2. Una toma sin impresa no escribe nada de impresa.
 *  3. Un crash a medias (impresa más corta que la cruda) se iguala con silencio.
 *  4. La cadena vuelve del disco solo si tiene forma de `EffectSlot` entera.
 *  5. El cliente del diario manda la impresa como la ruta `index + 32`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectStore, createPlaylistTrack, newId, type EffectSlot } from '@orbit/core';
import {
  PrintedJournalStream,
  assemblePrinted,
  journaledChain,
  printedTakeCommands,
  recoveredVersions,
  recoveryPrintedNote,
  restoreJournaledPrinted,
  type PrintedPart,
} from '../src/state/printed-capture';
import {
  PRINTED_JOURNAL_OFFSET,
  discardRecordingJournal,
  flushRecordingJournal,
  journalChunk,
  journalPrintedChunk,
  startRecordingJournal,
} from '../src/state/recording-journal';

/** Trozos de tamaños dispares, como los del kernel (y alguno más corto). */
function chunks(sizes: number[], seed: number): Float32Array[] {
  let x = seed;
  return sizes.map((n) => {
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      x = (x * 1103515245 + 12345) % 2147483648;
      a[i] = x / 2147483648 - 0.5;
    }
    return a;
  });
}

function concat(parts: readonly Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Pasa la toma por el stream como lo hace el grabador y la rehace como la recuperación. */
function journalRoundTrip(
  rawL: Float32Array[],
  rawR: Float32Array[],
  printed: (PrintedPart | null)[],
  latency: number,
) {
  const stream = new PrintedJournalStream();
  const outL: Float32Array[] = [];
  const outR: Float32Array[] = [];
  for (let i = 0; i < rawL.length; i++) {
    const out = stream.push(rawL[i]!, rawR[i]!, printed[i] ?? null, latency);
    if (out) {
      // El diario guarda bytes: se copia, como haría el IPC.
      outL.push(out.left.slice());
      outR.push(out.right.slice());
    }
  }
  const frames = rawL.reduce((n, c) => n + c.length, 0);
  return { stream, written: concat(outL).length, restored: restoreJournaledPrinted(concat(outL), concat(outR), frames) };
}

describe('impresa en el diario ≡ impresa al parar', () => {
  const sizes = [128, 128, 97, 128, 256, 128, 64];
  const rawL = chunks(sizes, 1);
  const rawR = chunks(sizes, 2);
  const pl = chunks(sizes, 3);
  const pr = chunks(sizes, 4);

  for (const latency of [0, 1, 50, 128, 300, 929, 5000]) {
    it(`impresa en todos los paquetes, latencia ${latency}`, () => {
      const printed = sizes.map((_, i) => ({ left: pl[i]!, right: pr[i]! }));
      const want = assemblePrinted(rawL, rawR, printed, latency)!;
      const { restored, written } = journalRoundTrip(rawL, rawR, printed, latency);
      expect(restored.left).toEqual(want.left);
      expect(restored.right).toEqual(want.right);
      // En disco va lo alineado, sin el silencio final: frames - latencia.
      const frames = sizes.reduce((a, b) => a + b, 0);
      expect(written).toBe(Math.max(0, frames - latency));
    });
  }

  it('la impresa empieza tarde (cadena encendida a mitad) y tiene huecos', () => {
    const printed: (PrintedPart | null)[] = sizes.map((_, i) =>
      i < 2 || i === 4 ? null : { left: pl[i]!, right: pr[i]! },
    );
    const want = assemblePrinted(rawL, rawR, printed, 200)!;
    const { restored } = journalRoundTrip(rawL, rawR, printed, 200);
    expect(restored.left).toEqual(want.left);
    expect(restored.right).toEqual(want.right);
  });

  it('un paquete impreso más corto que su crudo se completa con la cruda (igual que al parar)', () => {
    const printed = sizes.map((_, i) => ({ left: pl[i]!.subarray(0, i === 3 ? 10 : undefined), right: pr[i]! }));
    const want = assemblePrinted(rawL, rawR, printed, 30)!;
    const { restored } = journalRoundTrip(rawL, rawR, printed, 30);
    expect(restored.left).toEqual(want.left);
    expect(restored.right).toEqual(want.right);
  });

  it('la latencia es la del PRIMER paquete impreso', () => {
    const printed = sizes.map((_, i) => ({ left: pl[i]!, right: pr[i]! }));
    const stream = new PrintedJournalStream();
    const out: Float32Array[] = [];
    rawL.forEach((c, i) => {
      const o = stream.push(c, rawR[i]!, printed[i]!, i === 0 ? 40 : 999);
      if (o) out.push(o.left.slice());
    });
    const frames = sizes.reduce((a, b) => a + b, 0);
    expect(concat(out).length).toBe(frames - 40);
  });

  it('sin impresa en ningún paquete no se escribe nada', () => {
    const { stream, written } = journalRoundTrip(rawL, rawR, sizes.map(() => null), 100);
    expect(written).toBe(0);
    expect(stream.active).toBe(false);
  });
});

describe('recuperar del disco', () => {
  it('un crash deja la impresa más corta: se iguala a la cruda con silencio', () => {
    const p = restoreJournaledPrinted(new Float32Array([1, 2, 3]), new Float32Array([4, 5, 6]), 5);
    expect(Array.from(p.left)).toEqual([1, 2, 3, 0, 0]);
    expect(Array.from(p.right)).toEqual([4, 5, 6, 0, 0]);
    // Y si sobra (la cruda se cortó antes), se recorta.
    expect(restoreJournaledPrinted(new Float32Array([1, 2, 3]), new Float32Array([4, 5, 6]), 2).left.length).toBe(2);
  });

  it('recoveredVersions: cruda tal cual, impresa a su duración, cadena válida', () => {
    const raw = new Float32Array([0.1, 0.2, 0.3, 0.4]);
    const printed = new Float32Array([0.5, 0.6]);
    const chain: EffectSlot[] = [{ id: 'a1', kind: 'autotune', enabled: true, mix: 1, params: { speed: 0 } }];
    const v = recoveredVersions({
      left: raw.buffer.slice(0),
      right: raw.buffer.slice(0),
      printedLeft: printed.buffer.slice(0),
      printedRight: printed.buffer.slice(0),
      chain,
    });
    expect(v.raw.left).toEqual(raw);
    expect(v.printed!.left).toEqual(new Float32Array([0.5, 0.6, 0, 0]));
    expect(v.chain).toEqual(chain);
    // Sin impresa: ni impresa ni cadena (aunque el diario trajera cadena).
    const solo = recoveredVersions({ left: raw.buffer.slice(0), right: raw.buffer.slice(0), chain });
    expect(solo.printed).toBeNull();
    expect(solo.chain).toBeNull();
  });

  it('journaledChain: solo slots completos; uno roto invalida la cadena', () => {
    const ok = { id: 'x', kind: 'autotune', enabled: true, mix: 0.8, params: { root: 3 }, midiSource: 'c1' };
    expect(journaledChain([ok])).toEqual([ok]);
    expect(journaledChain([])).toBeNull();
    expect(journaledChain(undefined)).toBeNull();
    expect(journaledChain([ok, { ...ok, kind: 'no-existe' }])).toBeNull();
    expect(journaledChain([{ ...ok, params: { root: 'tres' } }])).toBeNull();
    expect(journaledChain([{ ...ok, enabled: 1 }])).toBeNull();
    // Campos de más del disco no viajan al proyecto.
    expect(journaledChain([{ ...ok, extra: 'x' }])![0]).not.toHaveProperty('extra');
  });

  it('con la cadena recuperada, el batch de la recuperación registra la PrintedTake y deshace en un paso', () => {
    const store = new ProjectStore();
    const arrangementId = Object.keys(store.project.arrangements)[0]!;
    const track = createPlaylistTrack(arrangementId, 0, 'Toma recuperada');
    const trackId = track.id;
    const raw = { id: 'diario-r0', name: 'Voz · toma recuperada (cruda)', path: 'recording:a.wav', hash: 'h1', duration: 1 };
    const printed = { id: newId(), name: 'Voz · toma recuperada', path: 'recording:b.wav', hash: 'h2', duration: 1 };
    const clipId = newId();
    const chain = journaledChain([{ id: 'at', kind: 'autotune', enabled: true, mix: 1, params: { speed: 0 } }])!;
    store.dispatch({
      type: 'batch',
      label: 'Recuperar toma interrumpida',
      commands: [
        { type: 'registerSample', sample: raw },
        { type: 'registerSample', sample: printed },
        { type: 'addPlaylistTrack', track },
        {
          type: 'addClips',
          clips: [
            {
              id: clipId,
              kind: 'audio',
              playlistTrackId: trackId,
              start: 0,
              length: 2,
              muted: false,
              sampleId: printed.id,
              audioOffset: 0,
              audioGain: 1,
            },
          ],
        },
        ...printedTakeCommands([clipId], raw.id, printed.id, chain),
      ],
    });
    expect(store.project.printedTakes?.[clipId]).toMatchObject({ rawSampleId: raw.id, printedSampleId: printed.id });
    expect(store.project.clips[clipId]!.sampleId).toBe(printed.id);
    store.undo();
    expect(store.project.printedTakes?.[clipId]).toBeUndefined();
    expect(store.project.samples[raw.id]).toBeUndefined();
  });

  it('el aviso dice qué pasó con cada versión', () => {
    expect(recoveryPrintedNote(true, 0, 0, [])).toBe('');
    expect(recoveryPrintedNote(true, 1, 1, [])).toMatch(/Usar la voz cruda/);
    const sinCadena = recoveryPrintedNote(true, 1, 0, ['Voz · toma recuperada (cruda)']);
    expect(sinCadena).toMatch(/no se pudo reconstruir/);
    expect(sinCadena).toMatch(/«Voz · toma recuperada \(cruda\)»/);
    expect(recoveryPrintedNote(false, 1, 0, [])).toMatch(/las dos versiones/);
  });
});

describe('cliente del diario: la impresa viaja como ruta + 32', () => {
  afterEach(() => {
    discardRecordingJournal();
    vi.unstubAllGlobals();
  });

  it('cruda en su ruta, impresa en la ruta + PRINTED_JOURNAL_OFFSET, en el mismo volcado', async () => {
    expect(PRINTED_JOURNAL_OFFSET).toBe(32);
    const appended: { routeIndex: number; n: number }[] = [];
    const starts: unknown[] = [];
    vi.stubGlobal('window', {
      orbit: {
        recording: {
          journal: {
            start: async (m: unknown) => void starts.push(m),
            append: async (_id: string, routeIndex: number, left: Uint8Array) =>
              void appended.push({ routeIndex, n: left.byteLength / 4 }),
            finish: async () => undefined,
            list: async () => [],
            read: async () => {
              throw new Error('no usado');
            },
            discard: async () => undefined,
          },
        },
      },
    });
    const chain = [{ id: 'at', kind: 'autotune', enabled: true, mix: 1, params: {} }];
    startRecordingJournal({
      title: 'C',
      projectId: 'p',
      arrangementId: 'a',
      tempo: 120,
      sampleRate: 48000,
      start: 0,
      latency: 0,
      loop: null,
      routes: [{ index: 1, name: 'Voz', chain }],
    });
    journalChunk(1, new Float32Array(128), new Float32Array(128));
    journalPrintedChunk(1, new Float32Array(100), new Float32Array(100));
    journalPrintedChunk(1, new Float32Array(0), new Float32Array(0));
    await flushRecordingJournal();
    expect(appended).toEqual([
      { routeIndex: 1, n: 128 },
      { routeIndex: 33, n: 100 },
    ]);
    expect((starts[0] as { routes: { chain?: unknown }[] }).routes[0]!.chain).toEqual(chain);
  });
});
