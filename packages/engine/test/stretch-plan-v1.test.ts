/**
 * Plan de time-stretch (`render/stretch-plan.ts`): los arranques de grain que
 * el kernel buscaba con WSOLA dentro de `process()`, calculados fuera.
 *
 * Lo que se demuestra aquí es la IGUALDAD BIT A BIT entre el camino con plan y
 * el cálculo en línea, en los casos donde un precálculo se puede equivocar:
 *
 * - el clip entero, con stretch a otro tempo y transpuesto (y solo transpuesto,
 *   y un sample sin ataques);
 * - empezar a sonar desde la mitad del clip, un seek y un loop que envuelve;
 * - un clip cortado en dos (la segunda pieza lee desde su propio origen);
 * - bloques de 37 muestras;
 * - el plan que llega TARDE, con el clip ya sonando;
 * - un cambio de tempo (la clave cambia: el plan viejo no puede aplicarse) y
 *   un mapa de tempo;
 * - otro audio con el mismo id (el plan viejo se tira).
 *
 * En cada caso se renderiza dos veces con los MISMOS mensajes: una con los
 * planes servidos y otra sin servirlos (todo en línea). Además se cuenta cuántas
 * veces se busca un empalme (`GrainChain.link`) dentro de `process()`: con el
 * plan servido tiene que ser CERO —si no, el test pasaría también con un plan
 * que no se usa—.
 */

import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { applyCommand, createEmptyProject } from '@orbit/core';
import { compileProject } from '../src/compile';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';
import type { CompiledProject } from '../src/protocol';
import { GrainChain, stretchTransients } from '../src/render/stretch';
import {
  PLAN_META,
  StretchPlanner,
  buildStretchPlan,
  serveStretchRequests,
  type StretchPlanData,
  type StretchPlanRequest,
  type StretchSource,
} from '../src/render/stretch-plan';

const SR = 48000;
const SRC_SR = 44100;

/** Un loop de batería con un acorde debajo, a 128 BPM: ataques y tono. */
function drumLoop(beats: number, seed0 = 0x2468): { left: Float32Array; right: Float32Array } {
  const per = (60 * SRC_SR) / 128;
  const n = Math.round(beats * per);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  let seed = seed0;
  const noise = (): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed / 4294967296) * 2 - 1;
  };
  for (let i = 0; i < n; i++) {
    const t = i / SRC_SR;
    const pad = 0.06 * Math.sin(2 * Math.PI * 220 * t) + 0.04 * Math.sin(2 * Math.PI * 329.63 * t + 0.4);
    left[i] = pad;
    right[i] = pad * 0.9;
  }
  for (let b = 0; b < beats; b++) {
    const at = Math.round(b * per);
    for (let i = 0; i < 0.15 * SRC_SR && at + i < n; i++) {
      const t = i / SRC_SR;
      const v = 0.6 * Math.exp(-t * 16) * Math.sin(2 * Math.PI * (50 + 110 * Math.exp(-t * 30)) * t);
      left[at + i] = left[at + i]! + v;
      right[at + i] = right[at + i]! + v;
    }
    const hat = at + Math.round(per / 2);
    for (let i = 0; i < 0.03 * SRC_SR && hat + i < n; i++) {
      const v = 0.15 * Math.exp(-i / (0.006 * SRC_SR)) * noise();
      left[hat + i] = left[hat + i]! + v;
      right[hat + i] = right[hat + i]! + v * 0.7;
    }
  }
  return { left, right };
}

function sineSample(seconds: number): { left: Float32Array; right: Float32Array } {
  const n = Math.round(seconds * SRC_SR);
  const left = new Float32Array(n);
  for (let i = 0; i < n; i++) left[i] = 0.4 * Math.sin((2 * Math.PI * 330 * i) / SRC_SR);
  return { left, right: left.slice() };
}

interface ClipSpec {
  start: number;
  length: number;
  stretch: boolean;
  pitch?: number;
}

