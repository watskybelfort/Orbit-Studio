/**
 * Efectos de ENTRADA y toma impresa en el kernel (v3.20, `docs/AUTOTUNE.md` §3.2).
 *
 * Lo que hay que demostrar:
 *
 * - la toma impresa de una voz desafinada sale AFINADA y, tras descartar
 *   `inputLatency` muestras, alineada con la cruda (± 1 muestra);
 * - sin efectos de entrada encendidos no viaja `printed*` (sería la cruda);
 * - con el monitor apagado, grabar sigue imprimiendo;
 * - dos rutas en la misma pista NO comparten instancia (ni detector ni colas);
 * - reproducir y renderizar ignoran la entrada;
 * - el modo MIDI llega a `setTargetNotes` con las notas vivas del canal;
 * - `watchTune` publica puntos de tono en `MeterFrame.tune`;
 * - y el bloque de entrada no aloca.
 *
 * No hay micro en este entorno: la voz es sintética (armónicos 1..8 con caída
 * 1/k), suficiente para el detector, y el ruido es de un LCG fijo para que la
 * prueba sea determinista.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  applyCommand,
  createChannel,
  createEmptyProject,
  defaultEffectParams,
  newId,
  type EffectSlot,
  type Project,
} from '@orbit/core';
import { compileProject } from '../src/compile';
import type { EffectUnit } from '../src/dsp/effects';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';
import type { InputCaptureChunk } from '../src/protocol';
import { renderProject } from '../src/render/offline';
import { countAllocations } from './count-allocations';

const SR = 48000;
const A3 = 220;

function autotuneSlot(params: Record<string, number> = {}): EffectSlot {
  return {
    id: newId(),
    kind: 'autotune',
    enabled: true,
    mix: 1,
    params: { ...defaultEffectParams('autotune'), ...params },
  };
}

/** Proyecto vacío con un Autotune en la ENTRADA de la pista 1. */
function projectWithInputTune(slot: EffectSlot = autotuneSlot()): Project {
  const project = createEmptyProject('Entrada');
  applyCommand(project, { type: 'setInputEffect', trackIndex: 1, slotIndex: 0, slot });
  return project;
}

/** Kernel con el proyecto puesto, en modo PATRÓN (las notas del patrón suenan). */
function kernelFor(project: Project): KernelCore {
  const core = new KernelCore(SR);
  core.handleMessage({ type: 'snapshot', project: compile(project) });
  return core;
}

function compile(project: Project): ReturnType<typeof compileProject> {
  return compileProject(project, { mode: 'pattern', patternId: project.patternOrder[0]! });
}

/** Acceso de prueba a las instancias de entrada (privadas en el kernel). */
function inputUnits(core: KernelCore): Map<string, EffectUnit> {
  return (core as unknown as { inputUnits: Map<string, EffectUnit> }).inputUnits;
}

function insertUnits(core: KernelCore): Map<string, EffectUnit> {
  return (core as unknown as { effects: Map<string, EffectUnit> }).effects;
}

/** Ruido determinista (LCG) en [-1, 1). */
function noise(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 31 - 1;
  };
}

/**
 * La señal de prueba: un golpe de ruido (sin voz: el Autotune lo deja pasar
 * retrasado `latency` exactas, y sirve para medir la alineación) y después una
 * voz sostenida 45 cents por encima de A3.
 */
function testSignal(seconds: number): Float32Array {
  const n = Math.round(seconds * SR);
  const x = new Float32Array(n);
  const rnd = noise(12345);
  const noiseFrom = Math.round(0.05 * SR);
  const noiseTo = Math.round(0.25 * SR);
  for (let i = noiseFrom; i < noiseTo; i++) x[i] = rnd() * 0.2;
  const f0 = A3 * 2 ** (45 / 1200);
  const voiceFrom = Math.round(0.35 * SR);
  for (let i = voiceFrom; i < n; i++) {
    const t = (i - voiceFrom) / SR;
    let v = 0;
    for (let k = 1; k <= 8; k++) v += Math.sin(2 * Math.PI * f0 * k * t) / k;
    const fadeIn = Math.min(1, (i - voiceFrom) / (0.01 * SR));
    x[i] = v * 0.15 * fadeIn;
  }
  return x;
}

