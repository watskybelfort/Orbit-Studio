/**
 * Basura de las voces y los efectos (`src/dsp/**`), medida con el perfilador
 * de heap de V8. Es la mitad que `alloc-heap-v1.test.ts` deja fuera a
 * propósito: aquel suma lo que asigna el kernel; este, lo que asigna `dsp/`.
 *
 * Misma técnica y por la misma razón: lo que hace saltar el GC del worklet no
 * son `new` ni `[]` —eso ya lo cazan `audio-thread-alloc-v1` y el lint— sino
 * NÚMEROS. Un double que cruza una llamada que el JIT no inlina (argumento,
 * valor de vuelta o campo que cambia de representación) se empaqueta en un
 * HeapNumber nuevo de 12-16 bytes. A 48 kHz y por voz, eso son MB/s.
 *
 * Se mide con los proyectos del golden (`golden/fixtures.ts`): ya cubren cada
 * familia de voz y de efecto, y son deterministas. Cada fixture suena en loop
 * en un `KernelCore` real, se calienta el JIT y se muestrea el heap con los
 * objetos que recoge el GC incluidos (si no, solo se verían los que
 * sobreviven, que son casi ninguno).
 *
 * El perfilador muestrea (de media un objeto cada `INTERVAL` bytes), así que
 * el umbral es un presupuesto y no un cero.
 */

import { Session } from 'node:inspector/promises';
import { describe, expect, it } from 'vitest';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';
import { GOLDEN_FIXTURES, type GoldenFixture } from './golden/fixtures';

const SR = 48000;
const INTERVAL = 64;
const DSP_FILES = /\/src\/dsp\/[^/]+\.ts/;

interface ProfileNode {
  callFrame: { functionName: string; url: string; lineNumber: number };
  selfSize: number;
  children: ProfileNode[];
}

export interface DspAllocations {
  kbPerSec: number;
  where: string[];
}

function coreFor(f: GoldenFixture): KernelCore {
  const core = new KernelCore(SR);
  for (const [id, s] of f.samples?.() ?? new Map()) {
    core.handleMessage({ type: 'loadSample', sampleId: id, left: s.left, right: s.right, sampleRate: s.rate });
  }
  core.handleMessage({ type: 'snapshot', project: f.build() });
  // En loop: las notas vuelven a dispararse en cada vuelta, así que el régimen
  // medido incluye nacer, sonar y soltar.
  core.handleMessage({ type: 'setLoop', start: 0, end: 4, enabled: true });
  core.handleMessage({ type: 'play', fromBeat: 0 });
  return core;
}

/** KB asignados por segundo de audio dentro de `src/dsp/**`, y dónde. */
async function dspAllocations(core: KernelCore, blocks: number, budget = Infinity): Promise<DspAllocations> {
  const l = new Float32Array(MAX_BLOCK);
  const r = new Float32Array(MAX_BLOCK);
  for (let b = 0; b < 1500; b++) core.process(l, r, MAX_BLOCK);
  // Por encima del presupuesto, otra medida y vale la menor, por lo mismo
  // que `alloc-heap-v1`: el código optimizado puede llegar después del
  // calentamiento. Una basura de verdad sale en las dos. Solo cuando hace
  // falta, para no duplicar el perfilador de heap en toda la suite.
  const first = await sampleOnce(core, l, r, blocks);
  if (first.kbPerSec < budget) return first;
  const second = await sampleOnce(core, l, r, blocks);
  return second.kbPerSec < first.kbPerSec ? second : first;
}

