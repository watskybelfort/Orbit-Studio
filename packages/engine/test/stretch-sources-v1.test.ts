/**
 * Memoria de la UI para los planes de stretch (`render/stretch-sources.ts`).
 *
 * La v3.21 retenía en el hilo de la UI el `AudioBuffer` de TODOS los samples
 * en uso para poder calcular planes. Ahora solo el de los samples que estira o
 * transpone algún clip, y se suelta cuando deja de estirarlos. Si un clip pasa
 * a estirarse después, el audio se trae del kernel a trozos: aquí se prueba
 * contra un `KernelCore` de verdad que lo que llega es bit a bit lo que suena
 * y que el plan calculado con eso es el mismo.
 */

import { describe, expect, it } from 'vitest';
import { KernelCore } from '../src/kernel-core';
import type { CompiledAudioClip, CompiledProject } from '../src/protocol';
import { stretchTransients } from '../src/render/stretch';
import { StretchPlanner, buildStretchPlan, type StretchPlanData, type StretchSource } from '../src/render/stretch-plan';
import {
  STRETCH_SOURCE_CHUNK,
  StretchSourceStore,
  stretchedSampleIds,
  type StretchSourceChunk,
} from '../src/render/stretch-sources';

const SR = 44100;

function noise(frames: number, seed0: number): { left: Float32Array; right: Float32Array } {
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  let seed = seed0;
  for (let i = 0; i < frames; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    left[i] = (seed / 4294967296) * 2 - 1;
    right[i] = left[i]! * 0.5;
    if (i % 22050 < 200) left[i] = left[i]! * 3; // ataques
  }
  return { left, right };
}

function source(frames: number, seed = 1): StretchSource {
  const { left, right } = noise(frames, seed);
  return { left, right, rate: SR, transients: stretchTransients(left, right, SR) };
}

function clip(sampleId: string, over: Partial<CompiledAudioClip> = {}): CompiledAudioClip {
  return { start: 0, length: 4, sampleId, offset: 0, gain: 1, mixerTrack: 1, stretch: false, ...over };
}

function compiled(clips: CompiledAudioClip[]): CompiledProject {
  return { audioClips: clips } as unknown as CompiledProject;
}

/** Un store cuyo «kernel» es un KernelCore real: lee y contesta en el acto. */
function wired(core: KernelCore | null) {
  const log = { reads: 0, dropped: [] as string[], ready: [] as string[] };
  const pending: StretchSourceChunk[] = [];
  const store = new StretchSourceStore(
    (sampleId, token, from, frames) => {
      log.reads++;
      if (!core) return;
      core.handleMessage({ type: 'stretchSourceRead', sampleId, token, from, frames });
      pending.push(...(core.takeStretchSourceChunks() ?? []));
    },
    (id) => log.dropped.push(id),
    (id) => log.ready.push(id),
  );
  /** Entrega los trozos pendientes (cada uno puede pedir el siguiente). */
  const pump = () => {
    let guard = 0;
    while (pending.length > 0 && guard++ < 1000) store.chunk(pending.shift()!);
  };
  return { store, log, pending, pump };
}

describe('qué samples retiene la UI', () => {
  it('solo los de clips estirados o transpuestos', () => {
    const ids = stretchedSampleIds(
      compiled([clip('a'), clip('b', { stretch: true }), clip('c', { pitch: -3 }), clip('d', { pitch: 0 })]),
    );
    expect([...ids].sort()).toEqual(['b', 'c']);
  });

  it('un sample que nadie estira no se guarda; uno estirado sí, y se suelta al dejar de estirarlo', () => {
    const { store, log } = wired(null);
    store.setNeeded(new Set(['b']));
    store.decoded('a', source(1000));
    store.decoded('b', source(1000));
    expect(store.retained).toEqual(['b']);
    expect(store.retainedBytes).toBeGreaterThan(0);
    store.setNeeded(new Set());
    expect(store.retained).toEqual([]);
    expect(store.retainedBytes).toBe(0);
    expect(log.dropped).toContain('b');
  });

  it('lo que usa el snapshot en cola cuenta hasta que llega uno directo', () => {
    const { store } = wired(null);
    store.setNeeded(new Set(['a']));
    store.setNeeded(new Set(['q']), true);
    store.decoded('a', source(500));
    store.decoded('q', source(500));
    expect(store.retained.sort()).toEqual(['a', 'q']);
    store.setNeeded(new Set(['a']));
    expect(store.retained).toEqual(['a']);
  });
});

