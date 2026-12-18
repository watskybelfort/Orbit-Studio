/**
 * 02-H1 (auditoría 2026-12-17): el Convolver regeneraba su IR —y todas las
 * FFT de su cola— dentro del hilo de audio: de 47 a 227 ms por paso de la
 * perilla `decay` (18 a 85 quanta sin audio), y cada paso cortaba en seco la
 * cola que sonaba.
 *
 * En vivo (modo asíncrono, el del worklet) la IR se pide al hilo de la UI y
 * llega hecha; mientras, suena la anterior, y al cambiar, la vieja termina su
 * cola con entrada a cero en vez de cortarse. Fuera del worklet todo sigue
 * siendo síncrono y el golden (`fx-convolver`) no se mueve.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { createEmptyProject, defaultEffectParams } from '@orbit/core';
import { compileProject } from '../src/compile';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';
import type { CompiledProject } from '../src/protocol';
import { OrbitConvolver, buildConvolverIr, setConvolverIrAsync } from '../src/dsp/convolver';
import { ConvolverIrBuilder, type ConvolverIrReply } from '../src/render/convolver-ir';
import { Fft } from '../src/dsp/fft';

const SR = 48000;

afterEach(() => setConvolverIrAsync(false));

/** Ruido en ráfagas en la pista 1 → Master con un Convolver al 100 %. */
function project(decay: number): CompiledProject {
  const p = createEmptyProject('conv');
  p.tempo = 120;
  const c = compileProject(p, { mode: 'pattern', patternId: p.patternOrder[0]! });
  c.lengthBeats = 64;
  c.audioClips = [{ start: 0, length: 64, sampleId: 's', offset: 0, gain: 1, mixerTrack: 1, stretch: false }];
  c.mixer[0]!.slots[0] = {
    id: 'cv',
    kind: 'convolver',
    enabled: true,
    mix: 1,
    params: { ...defaultEffectParams('convolver'), decay, predelay: 0 },
  };
  return c;
}

function burstNoise(): Float32Array {
  const x = new Float32Array(SR * 40);
  let seed = 1;
  for (let i = 0; i < x.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    // 50 ms de ruido cada 250 ms: hay cola que oír entre ráfagas.
    x[i] = i % 12000 < 2400 ? ((seed / 4294967296) * 2 - 1) * 0.3 : 0;
  }
  return x;
}

function core(c: CompiledProject): KernelCore {
  const k = new KernelCore(SR);
  const s = burstNoise();
  k.handleMessage({ type: 'loadSample', sampleId: 's', left: s, right: s, sampleRate: SR });
  k.handleMessage({ type: 'snapshot', project: c });
  return k;
}

/** Sirve en el acto lo que el kernel pida, con el mismo constructor que el hilo de la UI. */
function serve(k: KernelCore): number {
  const replies: ConvolverIrReply[] = [];
  const b = new ConvolverIrBuilder((r) => replies.push(r), (run) => run(), 1e9);
  const items = k.takeConvolverIrRequests();
  if (!items) return 0;
  b.request(items);
  for (const r of replies) k.handleMessage(r);
  return replies.length;
}

function render(k: KernelCore, blocks: number): Float32Array {
  const out = new Float32Array(blocks * MAX_BLOCK);
  const l = new Float32Array(MAX_BLOCK);
  const r = new Float32Array(MAX_BLOCK);
  for (let b = 0; b < blocks; b++) {
    k.process(l, r, MAX_BLOCK);
    out.set(l, b * MAX_BLOCK);
  }
  return out;
}

function rms(x: Float32Array, from: number, to: number): number {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / (to - from));
}