/** Concatena los trozos de una ruta. */
function join(parts: Float32Array[]): Float32Array {
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Float32Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

interface Take {
  raw: Float32Array;
  printed: Float32Array | null;
  latency: number;
  chunks: InputCaptureChunk[];
}

/**
 * Pasa `signal` por la entrada (mono → los dos lados) bloque a bloque,
 * vaciando la captura cada 16 bloques como el worklet, y junta la toma de la
 * ruta `route`.
 */
function record(core: KernelCore, signal: Float32Array, route = 0, chans?: (s: Float32Array) => Float32Array[]): Take {
  const raw: Float32Array[] = [];
  const printed: Float32Array[] = [];
  const chunks: InputCaptureChunk[] = [];
  let latency = 0;
  let anyPrinted = false;
  const l = new Float32Array(MAX_BLOCK);
  const r = new Float32Array(MAX_BLOCK);
  const drain = (): void => {
    for (const c of core.meterFrame().inputCaptures ?? []) {
      chunks.push(c);
      if (c.routeIndex !== route) continue;
      raw.push(c.left);
      if (c.printedL) {
        anyPrinted = true;
        printed.push(c.printedL);
        latency = c.inputLatency ?? 0;
      }
    }
  };
  const blocks = Math.floor(signal.length / MAX_BLOCK);
  for (let b = 0; b < blocks; b++) {
    const blk = signal.subarray(b * MAX_BLOCK, (b + 1) * MAX_BLOCK);
    if (chans) core.process(l, r, MAX_BLOCK, chans(blk));
    else core.process(l, r, MAX_BLOCK, blk, blk);
    if ((b + 1) % 16 === 0) drain();
  }
  drain();
  return { raw: join(raw), printed: anyPrinted ? join(printed) : null, latency, chunks };
}

/** f0 por autocorrelación normalizada (con interpolación parabólica). */
function estimateF0(x: Float32Array, from: number, to: number): number {
  const minLag = Math.floor(SR / 500);
  const maxLag = Math.ceil(SR / 120);
  const w = to - from - maxLag;
  const score = (lag: number): number => {
    let num = 0;
    let e0 = 0;
    let e1 = 0;
    for (let i = from; i < from + w; i++) {
      num += x[i]! * x[i + lag]!;
      e0 += x[i]! * x[i]!;
      e1 += x[i + lag]! * x[i + lag]!;
    }
    return num / Math.sqrt(e0 * e1 + 1e-12);
  };
  let best = minLag;
  let bestScore = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const s = score(lag);
    if (s > bestScore) {
      bestScore = s;
      best = lag;
    }
  }
  const a = score(best - 1);
  const c = score(best + 1);
  const denom = a - 2 * bestScore + c;
  const shift = denom !== 0 ? (0.5 * (a - c)) / denom : 0;
  return SR / (best + shift);
}

const cents = (f: number, ref: number): number => 1200 * Math.log2(f / ref);

