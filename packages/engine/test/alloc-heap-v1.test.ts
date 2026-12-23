/**
 * Basura en el hilo de audio, medida con el perfilador de heap de V8.
 *
 * `audio-thread-alloc-v1.test.ts` cuenta vistas y cortes de `Float32Array`
 * (parcheando el prototype) y `stretch-wsola-v1.test.ts` los constructores de
 * typed arrays. Ninguno de los dos puede ver la basura que de verdad hacía
 * saltar el GC del worklet (perfil por CDP: «(garbage collector)» de 150 a
 * 190 ms en cada perfil de 12-15 s): los NÚMEROS. Un número con decimales que
 * cruza una llamada que el JIT no inlina —como argumento o como valor de
 * vuelta— se empaqueta en un HeapNumber nuevo. No hay `new`, no hay `[]`, no
 * hay nada que una regla de lint o un parche de prototype pueda cazar, y con
 * seis clips estirados eran ~13,7 MB/s (cuatro argumentos de `readGrainPair`
 * por muestra y por clip).
 *
 * Aquí se mide de verdad: `HeapProfiler.startSampling` con los objetos que
 * recoge el GC incluidos (si no, solo se verían los que sobreviven), y se
 * suma lo que se asigna DENTRO de código del kernel (`kernel-core.ts` y
 * `render/stretch*.ts`). Lo que asignan las voces y los efectos (`dsp/**`)
 * se mide aparte en el informe, no aquí: es de otro módulo.
 *
 * El perfilador muestrea (de media un objeto cada `INTERVAL` bytes), así que
 * el umbral es un presupuesto, no un cero: 1 KB por segundo de audio, cuando
 * lo que se cazó eran de 18 KB/s a 13 700 KB/s. El último test comprueba que
 * la medida muerde con un caso que asigna de verdad.
 */

import { Session } from 'node:inspector/promises';
import { describe, expect, it } from 'vitest';
import { applyCommand, createEmptyProject, defaultEffectParams } from '@orbit/core';
import { compileProject } from '../src/compile';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';
import type { CompiledProject } from '../src/protocol';
import { stretchTransients } from '../src/render/stretch';
import { serveStretchRequests } from '../src/render/stretch-plan';
import { GOLDEN_FIXTURES } from './golden/fixtures';

const SR = 48000;
const SRC_SR = 44100;
const INTERVAL = 64;
/** Archivos cuya asignación cuenta como «del kernel». */
const KERNEL_FILES = /(kernel-core|render\/stretch(-plan)?)\.ts/;

interface ProfileNode {
  callFrame: { functionName: string; url: string };
  selfSize: number;
  children: ProfileNode[];
}

/** KB asignados por segundo de audio dentro de código del kernel, y dónde. */
async function kernelAllocations(
  core: KernelCore,
  blocks: number,
  files: RegExp = KERNEL_FILES,
  /** Funciones cuya asignación NO cuenta (las de un evento, no las de un bloque). */
  ignore: RegExp = /^$/,
  /** Por encima de esto se mide otra vez (ver abajo); por debajo, ya pasa. */
  budget = 1,
): Promise<{ kbPerSec: number; where: string[] }> {
  const l = new Float32Array(MAX_BLOCK);
  const r = new Float32Array(MAX_BLOCK);
  // Calentamiento: que el JIT optimice antes de medir (en el worklet, el
  // régimen que importa es el estable). V8 compila en un hilo de fondo, y el
  // código sin optimizar sí empaqueta: con la máquina cargada llegaba DESPUÉS
  // del calentamiento, y esto fallaba tres veces de cada cuatro sin que nadie
  // hubiera tocado nada. Las pausas le dejan acabar.
  const warmUp = async (count: number): Promise<void> => {
    for (let b = 0; b < count; b++) {
      core.process(l, r, MAX_BLOCK);
      if (b % 500 === 499) await new Promise((done) => setTimeout(done, 20));
    }
  };
  await warmUp(1500);
  // Si la medida se pasa del presupuesto, otra más y vale la menor: una basura
  // de verdad sale en todas. Solo se repite cuando hace falta: medir siempre
  // dos veces duplicaba el perfilador de heap y ahogaba a otros tests.
  let best = await sampleOnce(core, l, r, blocks, files, ignore);
  for (let again = 0; again < 2 && best.kbPerSec >= budget; again++) {
    await warmUp(500);
    const next = await sampleOnce(core, l, r, blocks, files, ignore);
    if (next.kbPerSec < best.kbPerSec) best = next;
  }
  return best;
}