describe('convolver-ir-v1: la IR del Convolver no se construye en el hilo de audio', () => {
  it('en modo asíncrono, mover `decay` no construye nada: deja una petición (antes 47–227 ms en el acto)', () => {
    setConvolverIrAsync(true);
    const k = core(project(1.8));
    expect(serve(k)).toBe(1);
    k.handleMessage({ type: 'play', fromBeat: 0 });
    render(k, 50);
    const t0 = performance.now();
    k.handleMessage({ type: 'effectParam', trackIndex: 0, slotIndex: 0, key: 'decay', value: 8 });
    const ms = performance.now() - t0;
    // Construir la de 8 s eran ~227 ms medidos; ahora es apuntar una petición.
    expect(ms).toBeLessThan(20);
    expect(k.convolverIrPending).toBe(true);
    const items = k.takeConvolverIrRequests()!;
    expect(items).toHaveLength(1);
    expect(items[0]!.decay).toBe(8);
    k.dispose();
  });

  it('servida por el constructor del hilo de la UI, la IR suena bit a bit como la síncrona', () => {
    const sync = core(project(2.5));
    sync.handleMessage({ type: 'play', fromBeat: 0 });
    const a = render(sync, 400);
    sync.dispose();

    setConvolverIrAsync(true);
    const live = core(project(2.5));
    expect(serve(live)).toBe(1);
    live.handleMessage({ type: 'play', fromBeat: 0 });
    const b = render(live, 400);
    live.dispose();
    let diff = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++;
    expect(diff).toBe(0);
  });

  it('una respuesta vieja se tira: solo entra la IR de los params vigentes', () => {
    setConvolverIrAsync(true);
    const k = core(project(1.8));
    serve(k);
    k.handleMessage({ type: 'effectParam', trackIndex: 0, slotIndex: 0, key: 'decay', value: 3 });
    const first = k.takeConvolverIrRequests()!;
    k.handleMessage({ type: 'effectParam', trackIndex: 0, slotIndex: 0, key: 'decay', value: 5 });
    const second = k.takeConvolverIrRequests()!;
    expect(second[0]!.seq).toBeGreaterThan(first[0]!.seq);
    // Llega la vieja: el kernel la ignora (si no, sonaría `decay` 3 con la perilla en 5).
    const stale = buildConvolverIr(SR, first[0]!.size, first[0]!.decay, first[0]!.damp);
    const conv = (k as unknown as { irInflight: Map<number, OrbitConvolver> }).irInflight.get(first[0]!.id)!;
    const installs: number[] = [];
    const install = conv.install.bind(conv);
    conv.install = (spec) => {
      installs.push(spec.length);
      install(spec);
    };
    k.handleMessage({ type: 'convolverIr', id: first[0]!.id, seq: first[0]!.seq, spec: stale });
    expect(installs).toHaveLength(0);
    const fresh = buildConvolverIr(SR, second[0]!.size, second[0]!.decay, second[0]!.damp);
    k.handleMessage({ type: 'convolverIr', id: second[0]!.id, seq: second[0]!.seq, spec: fresh });
    expect(installs).toEqual([Math.round(5 * SR)]);
    k.dispose();
  });

  it('cambiar de IR no corta la cola: la vieja termina de sonar (antes, silencio en seco)', () => {
    // Sin entrada a partir del cambio: lo que suena después es la cola de lo
    // que entró antes. Con el corte de antes (`setIr` tiraba la FDL) eso
    // era cero a partir del bloque siguiente.
    const cv = new OrbitConvolver(SR);
    cv.set(0.6, 3, 0.45, 0, 1);
    const l = new Float32Array(MAX_BLOCK);
    const r = new Float32Array(MAX_BLOCK);
    let seed = 7;
    for (let b = 0; b < 40; b++) {
      for (let i = 0; i < MAX_BLOCK; i++) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        l[i] = ((seed / 4294967296) * 2 - 1) * 0.3;
        r[i] = l[i]!;
      }
      cv.process(l, r, MAX_BLOCK);
    }
    cv.set(0.6, 1, 0.45, 0, 1); // otra IR, síncrona aquí
    const after = new Float32Array(MAX_BLOCK * 40);
    for (let b = 0; b < 40; b++) {
      l.fill(0);
      r.fill(0);
      cv.process(l, r, MAX_BLOCK);
      after.set(l, b * MAX_BLOCK);
    }
    // 0,1 s después del cambio la cola sigue ahí.
    expect(rms(after, 0, after.length)).toBeGreaterThan(1e-3);
  });

  it('arrastrar `decay` en vivo: el audio sigue, sin cortes, mientras la IR nueva llega', () => {
    setConvolverIrAsync(true);
    const k = core(project(1.8));
    serve(k);
    k.handleMessage({ type: 'play', fromBeat: 0 });
    const before = render(k, 375); // 1 s
    for (let step = 0; step < 10; step++) {
      k.handleMessage({ type: 'effectParam', trackIndex: 0, slotIndex: 0, key: 'decay', value: 2 + step * 0.3 });
      render(k, 20);
      serve(k);
    }
    const after = render(k, 375);
    k.dispose();
    const a = rms(before, before.length / 2, before.length);
    const b = rms(after, 0, after.length);
    expect(b).toBeGreaterThan(a * 0.5);
    expect(b).toBeLessThan(a * 3);
  });
});