describe('efectos de entrada: toma impresa', () => {
  it('la impresa sale afinada y, restando inputLatency, alineada con la cruda (±1)', () => {
    const core = kernelFor(projectWithInputTune());
    // Monitor APAGADO: grabar con autotune no obliga a oírse por los altavoces.
    core.handleMessage({ type: 'setLiveInput', listening: true, monitor: false, trackIndex: 1, gain: 1 });
    core.handleMessage({ type: 'setInputCapture', enabled: true });
    const signal = testSignal(1.6);
    const take = record(core, signal);

    expect(take.printed).not.toBeNull();
    const printed = take.printed!;
    expect(printed.length).toBe(take.raw.length);
    // La cruda es el micro tal cual.
    for (let i = 0; i < take.raw.length; i++) {
      if (take.raw[i] !== signal[i]) throw new Error(`cruda distinta en ${i}`);
    }
    const lat = take.latency;
    expect(lat).toBeGreaterThan(0);
    // La latencia del chunk es la que declara el efecto.
    const unit = [...inputUnits(core).values()][0]!;
    expect(lat).toBe(unit.latency);

    // Alineación sobre el golpe de ruido (sin voz: la salida es la entrada
    // retrasada): el mejor desfase entre cruda e impresa es `lat` ± 1.
    const from = Math.round(0.08 * SR);
    const to = Math.round(0.22 * SR);
    let bestLag = 0;
    let best = -Infinity;
    for (let lag = Math.max(0, lat - 40); lag <= lat + 40; lag++) {
      let s = 0;
      for (let i = from; i < to; i++) s += take.raw[i]! * printed[i + lag]!;
      if (s > best) {
        best = s;
        bestLag = lag;
      }
    }
    expect(Math.abs(bestLag - lat)).toBeLessThanOrEqual(1);

    // Afinación: la cruda va 45 cents alta; la impresa (alineada), en A3.
    const aligned = printed.subarray(lat);
    const winFrom = Math.round(1.0 * SR);
    const winTo = Math.round(1.4 * SR);
    const rawCents = cents(estimateF0(take.raw, winFrom, winTo), A3);
    const printedCents = cents(estimateF0(aligned, winFrom, winTo), A3);
    expect(rawCents).toBeGreaterThan(35);
    expect(Math.abs(printedCents)).toBeLessThan(10);
  });

  it.each([
    ['limiter', 64],
    ['autotune', 240],
  ] as const)('con mezcla parcial, la voz sale una vez: %s a %i muestras (DSP-15)', (kind, latency) => {
    // El seco iba sin retrasar: a la mitad de mezcla eran dos copias, una en 0 y otra en la latencia. Un peine en la toma.
    const core = kernelFor(
      projectWithInputTune({ id: newId(), kind, enabled: true, mix: 0.5, params: { ...defaultEffectParams(kind) } }),
    );
    core.handleMessage({ type: 'setLiveInput', listening: true, monitor: true, trackIndex: 1, gain: 1 });
    core.handleMessage({ type: 'setInputCapture', enabled: true });
    const signal = new Float32Array(20 * MAX_BLOCK);
    signal[1000] = 0.5;
    const take = record(core, signal);
    expect(take.latency).toBe(latency);
    const heard = Array.from(take.printed!, (v, i) => [i - 1000, v] as const).filter(([, v]) => Math.abs(v) > 1e-3);
    expect(heard).toEqual([[latency, 0.5]]);
  });

  it('una toma no empieza con la cola de la anterior', () => {
    const slot: EffectSlot = {
      id: newId(),
      kind: 'delay',
      enabled: true,
      mix: 1,
      params: { ...defaultEffectParams('delay'), feedback: 0.8 },
    };
    const core = kernelFor(projectWithInputTune(slot));
    core.handleMessage({ type: 'setLiveInput', listening: true, monitor: false, trackIndex: 1, gain: 1 });
    core.handleMessage({ type: 'setInputCapture', enabled: true });
    record(core, testSignal(1));
    core.handleMessage({ type: 'setInputCapture', enabled: false });
    record(core, new Float32Array(20 * MAX_BLOCK));
    core.handleMessage({ type: 'setInputCapture', enabled: true });
    const next = record(core, new Float32Array(SR));
    expect(Math.max(...next.printed!.map(Math.abs))).toBeLessThan(1e-12);
  });

  it('sin entrada activa no viaja printed* (ni sin efectos ni con todos apagados)', () => {
    const signal = testSignal(0.3);
    // Pista sin efectos de entrada.
    const plain = kernelFor(createEmptyProject('Sin entrada'));
    plain.handleMessage({ type: 'setLiveInput', listening: true, monitor: true, trackIndex: 1, gain: 1 });
    plain.handleMessage({ type: 'setInputCapture', enabled: true });
    const a = record(plain, signal);
    expect(a.raw.length).toBeGreaterThan(0);
    expect(a.printed).toBeNull();
    for (const c of a.chunks) {
      expect(c.printedL).toBeUndefined();
      expect(c.inputLatency).toBe(0);
    }

    // Con el Autotune en la entrada pero apagado.
    const slot = autotuneSlot();
    slot.enabled = false;
    const off = kernelFor(projectWithInputTune(slot));
    off.handleMessage({ type: 'setLiveInput', listening: true, monitor: true, trackIndex: 1, gain: 1 });
    off.handleMessage({ type: 'setInputCapture', enabled: true });
    const b = record(off, signal);
    expect(b.printed).toBeNull();
  });

  it('la entrada en otra pista no imprime la ruta que no la tiene', () => {
    // El Autotune está en la pista 1; el micro entra por la 2.
    const core = kernelFor(projectWithInputTune());
    core.handleMessage({ type: 'setLiveInput', listening: true, monitor: true, trackIndex: 2, gain: 1 });
    core.handleMessage({ type: 'setInputCapture', enabled: true });
    const take = record(core, testSignal(0.3));
    expect(take.printed).toBeNull();
  });

  it('MeterFrame.inputCaptureL/R sigue siendo la cruda', () => {
    const core = kernelFor(projectWithInputTune());
    core.handleMessage({ type: 'setLiveInput', listening: true, monitor: true, trackIndex: 1, gain: 0.5 });
    core.handleMessage({ type: 'setInputCapture', enabled: true });
    const blk = new Float32Array(MAX_BLOCK).fill(0.25);
    const l = new Float32Array(MAX_BLOCK);
    const r = new Float32Array(MAX_BLOCK);
    for (let b = 0; b < 4; b++) core.process(l, r, MAX_BLOCK, blk, blk);
    const frame = core.meterFrame();
    expect(frame.inputCaptureL!.every((v) => v === 0.25)).toBe(true);
    const chunk = frame.inputCaptures![0]!;
    expect(chunk.left).toBe(frame.inputCaptureL);
    expect(chunk.printedL).toBeDefined();
    expect(chunk.printedL!.length).toBe(chunk.left.length);
  });

  it('dos rutas en la misma pista no comparten instancia', () => {
    const project = projectWithInputTune();
    const slotId = project.mixer[1]!.inputSlots![0]!.id;
    const core = kernelFor(project);
    core.handleMessage({
      type: 'setInputRoutes',
      routes: [
        { srcL: 0, srcR: -1, mixerTrack: 1, gain: 1, monitor: true },
        { srcL: 1, srcR: -1, mixerTrack: 1, gain: 1, monitor: true },
      ],
    });
    core.handleMessage({ type: 'setLiveInput', listening: true, monitor: false, trackIndex: 1, gain: 1 });
    core.handleMessage({ type: 'setInputCapture', enabled: true, routes: [0, 1] });

    const units = inputUnits(core);
    const u0 = units.get(`${slotId}@0`);
    const u1 = units.get(`${slotId}@1`);
    expect(u0).toBeDefined();
    expect(u1).toBeDefined();
    expect(u0).not.toBe(u1);

    // Y se nota en el sonido: por la ruta 0 canta alguien, la 1 está en
    // silencio. Con un detector compartido, la cola de la voz saldría por la 1.
    const signal = testSignal(0.8);
    const silence = new Float32Array(MAX_BLOCK);
    const take1 = record(core, signal, 1, (blk) => [blk, silence]);
    expect(take1.printed).not.toBeNull();
    let peak1 = 0;
    for (const v of take1.printed!) peak1 = Math.max(peak1, Math.abs(v));
    expect(peak1).toBe(0);
    const take0 = take1.chunks.filter((c) => c.routeIndex === 0 && c.printedL);
    let peak0 = 0;
    for (const c of take0) for (const v of c.printedL!) peak0 = Math.max(peak0, Math.abs(v));
    expect(peak0).toBeGreaterThan(0.05);

    // Reutilizadas por id al recompilar (conservan estado) y purgadas al irse.
    core.handleMessage({ type: 'snapshot', project: compile(project) });
    expect(inputUnits(core).get(`${slotId}@0`)).toBe(u0);
    core.handleMessage({
      type: 'setInputRoutes',
      routes: [{ srcL: 0, srcR: -1, mixerTrack: 1, gain: 1, monitor: true }],
    });
    expect(inputUnits(core).get(`${slotId}@0`)).toBe(u0);
    expect(inputUnits(core).has(`${slotId}@1`)).toBe(false);
  });

  it('con monitor, lo que se oye es la impresa (antes de los inserts)', () => {
    const core = kernelFor(projectWithInputTune());
    core.handleMessage({ type: 'setLiveInput', listening: true, monitor: true, trackIndex: 1, gain: 1 });
    const blk = new Float32Array(MAX_BLOCK).fill(0.3);
    const l = new Float32Array(MAX_BLOCK);
    const r = new Float32Array(MAX_BLOCK);
    // El primer bloque cae entero dentro de la latencia del Autotune: el
    // monitor empieza en silencio (sin cadena sonaría 0,3 al instante).
    core.process(l, r, MAX_BLOCK, blk, blk);
    let peak = 0;
    for (const v of l) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBe(0);
  });
});