async function sampleOnce(
  core: KernelCore,
  l: Float32Array,
  r: Float32Array,
  blocks: number,
  files: RegExp,
  ignore: RegExp,
): Promise<{ kbPerSec: number; where: string[] }> {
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
      if (n.selfSize > 0 && files.test(n.callFrame.url.replace(/\\/g, '/')) && !ignore.test(n.callFrame.functionName)) {
        bytes += n.selfSize;
        const name = `${n.callFrame.functionName || '(anónima)'} (${n.callFrame.url.split(/[\\/]/).pop()})`;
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

function loop(): { left: Float32Array; right: Float32Array } {
  const n = Math.round((8 * 60 * SRC_SR) / 128);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = 0.1 * Math.sin((2 * Math.PI * 220 * i) / SRC_SR);
    left[i] = v;
    right[i] = v * 0.9;
  }
  for (let b = 0; b < 8; b++) {
    const at = Math.round((b * 60 * SRC_SR) / 128);
    for (let i = 0; i < 4000; i++) {
      const v = 0.5 * Math.exp(-i / 800) * Math.sin(i / 20);
      left[at + i] = left[at + i]! + v;
      right[at + i] = right[at + i]! + v;
    }
  }
  return { left, right };
}

/** Seis pistas con clips estirados a 141 y +2 st, como el proyecto perfilado en vivo. */
function stretchedProject(): CompiledProject {
  const p = createEmptyProject('Basura');
  p.tempo = 141;
  const tracks = Object.values(p.playlistTracks).filter((t) => t.arrangementId === p.activeArrangementId);
  const src = loop();
  applyCommand(p, {
    type: 'registerSample',
    sample: { id: 's', name: 's', path: 'qa:s', hash: 's', duration: src.left.length / SRC_SR },
  });
  const clips = [];
  for (let c = 0; c < 6; c++) {
    for (let at = 0; at < 64; at += 8) {
      clips.push({
        id: `c${c}-${at}`,
        kind: 'audio' as const,
        playlistTrackId: tracks[c % tracks.length]!.id,
        start: at,
        length: 8,
        muted: false,
        sampleId: 's',
        audioStretch: true,
        audioPitch: 2,
      });
    }
  }
  applyCommand(p, { type: 'addClips', clips });
  return compileProject(p, { mode: 'song' });
}

function coreWith(project: CompiledProject, plan: boolean): KernelCore {
  const core = new KernelCore(SR);
  const src = loop();
  const transients = stretchTransients(src.left, src.right, SRC_SR);
  core.handleMessage({ type: 'loadSample', sampleId: 's', left: src.left, right: src.right, sampleRate: SRC_SR, transients });
  core.handleMessage({ type: 'snapshot', project });
  if (plan) serveStretchRequests(core, (id) => core.stretchSource(id));
  else core.takeStretchRequest();
  core.handleMessage({ type: 'play', fromBeat: 0 });
  return core;
}

describe('basura en process(): HeapNumbers e iteradores que el GC del worklet tenía que recoger', () => {
  it('seis clips estirados y transpuestos, con su plan: < 1 KB/s (antes 13 700 KB/s)', async () => {
    const core = coreWith(stretchedProject(), true);
    expect(core.stretchPlannedClips).toBeGreaterThan(0);
    const res = await kernelAllocations(core, 3000);
    core.dispose();
    expect(res.kbPerSec, res.where.join(' · ')).toBeLessThan(1);
  }, 30_000);

  it('la escucha de un loop estirado, en bucle y con el tema sonando: < 1 KB/s', async () => {
    const p = createEmptyProject('Escucha');
    p.tempo = 141;
    const core = coreWith(compileProject(p, { mode: 'song' }), false);
    core.handleMessage({
      type: 'previewSample',
      sampleId: 's',
      gain: 0.83,
      fit: { ratio: 141 / 128, pitch: 2, from: 0.01, period: (2 * 240) / 141, atBar: true },
    });
    serveStretchRequests(core, (id) => core.stretchSource(id));
    const res = await kernelAllocations(core, 3000);
    core.dispose();
    expect(res.kbPerSec, res.where.join(' · ')).toBeLessThan(1);
  }, 30_000);

  it('automatización, loop que envuelve y transporte en marcha: < 1 KB/s (antes ~50 KB/s)', async () => {
    const p = stretchedProject();
    // Sin clips: solo el transporte, el disparo de eventos (`triggerRange`,
    // que recibía tres números por bloque) y dos curvas de automatización
    // (`applyAutomation`, que creaba un iterador por bloque).
    p.audioClips = [];
    p.automation = [
      { startBeat: 0, step: 1 / 32, values: Array.from({ length: 512 }, (_, i) => 0.5 + 0.4 * Math.sin(i / 9)), target: { scope: 'mixer', trackIndex: 1, key: 'volume' } },
      { startBeat: 0, step: 1 / 32, values: Array.from({ length: 512 }, (_, i) => Math.sin(i / 13)), target: { scope: 'mixer', trackIndex: 1, key: 'pan' } },
    ];
    const core = new KernelCore(SR);
    core.handleMessage({ type: 'snapshot', project: p });
    core.handleMessage({ type: 'setLoop', start: 0.5, end: 3.25, enabled: true });
    core.handleMessage({ type: 'play', fromBeat: 0.5 });
    const res = await kernelAllocations(core, 3000);
    core.dispose();
    expect(res.kbPerSec, res.where.join(' · ')).toBeLessThan(1);
  }, 30_000);

  it('y la medida muerde: el respaldo en línea del stretch sí asigna (el plan es lo que lo evita)', async () => {
    // Sin plan, cada empalme WSOLA cruza `GrainChain.link` con números con
    // decimales: unos 30 KB/s. Es el régimen de los primeros instantes, hasta
    // que el plan llega del hilo de la UI; aquí sirve de control de que el
    // perfilador ve la basura del kernel.
    const core = coreWith(stretchedProject(), false);
    const res = await kernelAllocations(core, 3000);
    core.dispose();
    expect(res.kbPerSec).toBeGreaterThan(5);
  }, 30_000);
});

describe('basura en process(): voces y EQ de pista (v3.22)', () => {
  it('las voces reciben sus ganancias por `Voice.gains`: una batería sonando, < 1 KB/s en el kernel (antes ~46 KB/s)', async () => {
    // Dos números por voz y bloque cruzaban `voice.render(…, gainL, gainR)`,
    // una llamada megamórfica que nunca se inlina: dos HeapNumbers cada vez.
    const fixture = GOLDEN_FIXTURES.find((f) => f.name === 'inst-drums-kit0')!;
    const project = fixture.build();
    const core = new KernelCore(SR);
    core.handleMessage({ type: 'snapshot', project });
    core.handleMessage({ type: 'setLoop', start: 0, end: project.lengthBeats, enabled: true });
    core.handleMessage({ type: 'play', fromBeat: 0 });
    // Lo que nace con cada nota (la voz, su entrada en la lista) es un objeto
    // por evento, firmado en el código (`spawnVoice`, `triggerRange`): no cuenta.
    const res = await kernelAllocations(core, 3000, KERNEL_FILES, /^(spawnVoice|triggerRange)$/);
    core.dispose();
    expect(res.kbPerSec, res.where.join(' · ')).toBeLessThan(1);
  }, 30_000);

  it('el EQ de pista (`StripEq`) por bloques y un clip de audio sonando: < 1 KB/s en los filtros (antes ~3 MB/s), < 32 en el kernel (antes ~800)', async () => {
    // Tres `Biquad.tick` anidados por muestra y canal: los que el JIT no
    // inlina empaquetan entrada y salida. Sin voces ni efectos, para que lo
    // que se mida sea solo la pista y su EQ.
    const p = stretchedProject();
    const src = loop();
    p.audioClips = [{ start: 0, length: 8, sampleId: 's', offset: 0, gain: 1, mixerTrack: 1, stretch: false }];
    const track = p.mixer[1]!;
    track.eqLow = 4;
    track.eqMid = -3;
    track.eqHigh = 5;
    const core = new KernelCore(SR);
    core.handleMessage({ type: 'loadSample', sampleId: 's', left: src.left, right: src.right, sampleRate: SRC_SR });
    core.handleMessage({ type: 'snapshot', project: p });
    core.handleMessage({ type: 'setLoop', start: 0, end: 8, enabled: true });
    core.handleMessage({ type: 'play', fromBeat: 0 });
    const res = await kernelAllocations(core, 3000, /(kernel-core|dsp\/filters)\.ts/, /^$/, 32);
    core.dispose();
    const filters = res.where.filter((w) => w.includes('(filters.ts)'));
    const filtersKb = filters.reduce((s, w) => s + Number(/: ([\d.]+) KB\/s/.exec(w)![1]), 0);
    // Los biquads del EQ, que con `tick` por muestra eran ~3 MB/s.
    expect(filtersKb, filters.join(' · ')).toBeLessThan(1);
    // El kernel entero con el clip: ~800 KB/s mientras el bucle de clips
    // mezclaba un 0 entero con doubles por muestra. Lo que queda (de 1 a
    // 17 KB/s según el humor del JIT, medido) son uno o dos HeapNumbers por bloque
    // que no se deja localizar: un techo que muerde lo de antes sin
    // volverse intermitente.
    expect(res.kbPerSec, res.where.join(' · ')).toBeLessThan(32);
  }, 30_000);
});

describe('basura en process(): automatización sobre un efecto (02-A1)', () => {
  /** Delay en la pista 1 con una curva sobre su `feedback`. */
  function delayCore(values: number[]): KernelCore {
    const p = stretchedProject();
    p.audioClips = [];
    p.mixer[1]!.slots[0] = {
      id: 'dly',
      kind: 'delay',
      enabled: true,
      mix: 0.5,
      params: { ...defaultEffectParams('delay') },
    };
    p.automation = [
      { startBeat: 0, step: 1 / 32, values, target: { scope: 'effect', trackIndex: 1, slotIndex: 0, key: 'feedback' } },
    ];
    const core = new KernelCore(SR);
    core.handleMessage({ type: 'snapshot', project: p });
    core.handleMessage({ type: 'setLoop', start: 0, end: 8, enabled: true });
    core.handleMessage({ type: 'play', fromBeat: 0 });
    return core;
  }
  const FX_FILES = /(kernel-core|dsp\/effects)\.ts/;

  it('una curva PLANA no rehace el `setParams` del efecto en ningún bloque (antes, en todos)', () => {
    const core = delayCore(Array.from({ length: 256 }, () => 0.42));
    const unit = (core as unknown as { effects: Map<string, { setParams: (p: unknown) => void }> }).effects.get('dly')!;
    const l = new Float32Array(MAX_BLOCK);
    const r = new Float32Array(MAX_BLOCK);
    // El primer bloque escribe 0,42 sobre el 0,4 de fábrica: eso sí es un cambio.
    core.process(l, r, MAX_BLOCK);
    let calls = 0;
    const original = unit.setParams.bind(unit);
    unit.setParams = (params) => {
      calls++;
      original(params);
    };
    for (let b = 0; b < 2000; b++) core.process(l, r, MAX_BLOCK);
    core.dispose();
    // 2000 bloques recorren el loop de 8 beats varias veces: ni una llamada.
    // Antes, una por bloque; y con la interpolación `v·(1−f) + v·f`, algunas
    // sueltas por el ulp de diferencia que da en un tramo plano.
    expect(calls).toBe(0);
  });

  it('una curva PLANA sobre un efecto: < 3 KB/s de basura (antes ~19 KB/s)', async () => {
    // Por qué 3 y no 1: en este archivo, `automationValueAt` deja 1–1,7 KB/s
    // que no son de la guarda ni de la curva plana —la fórmula de antes deja lo
    // mismo—: los tests de arriba entrenan esa función con otras formas de
    // objeto y V8 la desoptimiza («embedded weak objects cleared») a mitad de
    // la medida. Sola, esta medida sale < 1. El techo sigue mordiendo lo que
    // se arregló: escritura + `setParams` por bloque eran ~19 KB/s.
    const core = delayCore(Array.from({ length: 256 }, () => 0.42));
    const res = await kernelAllocations(core, 3000, FX_FILES, /^$/, 3);
    core.dispose();
    expect(res.kbPerSec, res.where.join(' · ')).toBeLessThan(3);
  }, 30_000);

  it('techo con la curva EN MOVIMIENTO: < 16 KB/s (medido ~12; el resto exige `params` por índice)', async () => {
    // Lo que queda es la escritura con clave variable (un HeapNumber por
    // curva y bloque) y el `setParams` del efecto. Quitarlo de verdad pide
    // cambiar `params: Record<string, number>` por un array con índices
    // resueltos en `compile.ts` (paso 2 de 02-A1, sin hacer). A 12 KB/s el
    // scavenge de la generación joven llega cada ~80 s por curva: se acepta
    // y se deja escrito como techo, igual que los del Autotune.
    const core = delayCore(Array.from({ length: 256 }, (_, i) => 0.3 + 0.2 * Math.sin(i / 7)));
    const res = await kernelAllocations(core, 3000, FX_FILES, /^$/, 16);
    core.dispose();
    expect(res.kbPerSec, res.where.join(' · ')).toBeLessThan(16);
  }, 30_000);
});