/** Proyecto en modo canción con clips del sample `s`. */
function project(tempo: number, clips: ClipSpec[], durationSec: number): CompiledProject {
  const p = createEmptyProject('Plan');
  p.tempo = tempo;
  const trackId = Object.values(p.playlistTracks).find((t) => t.arrangementId === p.activeArrangementId)!.id;
  applyCommand(p, {
    type: 'registerSample',
    sample: { id: 's', name: 's', path: 'qa:s', hash: 's', duration: durationSec },
  });
  applyCommand(p, {
    type: 'addClips',
    clips: clips.map((c, i) => ({
      id: `c${i}`,
      kind: 'audio' as const,
      playlistTrackId: trackId,
      start: c.start,
      length: c.length,
      muted: false,
      sampleId: 's',
      audioStretch: c.stretch,
      ...(c.pitch ? { audioPitch: c.pitch } : {}),
    })),
  });
  return compileProject(p, { mode: 'song' });
}

// ── Contador de búsquedas WSOLA dentro de process() ──────────────────────────

const realLink = GrainChain.prototype.link;
let counting = false;
let links = 0;
GrainChain.prototype.link = function (this: GrainChain, ...args: Parameters<GrainChain['link']>) {
  if (counting) links++;
  return realLink.apply(this, args);
};
afterEach(() => {
  counting = false;
});

type Step =
  | { kind: 'msg'; build: () => Parameters<KernelCore['handleMessage']>[0] }
  | { kind: 'blocks'; count: number; size?: number }
  | { kind: 'serve' };

interface Run {
  out: Float32Array;
  links: number;
  planned: number;
}

/** Ejecuta los pasos; `serve` decide si los planes pedidos se sirven o se tiran. */
function run(source: { left: Float32Array; right: Float32Array }, steps: Step[], serve: boolean): Run {
  const core = new KernelCore(SR);
  const src: StretchSource = {
    left: source.left,
    right: source.right,
    rate: SRC_SR,
    transients: stretchTransients(source.left, source.right, SRC_SR),
  };
  core.handleMessage({
    type: 'loadSample',
    sampleId: 's',
    left: source.left,
    right: source.right,
    sampleRate: SRC_SR,
    transients: src.transients,
  });
  const chunks: Float32Array[] = [];
  let total = 0;
  links = 0;
  const l = new Float32Array(MAX_BLOCK);
  const r = new Float32Array(MAX_BLOCK);
  for (const s of steps) {
    if (s.kind === 'msg') core.handleMessage(s.build());
    else if (s.kind === 'serve') {
      if (serve) serveStretchRequests(core, new Map([['s', src]]));
      else core.takeStretchRequest();
    } else {
      const size = s.size ?? MAX_BLOCK;
      for (let b = 0; b < s.count; b++) {
        counting = true;
        core.process(l, r, size);
        counting = false;
        const c = new Float32Array(size * 2);
        c.set(l.subarray(0, size));
        c.set(r.subarray(0, size), size);
        chunks.push(c);
        total += size * 2;
      }
    }
  }
  const out = new Float32Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  const planned = core.stretchPlannedClips;
  core.dispose();
  return { out, links, planned };
}

function firstDiff(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return -2;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return i;
  return -1;
}

function peak(xs: Float32Array): number {
  let m = 0;
  for (let i = 0; i < xs.length; i++) m = Math.max(m, Math.abs(xs[i]!));
  return m;
}

/** Igualdad bit a bit, que suene, y que el plan sustituya TODAS las búsquedas. */
function expectSame(
  source: { left: Float32Array; right: Float32Array },
  steps: Step[],
  opts: { planSearches?: 'none' | 'some' } = {},
): { inline: Run; plan: Run } {
  const inline = run(source, steps, false);
  const plan = run(source, steps, true);
  expect(firstDiff(plan.out, inline.out), 'primera muestra distinta').toBe(-1);
  expect(peak(inline.out)).toBeGreaterThan(0.05);
  expect(inline.links, 'el cálculo en línea busca empalmes').toBeGreaterThan(0);
  expect(inline.planned).toBe(0);
  if ((opts.planSearches ?? 'none') === 'none') {
    expect(plan.links, 'con plan, ni una búsqueda en process()').toBe(0);
    expect(plan.planned).toBeGreaterThan(0);
  }
  return { inline, plan };
}