describe('efectos de entrada: la reproducción y el render los ignoran', () => {
  /** Un synth en la pista 1 con una nota: hay algo que reproducir. */
  function withSynth(project: Project): Project {
    const ch = createChannel('synth', 0, 'Lead');
    ch.mixerTrack = 1;
    applyCommand(project, { type: 'addChannel', channel: ch });
    applyCommand(project, {
      type: 'addNotes',
      patternId: project.patternOrder[0]!,
      channelId: ch.id,
      notes: [{ id: newId(), start: 0, duration: 2, key: 57, velocity: 0.9, pan: 0, slide: false }],
    });
    return project;
  }

  it('render offline: idéntico bit a bit con y sin entrada', () => {
    const plain = withSynth(createEmptyProject('A'));
    const withInput = structuredClone(plain);
    applyCommand(withInput, { type: 'setInputEffect', trackIndex: 1, slotIndex: 0, slot: autotuneSlot() });
    const a = renderProject(compileProject(plain, { mode: 'pattern', patternId: plain.patternOrder[0]! }), {
      sampleRate: SR,
      tailSeconds: 0.2,
    });
    const b = renderProject(compileProject(withInput, { mode: 'pattern', patternId: withInput.patternOrder[0]! }), {
      sampleRate: SR,
      tailSeconds: 0.2,
    });
    expect(b.left.length).toBe(a.left.length);
    expect(Buffer.from(b.left.buffer).equals(Buffer.from(a.left.buffer))).toBe(true);
    expect(Buffer.from(b.right.buffer).equals(Buffer.from(a.right.buffer))).toBe(true);
  });

  it('reproducción en vivo: la entrada no toca lo que suena del proyecto', () => {
    const plain = withSynth(createEmptyProject('A'));
    const withInput = structuredClone(plain);
    applyCommand(withInput, { type: 'setInputEffect', trackIndex: 1, slotIndex: 0, slot: autotuneSlot() });
    const run = (project: Project): Float32Array => {
      const core = kernelFor(project);
      // Escuchando (sin micro enchufado): la cadena se instancia pero nada
      // entra por ella.
      core.handleMessage({ type: 'setLiveInput', listening: true, monitor: true, trackIndex: 1, gain: 1 });
      core.handleMessage({ type: 'play', fromBeat: 0 });
      const out = new Float32Array(MAX_BLOCK * 100);
      const l = new Float32Array(MAX_BLOCK);
      const r = new Float32Array(MAX_BLOCK);
      for (let b = 0; b < 100; b++) {
        core.process(l, r, MAX_BLOCK);
        out.set(l, b * MAX_BLOCK);
      }
      return out;
    };
    const a = run(plain);
    const b = run(withInput);
    let peak = 0;
    for (const v of a) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeGreaterThan(0.01);
    expect(Buffer.from(b.buffer).equals(Buffer.from(a.buffer))).toBe(true);
  });
});

