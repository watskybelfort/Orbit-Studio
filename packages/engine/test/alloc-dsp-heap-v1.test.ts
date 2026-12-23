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
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SlicerVoice } from '../src/dsp/voices';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';
import { GOLDEN_FIXTURES, type GoldenFixture } from './golden/fixtures';
import { settled } from './heap-settle';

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

/**
 * Bloques de calentamiento antes de medir. El código por muestra se optimiza
 * en unos pocos bloques; el del autotune que corre por DETECCIÓN de tono
 * (`onDetect`, `pickNote`…, ~200 veces por segundo, no 48 000) necesita
 * decenas de segundos de voz para llegar a su código optimizado final: con
 * 1500 bloques (4 s) se mide todavía su JIT a medio hacer —código sin
 * optimizar o compilado con la información de tipos a medias, que empaqueta
 * todos sus doubles—, no su régimen. Medido con historia mezclada: el Directo
 * da ~35 KB/s a los 4 s y ~6 a los 16 s y a los 40.
 *
 * El EQ con un LFO, igual: lee sus parámetros una vez por bloque, y desde que son diecisiete esa lectura sin optimizar pesa
 * 51 KB/s a los 4 s; optimizada, 2.
 */
function warmBlocks(f: GoldenFixture): number {
  return f.name.startsWith('fx-autotune') || f.name === 'inst-nova-default' || f.name === 'fx-eq-smoothing' ? 15_000 : 1500;
}

