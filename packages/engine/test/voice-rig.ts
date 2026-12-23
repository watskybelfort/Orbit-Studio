/**
 * Tocar notas por el kernel y medir lo que sale: lo que comparten las pruebas de las voces.
 *
 * El proyecto se monta con el modelo de verdad (`createChannel`, comandos, `compileProject`) y se reproduce mandándole al
 * kernel los mismos mensajes que la app, cada uno en su momento.
 */

import {
  applyCommand,
  createChannel,
  createEmptyProject,
  newId,
  type Channel,
  type Note,
  type Project,
} from '@orbit/core';
import { compileProject } from '../src/compile';
import type { SampleData } from '../src/dsp/voice-base';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';
import type { CompiledProject, ToKernel } from '../src/protocol';

export const SR = 48000;

export const note = (start: number, duration: number, key = 60, extra: Partial<Note> = {}): Note => ({
  id: newId(),
  start,
  duration,
  key,
  velocity: 1,
  pan: 0,
  slide: false,
  ...extra,
});

export interface Part extends Partial<Omit<Channel, 'params'>> {
  kind: Channel['kind'];
  params?: Record<string, number>;
  notes: Note[];
}

/** Un proyecto con estos canales en su primer patrón, cada uno en su pista del mezclador (1, 2, 3…). A 120 BPM un beat dura 0,5 s. */
export function song(parts: Part[], tempo = 120): Project {
  const project = createEmptyProject('voces');
  project.tempo = tempo;
  parts.forEach(({ notes, params, ...extra }, i) => {
    const channel = Object.assign(createChannel(extra.kind, i, `canal ${i}`), { mixerTrack: i + 1 }, extra);
    Object.assign(channel.params, params);
    applyCommand(project, { type: 'addChannel', channel });
    applyCommand(project, { type: 'addNotes', patternId: project.patternOrder[0]!, channelId: channel.id, notes });
  });
  return project;
}

export const compiled = (parts: Part[], tempo = 120): CompiledProject => {
  const project = song(parts, tempo);
  return compileProject(project, { mode: 'pattern', patternId: project.patternOrder[0]! });
};

export interface PlayOptions {
  samples?: Record<string, SampleData>;
  /** Mensajes a mitad de camino: [segundo, mensaje]. Entran entre dos bloques, como en la app. */
  at?: [number, ToKernel][];
  /** Mira el kernel después de cada bloque. */
  each?: (core: KernelCore, second: number) => void;
}

/** Reproduce desde el principio, sin bucle, y devuelve lo que sale por la izquierda. */
export function play(project: CompiledProject, seconds: number, { samples = {}, at = [], each }: PlayOptions = {}): Float32Array {
  const core = new KernelCore(SR);
  for (const [sampleId, s] of Object.entries(samples)) {
    core.handleMessage({ type: 'loadSample', sampleId, left: s.left, right: s.right, sampleRate: s.rate });
  }
  core.handleMessage({ type: 'snapshot', project });
  core.handleMessage({ type: 'setLoop', start: 0, end: 1e6, enabled: false });
  core.handleMessage({ type: 'play', fromBeat: 0 });
  const blocks = Math.ceil((seconds * SR) / MAX_BLOCK);
  const out = new Float32Array(blocks * MAX_BLOCK);
  const l = new Float32Array(MAX_BLOCK);
  const r = new Float32Array(MAX_BLOCK);
  const pending = [...at].sort((a, b) => a[0] - b[0]);
  for (let b = 0; b < blocks; b++) {
    const now = (b * MAX_BLOCK) / SR;
    while (pending.length > 0 && pending[0]![0] <= now) core.handleMessage(pending.shift()![1]);
    core.process(l, r, MAX_BLOCK);
    out.set(l, b * MAX_BLOCK);
    each?.(core, now);
  }
  core.dispose();
  return out;
}

/** Cuántas voces lleva el kernel por dentro, suenen o no. */
export const voiceCount = (core: KernelCore): number => (core as unknown as { voices: unknown[] }).voices.length;

/** Un seno que se apaga solo: el esqueleto de un 808 grabado. `rate` por si el archivo no va a la frecuencia del motor. */
export function sample808(hz: number, seconds: number, tau = Infinity, rate = SR): SampleData {
  const left = Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => {
    const t = i / rate;
    return 0.8 * Math.sin(2 * Math.PI * hz * t) * Math.exp(-t / tau) * Math.min(1, t / 0.002);
  });
  return { left, right: left.slice(), rate };
}

const span = (x: Float32Array, from: number, to: number): Float32Array =>
  x.subarray(Math.round(from * SR), Math.round(Math.min(x.length / SR, to) * SR));

/** Lo más fuerte entre dos segundos. */
export const peak = (x: Float32Array, from = 0, to = Infinity): number => span(x, from, to).reduce((m, v) => Math.max(m, Math.abs(v)), 0);

/** Cuánto tarda en quedarse en nada (por debajo de `floor`) desde el segundo `from`. */
export function lastsUntil(x: Float32Array, from: number, floor = 1e-3): number {
  let i = x.length - 1;
  while (i >= 0 && Math.abs(x[i]!) < floor) i--;
  return Math.max(0, (i + 1) / SR - from);
}

/** La esquina más brusca de la onda (segunda diferencia): lo que se oye como un chasquido. */
export function corner(x: Float32Array, from: number, to: number): number {
  const y = span(x, from, to);
  let m = 0;
  for (let i = 2; i < y.length; i++) m = Math.max(m, Math.abs(y[i]! - 2 * y[i - 1]! + y[i - 2]!));
  return m;
}

/** Cuánto queda del tono de `hz` entre dos segundos (amplitud), aunque haya otros sonando. */
export function tone(x: Float32Array, hz: number, from: number, to: number): number {
  const y = span(x, from, to);
  let re = 0;
  let im = 0;
  let sum = 0;
  for (let i = 0; i < y.length; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (y.length - 1));
    re += w * y[i]! * Math.cos((2 * Math.PI * hz * i) / SR);
    im += w * y[i]! * Math.sin((2 * Math.PI * hz * i) / SR);
    sum += w;
  }
  return (2 * Math.hypot(re, im)) / sum;
}

/** La frecuencia de un tono limpio: los cruces por cero al alza, con su fracción de muestra. */
export function hertz(x: Float32Array, from: number, to: number): number {
  const y = span(x, from, to);
  let first = -1;
  let last = -1;
  let cycles = -1;
  for (let i = 1; i < y.length; i++) {
    if (y[i - 1]! > 0 || y[i]! <= 0) continue;
    last = i - y[i]! / (y[i]! - y[i - 1]!);
    if (first < 0) first = last;
    cycles++;
  }
  return cycles > 0 ? (cycles * SR) / (last - first) : 0;
}

export const cents = (hz: number, target: number): number => 1200 * Math.log2(hz / target);