describe('modo MIDI', () => {
  function midiProject(chain: 'insert' | 'input'): { project: Project; slotId: string } {
    const project = createEmptyProject('MIDI');
    const ch = createChannel('synth', 0, 'Guía');
    ch.mixerTrack = 2;
    applyCommand(project, { type: 'addChannel', channel: ch });
    applyCommand(project, {
      type: 'addNotes',
      patternId: project.patternOrder[0]!,
      channelId: ch.id,
      notes: [
        { id: newId(), start: 0, duration: 4, key: 60, velocity: 0.9, pan: 0, slide: false },
        { id: newId(), start: 0, duration: 4, key: 64, velocity: 0.9, pan: 0, slide: false },
      ],
    });
    const slot = { ...autotuneSlot({ midi: 1 }), midiSource: ch.id };
    if (chain === 'input') applyCommand(project, { type: 'setInputEffect', trackIndex: 1, slotIndex: 0, slot });
    else applyCommand(project, { type: 'setEffect', trackIndex: 1, slotIndex: 0, slot });
    return { project, slotId: slot.id };
  }

  it('compila midiSource a índice de canal', () => {
    const { project } = midiProject('input');
    const compiled = compileProject(project, { mode: 'song' });
    const chIndex = project.channelOrder.length - 1;
    expect(compiled.mixer[1]!.inputSlots![0]!.midiSource).toBe(chIndex);
  });

  for (const chain of ['insert', 'input'] as const) {
    it(`llega a setTargetNotes con las notas vivas del canal (${chain})`, () => {
      const { project, slotId } = midiProject(chain);
      const core = kernelFor(project);
      core.handleMessage({ type: 'setLiveInput', listening: true, monitor: true, trackIndex: 1, gain: 1 });
      const unit = chain === 'insert' ? insertUnits(core).get(slotId)! : inputUnits(core).get(`${slotId}@0`)!;
      expect(unit).toBeDefined();
      const seen: number[][] = [];
      const spy = vi.spyOn(unit, 'setTargetNotes').mockImplementation((flags: Uint8Array) => {
        const on: number[] = [];
        for (let k = 0; k < 128; k++) if (flags[k]) on.push(k);
        seen.push(on);
      });
      core.handleMessage({ type: 'play', fromBeat: 0 });
      const l = new Float32Array(MAX_BLOCK);
      const r = new Float32Array(MAX_BLOCK);
      for (let b = 0; b < 8; b++) core.process(l, r, MAX_BLOCK);
      expect(spy).toHaveBeenCalled();
      expect(seen.at(-1)).toEqual([60, 64]);

      // Teclado en vivo: una nota de preview del mismo canal también cuenta.
      const chIndex = project.channelOrder.length - 1;
      core.handleMessage({ type: 'previewNote', channelIndex: chIndex, key: 67, on: true });
      core.process(l, r, MAX_BLOCK);
      core.process(l, r, MAX_BLOCK);
      expect(seen.at(-1)).toEqual([60, 64, 67]);

      // Con `midi` apagado no se le manda nada.
      const calls = spy.mock.calls.length;
      core.handleMessage(
        chain === 'insert'
          ? { type: 'effectParam', trackIndex: 1, slotIndex: 0, key: 'midi', value: 0 }
          : { type: 'snapshot', project: compile(withMidiOff(project)) },
      );
      core.process(l, r, MAX_BLOCK);
      expect(spy.mock.calls.length).toBe(calls);
    });
  }

  function withMidiOff(project: Project): Project {
    const copy = structuredClone(project);
    copy.mixer[1]!.inputSlots![0]!.params.midi = 0;
    return copy;
  }
});