describe('traer el audio del kernel cuando un clip pasa a estirarse', () => {
  it('a trozos, bit a bit lo que tiene el kernel, ataques incluidos; y el plan sale igual', () => {
    const frames = 2 * STRETCH_SOURCE_CHUNK + 12345; // tres trozos
    const real = source(frames, 7);
    const core = new KernelCore(48000);
    core.handleMessage({ type: 'loadSample', sampleId: 's', left: real.left, right: real.right, sampleRate: SR, transients: real.transients });
    const { store, log, pump } = wired(core);
    // Se decodificó cuando ningún clip lo estiraba: no está.
    store.decoded('s', real);
    expect(store.retained).toEqual([]);
    // Ahora un clip lo estira.
    store.setNeeded(new Set(['s']));
    expect(store.get('s')).toBeUndefined();
    expect(store.get('s')).toBeUndefined(); // una sola lectura en vuelo
    pump();
    expect(log.reads).toBe(3);
    expect(log.ready).toEqual(['s']);
    const got = store.get('s')!;
    expect(Buffer.from(got.left.buffer).equals(Buffer.from(real.left.buffer))).toBe(true);
    expect(Buffer.from(got.right.buffer).equals(Buffer.from(real.right.buffer))).toBe(true);
    expect(Buffer.from(got.transients.buffer).equals(Buffer.from(real.transients.buffer))).toBe(true);
    expect(got.rate).toBe(SR);

    // El plan con el audio traído es el mismo que con el original.
    core.handleMessage({
      type: 'snapshot',
      project: { ...structuredClone(emptyProject()), audioClips: [clip('s', { stretch: true, length: 8 })] },
    });
    const req = core.takeStretchRequest()![0]!;
    const a = buildStretchPlan(got, req)!;
    const b = buildStretchPlan(real, req)!;
    expect(Buffer.from(a.starts.buffer).equals(Buffer.from(b.starts.buffer))).toBe(true);
    core.dispose();
  });

  it('si el kernel no lo tiene, se abandona; un trozo de una lectura vieja no cuenta', () => {
    const core = new KernelCore(48000);
    const { store, pending, pump, log } = wired(core);
    store.setNeeded(new Set(['nadie']));
    store.get('nadie');
    pump();
    expect(log.ready).toEqual([]);
    expect(store.retained).toEqual([]);

    const real = source(1000, 3);
    core.handleMessage({ type: 'loadSample', sampleId: 'x', left: real.left, right: real.right, sampleRate: SR, transients: real.transients });
    store.setNeeded(new Set(['x']));
    store.get('x'); // lectura 1, en vuelo
    const stale = pending.splice(0);
    // Mientras tanto se decodificó de nuevo (otro contenido): manda lo decodificado.
    const fresh = source(1000, 9);
    store.decoded('x', fresh);
    for (const c of stale) store.chunk(c);
    expect(store.get('x')).toBe(fresh);
    core.dispose();
  });
});

describe('el planificador espera al audio que se está trayendo', () => {
  it('sin audio, la petición espera; con sourceReady, se calcula y se entrega', () => {
    const real = source(3 * SR, 5);
    const core = new KernelCore(48000);
    core.handleMessage({ type: 'loadSample', sampleId: 's', left: real.left, right: real.right, sampleRate: SR, transients: real.transients });
    core.handleMessage({
      type: 'snapshot',
      project: { ...structuredClone(emptyProject()), audioClips: [clip('s', { stretch: true, length: 8 })] },
    });
    const req = core.takeStretchRequest()![0]!;

    const delivered: StretchPlanData[] = [];
    const chunks: StretchSourceChunk[] = [];
    let run: (() => void) | null = null;
    const planner: StretchPlanner = new StretchPlanner(
      (id) => store.get(id),
      (p) => delivered.push(p),
      (fn) => {
        run = fn;
      },
    );
    const store: StretchSourceStore = new StretchSourceStore(
      (sampleId, token, from, frames) => {
        core.handleMessage({ type: 'stretchSourceRead', sampleId, token, from, frames });
        chunks.push(...(core.takeStretchSourceChunks() ?? []));
      },
      (id) => planner.forgetSample(id),
      (id) => planner.sourceReady(id),
    );
    store.setNeeded(new Set(['s']));
    planner.request([req]);
    const tick = () => {
      const fn = run;
      run = null;
      fn?.();
    };
    tick(); // no hay audio: pide el primer trozo y espera
    expect(delivered.length).toBe(0);
    while (chunks.length > 0) store.chunk(chunks.shift()!); // llega: sourceReady
    for (let i = 0; i < 10000 && planner.busy; i++) tick();
    expect(delivered.length).toBe(1);
    expect(Buffer.from(delivered[0]!.starts.buffer).equals(Buffer.from(buildStretchPlan(real, req)!.starts.buffer))).toBe(true);
    core.dispose();
  });
});

/** Lo mínimo de un proyecto compilado para el kernel, sin pasar por core. */
function emptyProject(): CompiledProject {
  return {
    tempo: 120,
    lengthBeats: 16,
    channels: [],
    mixer: [],
    events: [],
    automation: [],
    lfos: [],
    audioClips: [],
  } as unknown as CompiledProject;
}