describe('ConvolverIrBuilder', () => {
  it('de varias peticiones del mismo convolver solo calcula la última', () => {
    const replies: ConvolverIrReply[] = [];
    const jobs: (() => void)[] = [];
    const b = new ConvolverIrBuilder((r) => replies.push(r), (run) => jobs.push(run), 1e9);
    const req = { conv: 1, sr: SR, size: 0.5, damp: 0.5 };
    b.request([{ ...req, id: 1, seq: 1, decay: 1 }]);
    b.request([{ ...req, id: 2, seq: 2, decay: 2 }, { ...req, conv: 2, id: 3, seq: 1, decay: 1 }]);
    while (jobs.length > 0) jobs.shift()!();
    expect(replies.map((r) => r.id).sort()).toEqual([2, 3]);
    expect(replies.find((r) => r.id === 2)!.spec.length).toBe(2 * SR);
  });

  it('trabaja a trozos: con poco presupuesto, una IR de 8 s ocupa muchas tareas', () => {
    const replies: ConvolverIrReply[] = [];
    const jobs: (() => void)[] = [];
    let t = 0;
    // Reloj de mentira: cada consulta avanza 1 ms, así que cada tarea hace ~2 pasos.
    const b = new ConvolverIrBuilder((r) => replies.push(r), (run) => jobs.push(run), 2, () => t++);
    b.request([{ id: 1, conv: 1, seq: 1, sr: SR, size: 0.6, decay: 8, damp: 0.45 }]);
    let tasks = 0;
    while (jobs.length > 0) {
      jobs.shift()!();
      tasks++;
    }
    expect(replies).toHaveLength(1);
    expect(tasks).toBeGreaterThan(50);
    // Y el resultado es el mismo que de golpe.
    const whole = buildConvolverIr(SR, 0.6, 8, 0.45);
    expect(replies[0]!.spec.l.length).toBe(whole.l.length);
    expect(Array.from(replies[0]!.spec.r[2]!.h.subarray(0, 64))).toEqual(Array.from(whole.r[2]!.h.subarray(0, 64)));
  });
});

describe('02-H2: atajos del Convolver que no cambian un bit', () => {
  it('IFFT sin escalar + fround(v·1/N) da los mismos bits que `inverse`', () => {
    const n = 2048;
    const a = new Fft(n);
    const re1 = new Float32Array(n);
    const im1 = new Float32Array(n);
    let seed = 3;
    for (let i = 0; i < n; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      re1[i] = (seed / 4294967296) * 2 - 1;
      im1[i] = re1[(i * 7) % n]! * 0.5;
    }
    const re2 = re1.slice();
    const im2 = im1.slice();
    a.inverse(re1, im1);
    a.inverseUnscaled(re2, im2);
    const scaled = new Float32Array(n);
    for (let i = 0; i < n; i++) scaled[i] = Math.fround(re2[i]! * (1 / n));
    expect(new Uint32Array(scaled.buffer)).toEqual(new Uint32Array(re1.buffer));
  });

  it('la FFT de un bloque todo +0 es todo +0 (por eso se puede saltar)', () => {
    for (const n of [256, 2048, 8192]) {
      const re = new Float32Array(n);
      const im = new Float32Array(n);
      new Fft(n).forward(re, im);
      expect(new Uint32Array(re.buffer).every((b) => b === 0)).toBe(true);
      expect(new Uint32Array(im.buffer).every((b) => b === 0)).toBe(true);
    }
  });
});