describe('medidor de afinación (watchTune)', () => {
  it('publica los puntos nuevos de un slot de entrada, 4 floats cada uno', () => {
    const project = projectWithInputTune();
    const slotId = project.mixer[1]!.inputSlots![0]!.id;
    const core = kernelFor(project);
    core.handleMessage({ type: 'setLiveInput', listening: true, monitor: true, trackIndex: 1, gain: 1 });
    core.handleMessage({ type: 'watchTune', slotId });
    const signal = testSignal(0.8);
    const l = new Float32Array(MAX_BLOCK);
    const r = new Float32Array(MAX_BLOCK);
    let points = 0;
    let voiced = 0;
    let latency: number | undefined;
    for (let b = 0; b < Math.floor(signal.length / MAX_BLOCK); b++) {
      const blk = signal.subarray(b * MAX_BLOCK, (b + 1) * MAX_BLOCK);
      core.process(l, r, MAX_BLOCK, blk, blk);
      if ((b + 1) % 16 === 0) {
        const frame = core.meterFrame();
        if (frame.tuneLatency !== undefined) latency = frame.tuneLatency;
        if (!frame.tune) continue;
        expect(frame.tune.length % 4).toBe(0);
        points += frame.tune.length / 4;
        for (let k = 0; k < frame.tune.length; k += 4) if (frame.tune[k + 3] === 1) voiced++;
      }
    }
    const last = core.meterFrame();
    if (last.tune) points += last.tune.length / 4;
    expect(points).toBeGreaterThan(50);
    expect(voiced).toBeGreaterThan(10);
    expect(latency).toBe(inputUnits(core).get(`${slotId}@0`)!.latency);
    // Un frame sin bloques nuevos no repite puntos.
    expect(core.meterFrame().tune).toBeUndefined();

    // Apagado: ni puntos ni latencia.
    core.handleMessage({ type: 'watchTune', slotId: null });
    const blk = signal.subarray(signal.length - MAX_BLOCK);
    for (let b = 0; b < 16; b++) core.process(l, r, MAX_BLOCK, blk, blk);
    const frame = core.meterFrame();
    expect(frame.tune).toBeUndefined();
    expect(frame.tuneLatency).toBeUndefined();
  });

  it('también vigila un Autotune de inserts', () => {
    const project = createEmptyProject('Insert');
    const slot = autotuneSlot();
    applyCommand(project, { type: 'setEffect', trackIndex: 1, slotIndex: 0, slot });
    const core = kernelFor(project);
    // La voz entra por el monitor a la pista 1 y pasa por su insert.
    core.handleMessage({ type: 'setLiveInput', listening: true, monitor: true, trackIndex: 1, gain: 1 });
    core.handleMessage({ type: 'watchTune', slotId: slot.id });
    const signal = testSignal(0.6);
    const l = new Float32Array(MAX_BLOCK);
    const r = new Float32Array(MAX_BLOCK);
    for (let b = 0; b < Math.floor(signal.length / MAX_BLOCK); b++) {
      const blk = signal.subarray(b * MAX_BLOCK, (b + 1) * MAX_BLOCK);
      core.process(l, r, MAX_BLOCK, blk, blk);
    }
    const frame = core.meterFrame();
    expect(frame.tune).toBeDefined();
    expect(frame.tune!.length).toBeGreaterThan(4 * 50);
    expect(frame.tuneLatency).toBe(insertUnits(core).get(slot.id)!.latency);
  });
});