async function sampleOnce(core: KernelCore, l: Float32Array, r: Float32Array, blocks: number): Promise<DspAllocations> {
  const session = new Session();
  session.connect();
  try {
    await session.post('HeapProfiler.enable');
    await session.post('HeapProfiler.startSampling', {
      samplingInterval: INTERVAL,
      includeObjectsCollectedByMajorGC: true,
      includeObjectsCollectedByMinorGC: true,
    } as Parameters<Session['post']>[1]);
    for (let b = 0; b < blocks; b++) core.process(l, r, MAX_BLOCK);
    const { profile } = (await session.post('HeapProfiler.stopSampling')) as { profile: { head: ProfileNode } };
    let bytes = 0;
    const where = new Map<string, number>();
    const walk = (n: ProfileNode): void => {
      const url = n.callFrame.url.replace(/\\/g, '/');
      if (n.selfSize > 0 && DSP_FILES.test(url)) {
        bytes += n.selfSize;
        const file = url.slice(url.lastIndexOf('/') + 1);
        const name = `${file}:${n.callFrame.functionName || '(anónima)'}@${n.callFrame.lineNumber + 1}`;
        where.set(name, (where.get(name) ?? 0) + n.selfSize);
      }
      for (const c of n.children) walk(c);
    };
    walk(profile.head);
    const seconds = (blocks * MAX_BLOCK) / SR;
    return {
      kbPerSec: bytes / 1024 / seconds,
      where: [...where].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${(v / 1024 / seconds).toFixed(1)} KB/s`),
    };
  } finally {
    await session.post('HeapProfiler.disable').catch(() => undefined);
    session.disconnect();
  }
}

/**
 * Presupuesto por fixture, en KB por segundo de audio. Lo que queda por debajo
 * de él es lo que asignan las voces AL NACER (objetos de la nota, sus
 * envolventes y filtros: ~2-18 KB/s según el instrumento) y los rediseños de
 * EQ por bloque cuando una curva lo mueve (~6 KB/s por banda). Lo que se cazó
 * eran MB/s: HeapNumbers de doubles que cruzaban `tick`s no inlineados.
 */
const BUDGET = 40;

/**
 * Las excepciones, con su medida de hoy como techo (para que no empeoren
 * sin que nadie lo vea) y el porqué:
 * - `fx-strip-eq`: el EQ de pista (`StripEq`) vive en `kernel-core.ts` y llama
 *   a `Biquad.tick` por muestra: ~3 MB/s. El arreglo es suyo y ya tiene la
 *   herramienta: `Biquad.processBlock` (o `tickAt` si tiene que intercalar).
 * - Los dos del autotune: ~50-80 KB/s por DETECCIÓN de tono (~200/s), no por
 *   muestra: `onDetect`, `pickNote`, `directReset`, `usable` se pasan números
 *   entre sí. El modo Directo llegó a 1,3 MB/s por muestra: `d1`/`d2` se
 *   mezclaban con el double que devolvía `directReset` y se guardaban en
 *   campos; ahora van por `Float64Array` (ver `dHead` en autotune.ts).
 */
const CEILING: Record<string, number> = {
  'fx-strip-eq': 3600,
  'fx-autotune-hard': 120,
  'fx-autotune-formant': 80,
};

describe('basura en dsp/: HeapNumbers que el GC del worklet tenía que recoger', () => {
  for (const f of GOLDEN_FIXTURES) {
    const limit = CEILING[f.name] ?? BUDGET;
    it(`${f.name}: < ${limit} KB/s`, async () => {
      const core = coreFor(f);
      const res = await dspAllocations(core, 1500, limit);
      core.dispose();
      // Con DSP_HEAP_OUT=<archivo> deja el informe por fixture (para medir).
      const out = process.env['DSP_HEAP_OUT'];
      if (out) {
        const line = `${f.name}\t${res.kbPerSec.toFixed(1)}\t${res.where.slice(0, 3).join(' · ')}\n`;
        (await import('node:fs')).appendFileSync(out, line);
      }
      expect(res.kbPerSec, res.where.slice(0, 5).join(' · ')).toBeLessThan(limit);
    }, 30_000);
  }

  it('y la medida muerde: un Biquad.tick sin inlinear sí empaqueta', async () => {
    // Control: el mismo `tick` llamado desde un punto megamórfico (cinco
    // clases detrás: V8 no inlinea ninguna) devuelve un double empaquetado
    // por llamada, y esa asignación cae en filters.ts. Si esto dejara de
    // medir, los presupuestos de arriba no valdrían nada.
    const { Biquad } = await import('../src/dsp/filters');
    class A { tick(x: number): number { return x * 0.5; } }
    class B { tick(x: number): number { return x * 0.25; } }
    class C { tick(x: number): number { return x + 1; } }
    class D { tick(x: number): number { return x - 1; } }
    const bq = new Biquad().lowpass(1000, 0.7, SR);
    const ticks: { tick(x: number): number }[] = [bq, new A(), new B(), new C(), new D()];
    const fake = {
      process(): void {
        let acc = 0;
        for (let i = 0; i < MAX_BLOCK; i++) {
          for (let k = 0; k < ticks.length; k++) acc += ticks[k]!.tick(i * 0.001);
        }
        if (acc === 42) throw new Error('inalcanzable');
      },
    } as unknown as KernelCore;
    const res = await dspAllocations(fake, 1500);
    expect(res.kbPerSec).toBeGreaterThan(200);
  }, 30_000);
});