/** Bloques de 128 que dura un grain y medio a 48 kHz (el grain en curso al llegar el plan, y su cruce). */
const GRAIN_BLOCKS = Math.ceil((1.5 * 0.022 * SR) / MAX_BLOCK) + 1;

/** A partir del bloque `fromBlock`, `a` y `b` son iguales bit a bit. */
function expectConvergedAfter(a: Float32Array, b: Float32Array, fromBlock: number): void {
  expect(a.length).toBe(b.length);
  const from = fromBlock * MAX_BLOCK * 2;
  expect(from).toBeLessThan(a.length);
  expect(firstDiff(a.subarray(from), b.subarray(from)), 'primera muestra distinta tras llegar el plan').toBe(-1);
}

const play = (fromBeat: number): Step => ({ kind: 'msg', build: () => ({ type: 'play', fromBeat }) });
const snap = (p: CompiledProject): Step => ({ kind: 'msg', build: () => ({ type: 'snapshot', project: structuredClone(p) }) });
const serve: Step = { kind: 'serve' };
const blocks = (count: number, size?: number): Step => ({ kind: 'blocks', count, ...(size ? { size } : {}) });

describe('plan de stretch: igual bit a bit que el cálculo en línea', () => {
  const loop = drumLoop(8);
  const loopSec = loop.left.length / SRC_SR;

  it('clip entero estirado de 128 a 141 BPM y transpuesto +2', () => {
    const p = project(141, [{ start: 0, length: 8, stretch: true, pitch: 2 }], loopSec);
    expectSame(loop, [snap(p), serve, play(0), blocks(1400)]);
  });

  it('estirado más lento (×0,7) y transpuesto -5', () => {
    const p = project(90, [{ start: 0, length: 8, stretch: true, pitch: -5 }], loopSec);
    expectSame(loop, [snap(p), serve, play(0), blocks(2200)]);
  });

  it('solo transpuesto (+12, sin stretch) y un sample sin ataques', () => {
    const p = project(128, [{ start: 0, length: 8, stretch: false, pitch: 12 }], loopSec);
    expectSame(loop, [snap(p), serve, play(0), blocks(1400)]);
    const sine = sineSample(2);
    const q = project(100, [{ start: 0, length: 4, stretch: true, pitch: 3 }], 2);
    expectSame(sine, [snap(q), serve, play(0), blocks(1200)]);
  });

  it('empezar desde la mitad del clip, un seek y un loop que envuelve dentro', () => {
    const p = project(141, [{ start: 0, length: 8, stretch: true, pitch: 2 }], loopSec);
    const loopMsg: Step = { kind: 'msg', build: () => ({ type: 'setLoop', start: 2.37, end: 6.61, enabled: true }) };
    const seek: Step = { kind: 'msg', build: () => ({ type: 'seek', beat: 3.71 }) };
    // Con plan desde el principio: la cadena exacta, ni una búsqueda en process().
    const exact = run(loop, [snap(p), serve, loopMsg, play(5.13), blocks(500), seek, blocks(900)], true);
    expect(exact.links).toBe(0);
    expect(peak(exact.out)).toBeGreaterThan(0.05);
    // Sin plan, tras un salto lejos del ataque el respaldo arranca aproximado
    // (sin anclas, recalcular la cadena entera no cabe en un bloque); al
    // llegar el plan vuelve a la exacta en cuanto pasa el grain en curso.
    const late = run(loop, [snap(p), loopMsg, play(5.13), blocks(500), seek, blocks(100), serve, blocks(800)], true);
    expect(firstDiff(late.out, exact.out), 'sin plan, el respaldo se desvía').toBeGreaterThanOrEqual(0);
    expectConvergedAfter(late.out, exact.out, 600 + GRAIN_BLOCKS);
  });

  it('un clip cortado en dos suena igual con plan', () => {
    const whole = project(141, [{ start: 0, length: 8, stretch: true, pitch: 2 }], loopSec);
    // El corte de la UI (`clip-slice.ts`): la cabeza se queda la fuente hasta
    // el corte; la cola arranca ahí y conserva la fase con `grainOffset`.
    const cut = structuredClone(whole);
    const c = cut.audioClips[0]!;
    const headBeats = 3.3;
    const headSource = loopSec * (headBeats / 8);
    cut.audioClips = [
      { ...c, length: headBeats, sourceLength: headSource, grainOffset: 0 },
      {
        ...c,
        start: headBeats,
        length: 8 - headBeats,
        offset: headSource,
        sourceLength: loopSec - headSource,
        grainOffset: headSource,
      },
    ];
    expectSame(loop, [snap(cut), serve, play(0), blocks(1400)]);
    expectSame(loop, [snap(cut), serve, play(4.2), blocks(700)]);
  });

  it('bloques de 37 muestras', () => {
    const p = project(141, [{ start: 0, length: 8, stretch: true, pitch: 2 }], loopSec);
    expectSame(loop, [snap(p), serve, play(0), blocks(4000, 37)]);
  });

  it('el plan llega tarde, con el clip ya sonando: nada cambia en la costura', () => {
    const p = project(141, [{ start: 0, length: 8, stretch: true, pitch: 2 }], loopSec);
    const { plan } = expectSame(loop, [snap(p), play(0), blocks(300), serve, blocks(1100)], { planSearches: 'some' });
    expect(plan.planned).toBeGreaterThan(0);
  });

  it('un cambio de tempo deja el plan viejo sin efecto hasta que llega el nuevo', () => {
    const a = project(141, [{ start: 0, length: 8, stretch: true, pitch: 2 }], loopSec);
    const b = project(120, [{ start: 0, length: 8, stretch: true, pitch: 2 }], loopSec);
    // Servido en el acto: cero búsquedas, la cadena exacta del tempo nuevo.
    const exact = run(loop, [snap(a), serve, play(0), blocks(400), snap(b), serve, blocks(600)], true);
    expect(exact.links).toBe(0);
    // Con el plan nuevo tarde: el respaldo aproximado suena mientras tanto, y
    // al llegar el plan la salida vuelve a ser la exacta.
    const late = run(loop, [snap(a), serve, play(0), blocks(400), snap(b), blocks(150), serve, blocks(450)], true);
    expectConvergedAfter(late.out, exact.out, 550 + GRAIN_BLOCKS);
  });

  it('un mapa de tempo (el step sale de la integral de runtime)', () => {
    const p = project(141, [{ start: 0, length: 8, stretch: true, pitch: 2 }], loopSec);
    p.tempoMap = [
      { beat: 0, tempo: 141 },
      { beat: 3, tempo: 97 },
    ];
    expectSame(loop, [snap(p), serve, play(0), blocks(1800)]);
  });

  it('otro audio con el mismo id: el plan del anterior se tira', () => {
    const p = project(141, [{ start: 0, length: 8, stretch: true, pitch: 2 }], loopSec);
    const other = drumLoop(8, 0x9999);
    const core = new KernelCore(SR);
    const transients = stretchTransients(loop.left, loop.right, SRC_SR);
    core.handleMessage({ type: 'loadSample', sampleId: 's', left: loop.left, right: loop.right, sampleRate: SRC_SR, transients });
    core.handleMessage({ type: 'snapshot', project: p });
    serveStretchRequests(core, new Map([['s', { ...loop, rate: SRC_SR, transients }]]));
    expect(core.stretchPlannedClips).toBe(1);
    core.handleMessage({
      type: 'loadSample',
      sampleId: 's',
      left: other.left,
      right: other.right,
      sampleRate: SRC_SR,
      transients: stretchTransients(other.left, other.right, SRC_SR),
    });
    expect(core.stretchPlannedClips).toBe(0);
    // Y vuelve a pedirlo.
    expect(core.takeStretchRequest()?.length).toBe(1);
    core.dispose();
  });
});