describe('el bloque de entrada no aloca', () => {
  it('con cadena de entrada, captura, monitor, modo MIDI y medidor', () => {
    const project = createEmptyProject('Alloc');
    const ch = createChannel('synth', 0, 'Guía');
    ch.mixerTrack = 2;
    applyCommand(project, { type: 'addChannel', channel: ch });
    applyCommand(project, {
      type: 'addNotes',
      patternId: project.patternOrder[0]!,
      channelId: ch.id,
      notes: [{ id: newId(), start: 0, duration: 4, key: 57, velocity: 0.9, pan: 0, slide: false }],
    });
    const slot = { ...autotuneSlot({ midi: 1 }), midiSource: ch.id, mix: 0.8 };
    applyCommand(project, { type: 'setInputEffect', trackIndex: 1, slotIndex: 0, slot });
    const core = kernelFor(project);
    core.handleMessage({
      type: 'setInputRoutes',
      routes: [
        { srcL: 0, srcR: -1, mixerTrack: 1, gain: 1, monitor: true },
        { srcL: 1, srcR: -1, mixerTrack: 1, gain: 0.8, monitor: false },
      ],
    });
    core.handleMessage({ type: 'setLiveInput', listening: true, monitor: true, trackIndex: 1, gain: 1 });
    core.handleMessage({ type: 'setInputCapture', enabled: true, routes: [0, 1] });
    core.handleMessage({ type: 'watchTune', slotId: slot.id });
    core.handleMessage({ type: 'play', fromBeat: 0 });

    const signal = testSignal(0.6);
    const blocks = Math.floor(signal.length / MAX_BLOCK);
    const inputs = Array.from({ length: blocks }, (_, b) => {
      const blk = signal.slice(b * MAX_BLOCK, (b + 1) * MAX_BLOCK);
      return [blk, blk] as (Float32Array | undefined)[];
    });
    const l = new Float32Array(MAX_BLOCK);
    const r = new Float32Array(MAX_BLOCK);
    // Calentamiento (y comprobación de que la cadena corre de verdad).
    for (let b = 0; b < 20; b++) core.process(l, r, MAX_BLOCK, inputs[b]);
    core.meterFrame();

    const counted = countAllocations(() => {
      for (let b = 20; b < blocks; b++) {
        core.process(l, r, MAX_BLOCK, inputs[b]);
        // Sin vaciar la captura a mitad: el buffer de la toma se llena y deja
        // de escribirse, como cuando la UI tarda (eso tampoco puede alocar).
      }
    });
    expect(counted).toEqual({ typed: 0, collections: 0, views: 0 });
    const frame = core.meterFrame();
    expect(frame.inputCaptures?.some((c) => c.printedL)).toBe(true);
  });
});