/** KB asignados por segundo de audio dentro de `src/dsp/**`, y dónde. */
async function dspAllocations(core: KernelCore, blocks: number, budget = Infinity, warm = 1500): Promise<DspAllocations> {
  const l = new Float32Array(MAX_BLOCK);
  const r = new Float32Array(MAX_BLOCK);
  for (let b = 0; b < warm; b++) core.process(l, r, MAX_BLOCK);
  return settled(
    () => sampleOnce(core, l, r, blocks),
    (count) => {
      for (let b = 0; b < count; b++) core.process(l, r, MAX_BLOCK);
    },
    budget,
  );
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
 * Las excepciones, con su medida de hoy como techo (para que no empeoren sin
 * que nadie lo vea) y el porqué. Hoy, ninguna. Las que hubo:
 * - `fx-strip-eq`, 3600 KB/s mientras `StripEq` llamaba a `Biquad.tick` por
 *   muestra; desde que va por `processBlock` mide ~6 KB/s. Con ese techo
 *   pasaba en verde una regresión de 500 veces.
 * - Los dos del autotune, 120 y 80 KB/s: ~50-80 KB/s por DETECCIÓN de tono
 *   (~200/s), de doubles que cruzaban llamadas (`pickNote(midi, hyst)`,
 *   `pushPoint(a, b, c)`, `halfGrain(k, fr)`…) y de campos escritos en cada
 *   detección. Ahora ese estado vive en `ctl` (un `Float64Array`) y las
 *   llamadas pasan los doubles por buffers del módulo (`PICK_IO`, `PT_IO`,
 *   `AT_G`); ver `warmBlocks` para cuánto calentamiento piden.
 */
const CEILING: Record<string, number> = {};

describe('basura en dsp/: HeapNumbers que el GC del worklet tenía que recoger', () => {
  for (const f of GOLDEN_FIXTURES) {
    const limit = CEILING[f.name] ?? BUDGET;
    it(`${f.name}: < ${limit} KB/s`, async () => {
      const core = coreFor(f);
      const res = await dspAllocations(core, 1500, limit, warmBlocks(f));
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

  // Y con alguien mirándolos (PLG-13): los que cuentan cuánto bajan, con el audio de antes y de después.
  // Con más calentamiento: `FxSlot.process` corre por bloque y no por muestra, así que su código optimizado llega más tarde.
  // Medido en la cadena del máster: 71 KB/s a los 4 s, 23 a los 8 y 0 a los 21.
  for (const f of GOLDEN_FIXTURES) {
    const slot = f.build().mixer.flatMap((t) => t.slots).find((s) => s && ['compressor', 'limiter', 'gate', 'autofilter'].includes(s.kind));
    if (!slot) continue;
    it(`${f.name}, vigilado: < ${BUDGET} KB/s`, async () => {
      const core = coreFor(f);
      core.handleMessage({ type: 'watchSlots', slots: [{ slotId: slot.id, tap: 1 }] });
      const res = await dspAllocations(core, 1500, BUDGET, 8000);
      core.dispose();
      expect(res.kbPerSec, res.where.slice(0, 5).join(' · ')).toBeLessThan(BUDGET);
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

/**
 * Lo mismo con la historia del worklet: antes de medir cada fixture, en este
 * mismo proceso han sonado TODOS, intercalados bloque a bloque (instrumentos y
 * efectos de todo tipo, como en un proyecto de verdad). Arriba cada fixture se
 * mide con lo que el proceso ejecutó hasta él, que es una historia más limpia
 * que la del worklet; y que V8 inlinee una llamada o no depende de esa
 * historia (así se escondió en la v3.22 el `tone.tick` del 808: ~0 con una
 * historia, 886 KB/s con otra).
 *
 * Mide el régimen ESTABLE: tras la mezcla, cada fixture vuelve a sonar solo
 * (el calentamiento de `dspAllocations`) antes de medir. Sin ese
 * calentamiento salen MB/s en voces que luego no asignan nada: son los
 * primeros milisegundos tras invalidarse su código optimizado, que corren sin
 * optimizar (y ahí todo double es un HeapNumber). Eso es el JIT recompilando,
 * no basura de régimen, y no se arregla con la forma del código.
 */
describe('basura en dsp/ con historia mezclada (todos los fixtures en el mismo proceso)', () => {
  const cores: KernelCore[] = [];

  beforeAll(() => {
    for (const f of GOLDEN_FIXTURES) cores.push(coreFor(f));
    const l = new Float32Array(MAX_BLOCK);
    const r = new Float32Array(MAX_BLOCK);
    for (let b = 0; b < 400; b++) {
      for (const c of cores) c.process(l, r, MAX_BLOCK);
    }
  }, 60_000);

  afterAll(() => {
    for (const c of cores) c.dispose();
  });

  GOLDEN_FIXTURES.forEach((f, i) => {
    const limit = CEILING[f.name] ?? BUDGET;
    it(`${f.name}: < ${limit} KB/s tras sonar todos`, async () => {
      const res = await dspAllocations(cores[i]!, 1500, limit, warmBlocks(f));
      expect(res.kbPerSec, res.where.slice(0, 5).join(' · ')).toBeLessThan(limit);
    }, 30_000);
  });

  // Sin medir: el fallo iba y venía según cuándo pasara el recolector (dos ventanas de cada ocho, a 3-60 MB/s), y una
  // prueba así también iría y vendría. Lo que lo evita sí se puede mirar.
  it('al callar un instrumento queda una voz suya: sin ella, el recolector hace tirar el código optimizado', () => {
    const f = GOLDEN_FIXTURES.find((x) => x.name === 'inst-slicer-loop')!;
    const core = coreFor(f);
    const inside = core as unknown as { voices: unknown[]; lastBorn: Map<string, unknown> };
    const l = new Float32Array(MAX_BLOCK);
    const r = new Float32Array(MAX_BLOCK);
    let quiet = 0;
    for (let b = 0; b < 1500; b++) {
      core.process(l, r, MAX_BLOCK);
      if (inside.voices.length > 0 || inside.lastBorn.size === 0) continue;
      quiet++;
      expect(inside.lastBorn.get('slicer')).toBeInstanceOf(SlicerVoice);
    }
    expect(quiet).toBeGreaterThan(0);
    // Y no retiene el audio de un sample que se va.
    core.handleMessage({ type: 'collectSamples', keep: [] });
    expect(inside.lastBorn.size).toBe(0);
    core.dispose();
  });
});