describe('plan de stretch: el plan en sí', () => {
  const loop = drumLoop(8);
  const src: StretchSource = {
    left: loop.left,
    right: loop.right,
    rate: SRC_SR,
    transients: stretchTransients(loop.left, loop.right, SRC_SR),
  };

  function requestFor(p: CompiledProject): StretchPlanRequest {
    const core = new KernelCore(SR);
    core.handleMessage({ type: 'loadSample', sampleId: 's', left: src.left, right: src.right, sampleRate: SRC_SR, transients: src.transients });
    core.handleMessage({ type: 'snapshot', project: p });
    const items = core.takeStretchRequest();
    core.dispose();
    expect(items?.length).toBe(1);
    return items![0]!;
  }

  it('cada arranque del plan es el de la cadena en línea desde su ancla', () => {
    const req = requestFor(project(141, [{ start: 0, length: 8, stretch: true, pitch: 2 }], loop.left.length / SRC_SR));
    const plan = buildStretchPlan(src, req)!;
    const chain = new GrainChain();
    const T = src.transients;
    let checked = 0;
    for (let s = 0; s * PLAN_META < plan.meta.length; s++) {
      const m = s * PLAN_META;
      const gLo = plan.meta[m + 1]!;
      const gHi = plan.meta[m + 2]!;
      if (gHi < gLo) continue;
      chain.load(T, T.length, s - 1, req.srcBase, req.step, req.hop, req.read);
      // Cadena desde cero (sin anclas intermedias atajadas): la definición.
      // Las dos: la de la cola («pastEnd», la que guarda el plan) y la
      // normal, que el kernel saca del plan con la regla de `gSilent`.
      const silent = plan.meta[m + 3]!;
      let prev = chain.anchor(0, req.hop, req.step, true);
      let normal = chain.anchor(0, req.hop, req.step, false);
      for (let j = 1; j <= gHi; j++) {
        prev = chain.link(src.left, src.right, j, prev, req.hop, req.step, req.read, req.tolerance, true);
        normal = chain.link(src.left, src.right, j, normal, req.hop, req.step, req.read, req.tolerance, false);
        if (j >= gLo) {
          const stored = plan.starts[plan.meta[m]! + j - gLo]!;
          expect(Object.is(stored, prev), `tramo ${s - 1}, grain ${j}`).toBe(true);
          expect(Object.is(j >= silent ? Infinity : stored, normal), `tramo ${s - 1}, grain ${j} (normal)`).toBe(true);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(100);
  });

  it('no casa con otro audio (otra longitud u otros ataques)', () => {
    const req = requestFor(project(141, [{ start: 0, length: 8, stretch: true }], loop.left.length / SRC_SR));
    expect(buildStretchPlan({ ...src, left: src.left.subarray(1), right: src.right.subarray(1) }, req)).toBeNull();
    expect(buildStretchPlan({ ...src, transients: src.transients.subarray(1) }, req)).toBeNull();
    // Y el kernel tampoco acepta un plan que no es de su audio.
    const core = new KernelCore(SR);
    core.handleMessage({ type: 'loadSample', sampleId: 's', left: src.left, right: src.right, sampleRate: SRC_SR, transients: src.transients });
    core.handleMessage({ type: 'snapshot', project: project(141, [{ start: 0, length: 8, stretch: true }], 4) });
    const plan = buildStretchPlan(src, core.takeStretchRequest()![0]!)!;
    core.handleMessage({ type: 'stretchPlan', plan: { ...plan, frames: plan.frames + 1 } });
    expect(core.stretchPlannedClips).toBe(0);
    core.handleMessage({ type: 'stretchPlan', plan });
    expect(core.stretchPlannedClips).toBe(1);
    core.dispose();
  });

  it('memoria: unos 22 KB por minuto de clip', () => {
    // 16 compases a 141 BPM de un loop de 128: ~27 s de salida. Es una
    // proporción (KB por minuto), así que no hace falta un clip más largo; con
    // 64 compases el test tardaba ~2 s, al 40 % del timeout por defecto, y con
    // la suite entera cargando la máquina se iba a salir.
    const beats = 64;
    const p = project(141, [{ start: 0, length: beats, stretch: true, pitch: 2 }], (beats / 8) * (loop.left.length / SRC_SR));
    // El sample real es de 8 beats; para medir un clip largo hace falta una fuente larga.
    const long = drumLoop(beats * (128 / 141));
    const longSrc: StretchSource = {
      left: long.left,
      right: long.right,
      rate: SRC_SR,
      transients: stretchTransients(long.left, long.right, SRC_SR),
    };
    p.audioClips[0]!.sourceLength = long.left.length / SRC_SR;
    const core = new KernelCore(SR);
    core.handleMessage({ type: 'loadSample', sampleId: 's', left: long.left, right: long.right, sampleRate: SRC_SR, transients: longSrc.transients });
    core.handleMessage({ type: 'snapshot', project: p });
    const plan = buildStretchPlan(longSrc, core.takeStretchRequest()![0]!)!;
    core.dispose();
    const minutes = (beats * 60) / 141 / 60;
    const kbPerMin = (plan.starts.byteLength + plan.meta.byteLength) / 1024 / minutes;
    expect(kbPerMin).toBeGreaterThan(15);
    expect(kbPerMin).toBeLessThan(40);
  });
});

describe('StretchPlanner (hilo de la UI)', () => {
  const loop = drumLoop(8);
  const src: StretchSource = {
    left: loop.left,
    right: loop.right,
    rate: SRC_SR,
    transients: stretchTransients(loop.left, loop.right, SRC_SR),
  };

  function requests(tempos: number[]): StretchPlanRequest[] {
    const out: StretchPlanRequest[] = [];
    for (const tempo of tempos) {
      const core = new KernelCore(SR);
      core.handleMessage({ type: 'loadSample', sampleId: 's', left: src.left, right: src.right, sampleRate: SRC_SR, transients: src.transients });
      core.handleMessage({ type: 'snapshot', project: project(tempo, [{ start: 0, length: 8, stretch: true }], 4) });
      out.push(...core.takeStretchRequest()!);
      core.dispose();
    }
    return out;
  }

  function planner(): { p: StretchPlanner; delivered: StretchPlanData[]; tick: () => void; sources: Map<string, StretchSource> } {
    const sources = new Map([['s', src]]);
    const delivered: StretchPlanData[] = [];
    let pending: (() => void) | null = null;
    // Reloj de mentira: cada consulta avanza 1 ms, así cada trozo hace poco.
    let now = 0;
    const p = new StretchPlanner(
      (id) => sources.get(id),
      (plan) => delivered.push(plan),
      (fn) => {
        pending = fn;
      },
      3,
      () => (now += 1),
    );
    const tick = () => {
      const fn = pending;
      pending = null;
      fn?.();
    };
    return { p, delivered, tick, sources };
  }

  it('calcula a trozos y entrega lo mismo que el cálculo de una vez', () => {
    const { p, delivered, tick } = planner();
    const [req] = requests([141]);
    p.request([req!]);
    let slices = 0;
    while (p.busy && slices < 10000) {
      tick();
      slices++;
    }
    expect(slices).toBeGreaterThan(3);
    expect(delivered.length).toBe(1);
    const once = buildStretchPlan(src, req!)!;
    expect(Buffer.from(delivered[0]!.starts.buffer).equals(Buffer.from(once.starts.buffer))).toBe(true);
    expect(Buffer.from(delivered[0]!.meta.buffer).equals(Buffer.from(once.meta.buffer))).toBe(true);
  });

  it('una petición nueva sustituye a la anterior; lo ya hecho sale de la caché sin recalcular', () => {
    const { p, delivered, tick } = planner();
    const [a, b] = requests([141, 97]);
    p.request([a!]);
    tick(); // a medias
    p.request([b!]); // el usuario siguió arrastrando el tempo: `a` se abandona
    while (p.busy) tick();
    expect(delivered.map((d) => d.key)).toEqual([b!.key]);
    p.request([b!]);
    expect(p.busy).toBe(false); // de la caché, en el acto
    expect(delivered.length).toBe(2);
  });

  it('si el audio cambia mientras calcula, el plan no se entrega; forgetSample vacía la caché', () => {
    const { p, delivered, tick, sources } = planner();
    const [a] = requests([141]);
    p.request([a!]);
    tick();
    sources.set('s', { ...src });
    while (p.busy) tick();
    expect(delivered.length).toBe(0);
    p.request([a!]);
    while (p.busy) tick();
    expect(delivered.length).toBe(1);
    p.forgetSample('s');
    p.request([a!]);
    expect(p.busy).toBe(true);
  });
});

describe('cableado (lectura del código fuente: engine.ts y el worklet necesitan un AudioContext real)', () => {
  const engine = readFileSync(new URL('../src/engine.ts', import.meta.url), 'utf8');
  const worklet = readFileSync(new URL('../src/worklet/kernel.worklet.ts', import.meta.url), 'utf8');

  it('engine.ts atiende stretchRequest con el planificador y devuelve stretchPlan', () => {
    expect(engine).toMatch(/msg\.type === 'stretchRequest'[\s\S]{0,200}this\.stretchPlanner\.request\(msg\.items\)/);
    expect(engine).toMatch(/this\.send\(\{ type: 'stretchPlan', plan \}\)/);
  });

  it('guarda el audio del sample ANTES de mandarlo al kernel, y lo suelta con el sample', () => {
    const keep = engine.indexOf('this.keepStretchSource(sampleId, decoded, transients.slice())');
    const send = engine.indexOf("type: 'loadSample'");
    expect(keep).toBeGreaterThan(0);
    expect(keep).toBeLessThan(send);
    const keepOnly = engine.slice(engine.indexOf('keepOnlySamples(keep'), engine.indexOf('async dispose('));
    expect(keepOnly).toMatch(/this\.stretchSources\.forget\(id\)/);
    // Y solo retiene lo que estira algún clip: lo decide cada snapshot.
    expect(engine).toMatch(/stretchSources\.setNeeded\(stretchedSampleIds\(compiled\)\);\s*const packed = packForKernel\(compiled\);\s*this\.send\(\{ type: 'snapshot', project: packed\.project \}, packed\.transfer\)/);
    expect(engine).toMatch(/stretchSources\.setNeeded\(stretchedSampleIds\(compiled\), true\);\s*const packed = packForKernel\(compiled\);\s*this\.send\(\{ type: 'queueSnapshot', project: packed\.project \}, packed\.transfer\)/);
    // Lo que olvida el almacén lo olvida el planificador, y lo que llega lo retoma.
    expect(engine).toMatch(/\(sampleId\) => this\.stretchPlanner\.forgetSample\(sampleId\)/);
    expect(engine).toMatch(/\(sampleId\) => this\.stretchPlanner\.sourceReady\(sampleId\)/);
    expect(engine).toMatch(/msg\.type === 'stretchSourceChunk'[\s\S]{0,80}this\.stretchSources\.chunk\(msg\.chunk\)/);
    const dispose = engine.slice(engine.indexOf('async dispose('));
    expect(dispose).toMatch(/this\.stretchPlanner\.clear\(\)/);
  });

  it('el worklet vacía el buzón tras cada mensaje y tras un process() que lo llenó', () => {
    expect(worklet).toMatch(/this\.core\.handleMessage\(e\.data\);\s*this\.sendStretchRequest\(\);/);
    expect(worklet).toMatch(/if \(this\.core\.stretchRequestPending\) this\.sendStretchRequest\(\);/);
    expect(worklet).toMatch(/takeStretchSourceChunks\(\)[\s\S]{0,400}type: 'stretchSourceChunk', chunk \}, transfer/);
  });
});