describe('perillas de entrada sin recompilar', () => {
  function twoRoutes(): { core: KernelCore; slotId: string } {
    const project = projectWithInputTune();
    const slotId = project.mixer[1]!.inputSlots![0]!.id;
    const core = kernelFor(project);
    core.handleMessage({
      type: 'setInputRoutes',
      routes: [
        { srcL: 0, srcR: -1, mixerTrack: 1, gain: 1, monitor: true },
        { srcL: 1, srcR: -1, mixerTrack: 1, gain: 1, monitor: true },
      ],
    });
    core.handleMessage({ type: 'setLiveInput', listening: true, monitor: true, trackIndex: 1, gain: 1 });
    return { core, slotId };
  }

  it('inputEffectParam llega a TODAS las instancias por ruta, sin recompilar y sin alocar', () => {
    const { core, slotId } = twoRoutes();
    const u0 = inputUnits(core).get(`${slotId}@0`)!;
    const u1 = inputUnits(core).get(`${slotId}@1`)!;
    // El espía no hace nada: lo que se cuenta es el manejo del mensaje.
    const s0 = vi.spyOn(u0, 'setParams').mockImplementation(() => undefined);
    const s1 = vi.spyOn(u1, 'setParams').mockImplementation(() => undefined);
    const snapshot = vi.spyOn(core as unknown as { setSnapshot: () => void }, 'setSnapshot');
    const rebuild = vi.spyOn(core as unknown as { rebuildInputChains: () => void }, 'rebuildInputChains');
    const msg = { type: 'inputEffectParam', trackIndex: 1, slotIndex: 0, key: 'speed', value: 120 } as const;
    const allocs = countAllocations(() => core.handleMessage(msg));
    expect(allocs).toEqual({ typed: 0, collections: 0, views: 0 });
    expect(s0).toHaveBeenCalledTimes(1);
    expect(s1).toHaveBeenCalledTimes(1);
    expect(s0.mock.calls[0]![0]['speed']).toBe(120);
    expect(s1.mock.calls[0]![0]['speed']).toBe(120);
    expect(snapshot).not.toHaveBeenCalled();
    expect(rebuild).not.toHaveBeenCalled();
    // Las instancias son las mismas (no se recrearon): conservan su estado.
    expect(inputUnits(core).get(`${slotId}@0`)).toBe(u0);
    expect(inputUnits(core).get(`${slotId}@1`)).toBe(u1);
  });

  it('el param llega de verdad a la unidad (sin espía)', () => {
    const { core, slotId } = twoRoutes();
    const unit = inputUnits(core).get(`${slotId}@0`)!;
    const before = unit.latency;
    // `range` cambia la latencia del Autotune: si el param no llegara, no se movería.
    core.handleMessage({ type: 'inputEffectParam', trackIndex: 1, slotIndex: 0, key: 'range', value: 0 });
    expect(unit.latency).not.toBe(before);
    expect(inputUnits(core).get(`${slotId}@1`)!.latency).toBe(unit.latency);
  });

  it('inputEffectState apaga el efecto en todas las rutas sin recompilar', () => {
    const { core } = twoRoutes();
    core.handleMessage({ type: 'setInputCapture', enabled: true, routes: [0, 1] });
    const blk = new Float32Array(MAX_BLOCK).fill(0.2);
    const l = new Float32Array(MAX_BLOCK);
    const r = new Float32Array(MAX_BLOCK);
    core.process(l, r, MAX_BLOCK, [blk, blk]);
    expect(core.meterFrame().inputCaptures!.every((c) => c.printedL !== undefined)).toBe(true);
    const snapshot = vi.spyOn(core as unknown as { setSnapshot: () => void }, 'setSnapshot');
    const allocs = countAllocations(() =>
      core.handleMessage({ type: 'inputEffectState', trackIndex: 1, slotIndex: 0, enabled: false, mix: 1 }),
    );
    expect(allocs).toEqual({ typed: 0, collections: 0, views: 0 });
    // Se va en 10 ms, para no chasquear; hasta entonces hay impresa.
    for (let b = 0; b * MAX_BLOCK < 0.01 * SR; b++) core.process(l, r, MAX_BLOCK, [blk, blk]);
    core.meterFrame();
    core.process(l, r, MAX_BLOCK, [blk, blk]);
    const frame = core.meterFrame();
    expect(frame.inputCaptures!.every((c) => c.printedL === undefined)).toBe(true);
    // Apagado, el monitor suena seco y al instante (sin la latencia del Autotune).
    expect(Math.max(...l)).toBeGreaterThan(0.1);
    expect(snapshot).not.toHaveBeenCalled();
  });
});

describe('el contador de alocaciones cuenta', () => {
  it('(si no, el de arriba pasaría siempre)', () => {
    const rec = countAllocations(() => {
      new Float32Array(4);
      new Uint8Array(4).fill(0);
      new Map();
      new Float32Array(8).subarray(0, 2);
    });
    expect(rec).toEqual({ typed: 3, collections: 1, views: 1 });
  });
});
