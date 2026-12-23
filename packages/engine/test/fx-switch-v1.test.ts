/**
 * Poner, quitar, encender o apagar un efecto con el audio sonando (DSP-13, PLG-07 y PLG-08).
 *
 * El kernel saltaba el efecto apagado de un bloque al siguiente, sin fundido: el EQ daba un salto 49 veces mayor que los
 * de la propia señal, y encender un limitador en una pista CALLADA, uno de 76 en todas las demás. Al volver a encender una
 * reverb sonaba la cola que guardaba de la última vez.
 *
 * La medida del clic: el mayor salto entre dos muestras seguidas y la mayor esquina (segunda diferencia) alrededor del
 * cambio, contra los de la misma señal quieta. Entra un seno de 100 Hz, y el cambio cae en ocho puntos distintos de él.
 */

import { EFFECT_PARAMS, applyCommand, createChannel, createEmptyProject, defaultEffectParams, newId, type EffectKind } from '@orbit/core';
import { describe, expect, it } from 'vitest';
import { compileProject } from '../src/compile';
import { createEffect } from '../src/dsp/effects';
import { PdcDelay } from '../src/dsp/pdc-delay';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';
import type { CompiledEffect, CompiledProject, ToKernel } from '../src/protocol';
import { countAllocations } from './count-allocations';

const SR = 48000;
const BLK = MAX_BLOCK;
const FADE = 480;
const KINDS = (Object.keys(EFFECT_PARAMS) as EffectKind[]).filter((k) => k !== 'plugin' && k !== 'analyzer');

/** Ajustes con los que cada efecto cambia el seno de forma evidente. */
const STRONG: Partial<Record<EffectKind, Record<string, number>>> = {
  eq: { lowGain: 9 },
  compressor: { threshold: -30, ratio: 8, makeup: 6 },
  limiter: { gain: 6, ceiling: -6 },
  stereo: { width: 1.6, gain: 1.5 },
  gate: { threshold: -6 },
  distortion: { drive: 0.7 },
  // El tono con el que nace su filtro: con otro, uno recién creado se desliza hasta él en sus primeras muestras.
  vinyl: { tone: 12000 },
};

const slot = (kind: EffectKind, enabled = true, params: Record<string, number> = {}): CompiledEffect => ({
  id: `fx-${kind}`,
  kind,
  enabled,
  mix: 1,
  params: { ...defaultEffectParams(kind), ...params },
});

const base = createEmptyProject('conmutar');
/** El proyecto vacío de siempre —mismas pistas, mismos ids— con estos efectos en estas pistas. */
function project(fx: Record<number, (CompiledEffect | null)[]> = {}): CompiledProject {
  const c = compileProject(base, { mode: 'song' });
  for (const [t, slots] of Object.entries(fx)) slots.forEach((s, i) => (c.mixer[Number(t)]!.slots[i] = s));
  return c;
}

type Source = (i: number, side: 0 | 1) => number;
const SILENCE: Source = () => 0;
/** Ruido por la izquierda y el mismo con la polaridad cambiada por la derecha. */
const NOISE = Float32Array.from({ length: SR }, ((s) => () => ((s = (Math.imul(s, 1103515245) + 12345) | 0) / 2 ** 31) * 0.02)(7));
const mirror: Source = (i, side) => (side === 0 ? NOISE[i]! : -NOISE[i]!);
const sine = (phase = 0): Source => (i, side) => (0.4 - 0.1 * side) * Math.sin((2 * Math.PI * 100 * i) / SR + phase + 0.4 * side);

/** Un kernel al que se le habla y se le echa audio por la entrada en vivo de una pista. */
class Rig {
  readonly core = new KernelCore(SR);
  readonly out: number[] = [];
  private i = 0;
  private readonly l = new Float32Array(BLK);
  private readonly r = new Float32Array(BLK);
  private readonly il = new Float32Array(BLK);
  private readonly ir = new Float32Array(BLK);

  constructor(c: CompiledProject, track = 1) {
    this.send({ type: 'snapshot', project: c });
    this.send({ type: 'setLiveInput', listening: true, monitor: true, trackIndex: track, gain: 1 });
  }

  send(msg: ToKernel): this {
    this.core.handleMessage(msg);
    return this;
  }

  power(enabled: boolean, track = 1, slotIndex = 0): this {
    return this.send({ type: 'effectState', trackIndex: track, slotIndex, enabled, mix: 1 });
  }

  run(blocks: number, source: Source): this {
    for (let b = 0; b < blocks; b++) {
      for (let j = 0; j < BLK; j++, this.i++) {
        this.il[j] = source(this.i, 0);
        this.ir[j] = source(this.i, 1);
      }
      this.core.process(this.l, this.r, BLK, [this.il, this.ir]);
      for (let j = 0; j < BLK; j++) this.out.push(this.l[j]!);
    }
    return this;
  }
}

const peak = (y: ArrayLike<number>, from = 0, to = y.length): number => {
  let m = 0;
  for (let i = from; i < to; i++) m = Math.max(m, Math.abs(y[i]!));
  return m;
};
const jump = (y: ArrayLike<number>, from: number, to: number): number => {
  let m = 0;
  for (let i = from; i < to; i++) m = Math.max(m, Math.abs(y[i]! - y[i - 1]!));
  return m;
};
const corner = (y: ArrayLike<number>, from: number, to: number): number => {
  let m = 0;
  for (let i = from; i < to; i++) m = Math.max(m, Math.abs(y[i]! - 2 * y[i - 1]! + y[i - 2]!));
  return m;
};
const dB = (x: number): number => 20 * Math.log10(x + 1e-9);
/** La primera muestra en que dos señales difieren (−1 = iguales bit a bit). */
const firstDifference = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return i;
  return -1;
};

interface Click { times: number; corner: number; still: number }

/** Lo que se oye de un cambio a mitad de un seno: el peor de ocho momentos. `open` pone el kernel y dice qué le entra. */
function measure(open: (phase: number) => [Rig, Source], change: (rig: Rig, source: Source) => void): Click {
  let [j, jStill, k, kStill, p] = [0, 0, 0, 0, 0];
  const at = 100 * BLK;
  const end = 220 * BLK;
  for (let ph = 0; ph < 8; ph++) {
    const [rig, s] = open((ph * Math.PI) / 4);
    rig.run(100, s);
    change(rig, s);
    const y = rig.run(120, s).out;
    j = Math.max(j, jump(y, at, at + 2400));
    jStill = Math.max(jStill, jump(y, at - 2400, at), jump(y, end - 4800, end));
    k = Math.max(k, corner(y, at, at + 2400));
    kStill = Math.max(kStill, corner(y, at - 2400, at), corner(y, end - 4800, end));
    p = Math.max(p, peak(y, at - 2400));
  }
  return { times: j / jStill, corner: dB(k / p), still: dB(kStill / p) };
}

/** Con el seno entrando por la pista `track`. */
const click = (c: () => CompiledProject, change: (rig: Rig, source: Source) => void, track = 1): Click =>
  measure((phase) => [new Rig(c(), track), sine(phase)], change);

function expectNoClick(res: Click): void {
  const said = `salto x${res.times.toFixed(2)}, esquina ${res.corner.toFixed(1)} dB (quieto ${res.still.toFixed(1)})`;
  expect(res.times, said).toBeLessThan(1.25);
  expect(res.corner, said).toBeLessThan(Math.max(-60, res.still + 1));
}

describe('encender y apagar un efecto no chasquea', () => {
  it.each(KINDS)('%s, en su pista', (kind) => {
    const c = (enabled: boolean) => () => project({ 1: [slot(kind, enabled, STRONG[kind])] });
    expectNoClick(click(c(false), (rig) => rig.power(true)));
    expectNoClick(click(c(true), (rig) => rig.power(false)));
  });

  it.each(['limiter', 'autotune'] as const)('%s en una pista callada: las demás tampoco', (kind) => {
    const c = (enabled: boolean) => () => project({ 1: [slot(kind, enabled)] });
    expectNoClick(click(c(false), (rig) => rig.power(true), 2));
    expectNoClick(click(c(true), (rig) => rig.power(false), 2));
  });

  it.each(['limiter', 'autotune', 'distortion', 'compressor'] as const)('%s, al ponerlo y al quitarlo', (kind) => {
    const bare = () => project();
    const worn = () => project({ 1: [slot(kind, true, STRONG[kind])] });
    for (const track of [1, 2]) {
      expectNoClick(click(bare, (rig) => rig.send({ type: 'snapshot', project: worn() }), track));
      expectNoClick(click(worn, (rig) => rig.send({ type: 'snapshot', project: bare() }), track));
    }
  });

  it.each(['eq', 'limiter', 'autotune', 'delay'] as const)('%s en la cadena de entrada, con el monitor abierto', (kind) => {
    const c = (enabled: boolean) => () => {
      const p = project();
      p.mixer[1]!.inputSlots = [slot(kind, enabled, STRONG[kind])];
      return p;
    };
    const power = (enabled: boolean) => (rig: Rig) => rig.send({ type: 'inputEffectState', trackIndex: 1, slotIndex: 0, enabled, mix: 1 });
    expectNoClick(click(c(false), power(true)));
    expectNoClick(click(c(true), power(false)));
    expectNoClick(click(c(true), (rig) => rig.send({ type: 'snapshot', project: project() })));
  });

  it('apagar y volver a encender sin haber terminado tampoco salta', () => {
    for (const kind of ['limiter', 'autotune', 'eq'] as const) {
      const c = () => project({ 1: [slot(kind, true, STRONG[kind])] });
      const res = click(c, (rig, s) => rig.power(false).run(2, s).power(true));
      expect(res.times, kind).toBeLessThan(1.25);
      // Dar la vuelta a mitad deja un pico en la pendiente, no un escalón.
      expect(res.corner, kind).toBeLessThan(-40);
    }
  });
});

describe('desmutear una pista no chasquea', () => {
  // El volumen sube en un bloque, pero lo que retrasa el efecto llegaba después, con el volumen ya arriba: con el
  // Autotune la esquina era de −0,3 dB, con el coro de −4,6 y con el limitador de −6,2. Sin efectos es de −42.
  it.each(KINDS.filter((k) => k !== 'gate' && k !== 'delay'))('con %s', (kind) => {
    const audible = (rig: Rig, on: boolean): Rig => rig.send({ type: 'mixerAudible', audible: base.mixer.map((_, t) => t !== 1 || on) });
    const muted = (phase: number): [Rig, Source] => [audible(new Rig(project({ 1: [slot(kind, true, STRONG[kind])] })), false), sine(phase)];
    const res = measure(muted, (rig) => audible(rig, true));
    expect(res.corner).toBeLessThan(Math.max(-45, res.still + 1));
  });
});

describe('las pistas siguen alineadas entre sí', () => {
  /**
   * El mismo ruido por las pistas 1 y 2, en una con la polaridad cambiada: si van a la vez, suman cero. `where` lleva el
   * efecto, apagado; `also`, otros limitadores ya encendidos.
   */
  const pair = (kind: 'limiter' | 'autotune', where: number, also: Record<number, (CompiledEffect | null)[]> = {}): Rig => {
    // Un limitador que no llega a limitar devuelve lo que entra, tarde. Un Autotune sin voz que afinar, también.
    const c = project(also);
    c.mixer[where]!.slots[0] = slot(kind, false, { ceiling: 0 });
    c.mixer[1]!.routeTo = 3;
    c.mixer[2]!.routeTo = where === 1 ? 3 : 4;
    const route = (srcL: number) => ({ srcL, srcR: -1, mixerTrack: srcL + 1, gain: 1, monitor: true });
    return new Rig(c).send({ type: 'setInputRoutes', routes: [route(0), route(1)] });
  };
  const other = { ...slot('limiter', true, { ceiling: 0 }), id: 'ya-estaba' };

  it.each([
    ['limiter', 'su propia pista', 1, {}],
    ['limiter', 'un bus', 3, {}],
    ['limiter', 'un bus al que ya se llegaba tarde', 3, { 1: [other] }],
    ['autotune', 'su propia pista', 1, {}],
    ['autotune', 'un bus', 3, {}],
    ['autotune', 'un bus al que ya se llegaba tarde', 3, { 1: [other] }],
  ] as const)('%s en %s: antes, durante y después del cambio', (kind, _where, track, also) => {
    const rig = pair(kind, track, also as never).run(20, mirror);
    rig.power(true, track).run(40, mirror).power(false, track).run(40, mirror);
    // Con una sola muestra de desfase sumarían hasta 0,04.
    expect(peak(rig.out)).toBeLessThan(1e-6);
    expect(peak(new Rig(project(), 1).run(20, mirror).out), 'por una sola pista sí suena').toBeGreaterThan(0.01);
  });

  it.each(['limiter', 'autotune'] as const)('%s con otra pista igual de lenta: no hay clic, y al acabar van a la vez', (kind) => {
    const rig = pair(kind, 1, { 5: [other] }).run(20, mirror);
    rig.power(true).run(40, mirror).power(false).run(40, mirror);
    expect(peak(rig.out, 15 * BLK, 20 * BLK) + peak(rig.out, 45 * BLK, 60 * BLK) + peak(rig.out, 85 * BLK)).toBeLessThan(1e-6);
    const c = (enabled: boolean) => () => project({ 1: [slot(kind, enabled)], 5: [other] });
    for (const track of [1, 2]) {
      expectNoClick(click(c(false), (r) => r.power(true), track));
      expectNoClick(click(c(true), (r) => r.power(false), track));
    }
  });
});

describe('la cadena de un canal', () => {
  const band = createEmptyProject('canales');
  const pattern = band.patternOrder[0]!;
  for (const i of [0, 1]) {
    const ch = createChannel('sampler', i, `Canal ${i + 1}`);
    Object.assign(ch, { mixerTrack: 1, sampleId: `s${i}` });
    applyCommand(band, { type: 'addChannel', channel: ch });
    const held = { id: newId(), start: 0, duration: 4, key: 60, velocity: 1, pan: 0, slide: false };
    applyCommand(band, { type: 'addNotes', patternId: pattern, channelId: ch.id, notes: [held] });
  }
  /** Los dos canales en la pista 1, con estas cadenas. */
  const channels = (...fx: (CompiledEffect | null)[][]): CompiledProject => {
    const c = compileProject(band, { mode: 'pattern', patternId: pattern });
    fx.forEach((slots, i) => (c.channels[i]!.fx = slots));
    return c;
  };
  /** Con cada canal tocando su sample. */
  const playing = (c: CompiledProject, samples: Source[]): Rig => {
    const rig = new Rig(c);
    samples.forEach((s, i) => {
      const [left, right] = [new Float32Array(240 * BLK), new Float32Array(240 * BLK)];
      for (let j = 0; j < left.length; j++) [left[j], right[j]] = [s(j, 0), s(j, 1)];
      rig.send({ type: 'loadSample', sampleId: `s${i}`, left, right, sampleRate: SR });
    });
    return rig.send({ type: 'play', fromBeat: 0 });
  };
  const put = (c: CompiledProject) => (rig: Rig): Rig => rig.send({ type: 'snapshot', project: c });
  const fxOf = (kind: EffectKind, enabled = true): CompiledEffect => ({ ...slot(kind, enabled, STRONG[kind]), id: `ch-${kind}` });

  it.each(['eq', 'limiter', 'autotune', 'delay'] as const)('%s: ni al ponerlo, ni al quitarlo, ni con el cambio siguiente', (kind) => {
    const from = (c: () => CompiledProject) => (phase: number): [Rig, Source] => [playing(c(), [sine(phase)]), SILENCE];
    const power = (enabled: boolean) => (rig: Rig): Rig =>
      rig.send({ type: 'channelEffectState', channelIndex: 0, slotIndex: 0, enabled, mix: 1 });
    expectNoClick(measure(from(() => channels([])), put(channels([fxOf(kind)]))));
    expectNoClick(measure(from(() => channels([fxOf(kind)])), put(channels([]))));
    expectNoClick(measure(from(() => channels([fxOf(kind)])), power(false)));
    expectNoClick(measure(from(() => channels([fxOf(kind, false)])), power(true)));
    // Ya se fue del todo: el canal vuelve al camino directo.
    const gone = (phase: number): [Rig, Source] => {
      const [rig] = from(() => channels([fxOf(kind)]))(phase);
      return [put(channels([]))(rig.run(20, SILENCE)), SILENCE];
    };
    expectNoClick(measure(gone, put(channels([]))));
  });

  describe.each(['limiter', 'autotune'] as const)('%s en uno de dos canales de la misma pista', (kind) => {
    const both: Source[] = [(i) => NOISE[i]!, (i) => -NOISE[i]!];
    const clear = (id: string, enabled = true): CompiledEffect => ({ ...slot(kind, enabled, { ceiling: 0 }), id });

    it('van a la vez antes, durante y después de ponerlo y quitarlo', () => {
      const rig = playing(channels(), both).run(20, SILENCE);
      for (const c of [channels([clear('a')]), channels(), channels()]) put(c)(rig).run(20, SILENCE);
      expect(peak(rig.out)).toBeLessThan(1e-6);
      expect(peak(playing(channels(), [both[0]!, SILENCE]).run(20, SILENCE).out), 'uno solo sí suena').toBeGreaterThan(0.01);
    });

    // El otro ya lleva uno: su línea y la del primero no guardan lo mismo mientras dura el cambio.
    const steps: [string, CompiledProject][] = [
      ['de partida', channels([], [clear('b')])],
      ['ponerlo', channels([clear('a')], [clear('b')])],
      ['quitarlo', channels([], [clear('b')])],
      ['el cambio siguiente', channels([], [clear('b')])],
      ['ponerlo apagado', channels([clear('a', false)], [clear('b')])],
      ['quitar los dos', channels()],
      ['y otro cambio', channels()],
    ];

    it('si el otro ya lleva uno, al acabar cada cambio van a la vez', () => {
      const rig = playing(steps[0]![1], both);
      for (const [name, c] of steps) {
        const from = rig.out.length;
        put(c)(rig).run(20, SILENCE);
        expect(peak(rig.out, from + 12 * BLK), name).toBeLessThan(1e-6);
      }
    });

    it.each(steps.slice(1).map(([name, to], i) => [name, steps[i]![1], to] as const))('y tampoco chasquea: %s', (_name, from, to) => {
      expectNoClick(measure((phase) => [playing(from, [sine(phase), SILENCE]), SILENCE], put(to)));
    });

    it('mutearlo y desmutearlo tampoco chasquea', () => {
      const c = channels([{ ...slot('limiter', true, { ceiling: 0 }), id: 'a' }], [clear('b')]);
      const audible = (on: boolean) => (rig: Rig): Rig => rig.send({ type: 'channelMix', channelIndex: 0, volume: 0.78, pan: 0, audible: on });
      // La rampa del mute dura un bloque: baja o sube 0,4 en 128 muestras, y eso es lo más que se mueve.
      const quick = (0.4 * 1.414) / BLK + 0.4 * 1.414 * ((2 * Math.PI * 100) / SR);
      for (let ph = 0; ph < 8; ph++) {
        const rig = playing(c, [sine((ph * Math.PI) / 4), SILENCE]).run(60, SILENCE);
        audible(false)(rig).run(60, SILENCE);
        audible(true)(rig).run(60, SILENCE);
        expect(jump(rig.out, 40 * BLK, rig.out.length)).toBeLessThan(quick);
        expect(peak(rig.out, 100 * BLK, 120 * BLK)).toBe(0);
        expect(peak(rig.out, 150 * BLK)).toBeGreaterThan(0.2);
      }
    });
  });
});

describe('al encender no suena lo de antes', () => {
  it.each(KINDS)('%s vuelve como recién puesto, bit a bit', (kind) => {
    const listen = (used: boolean): number[] => {
      const c = project({ 1: [slot(kind, used, STRONG[kind])] });
      const rig = new Rig(c).run(60, sine());
      rig.power(false).run(60, SILENCE);
      rig.out.length = 0;
      return rig.power(true).run(80, (i) => 0.3 * Math.sin(i * i * 1e-5)).out;
    };
    const again = listen(true);
    expect(firstDifference(again, listen(false))).toBe(-1);
    expect(peak(again)).toBeGreaterThan(0.01);
  });

  it('una reverb y un delay apagados tres segundos salen a cero', () => {
    for (const fx of [slot('reverb', true, { size: 1 }), slot('delay', true, { feedback: 0.8 })]) {
      const rig = new Rig(project({ 1: [fx] })).run(200, sine());
      rig.power(false).run(1125, SILENCE).power(true);
      rig.out.length = 0;
      expect(peak(rig.run(400, SILENCE).out), fx.kind).toBeLessThan(1e-12);
    }
  });

  it.each(['pre', 'post'] as const)('un envío %s que se quitó sonando vuelve sin lo que llevaba', (tap) => {
    // El limitador de la pista 2 hace esperar al envío de la 1, que llega 64 muestras antes a la 3.
    const c = (mute: boolean): CompiledProject => {
      const p = project({ 2: [slot('limiter')] });
      Object.assign(p.mixer[1]!, { routeTo: null, sends: [{ target: 3, level: 1, tap, part: 'stereo', invert: false, pan: 0, mute }] });
      p.mixer[2]!.routeTo = 3;
      return p;
    };
    const rig = new Rig(c(false)).run(40, sine());
    expect(peak(rig.out)).toBeGreaterThan(0.1);
    rig.send({ type: 'snapshot', project: c(true) }).run(20, SILENCE).send({ type: 'snapshot', project: c(false) });
    rig.out.length = 0;
    expect(peak(rig.run(20, SILENCE).out)).toBeLessThan(1e-12);
  });

  it('un plugin de usuario también, y uno que se rompió vuelve a sonar', () => {
    const code = `function createEffect(sr) {
      const hold = new Float32Array(4096); let w = 0; let bomb = 0;
      return {
        setParams(p) { bomb = p.bomb || 0; },
        process(l, r, n) {
          if (bomb) throw new Error('x');
          for (let i = 0; i < n; i++) { const y = hold[w]; hold[w] = l[i]; w = (w + 1) & 4095; l[i] = y; r[i] = y; }
        },
      };
    }`;
    const fx: CompiledEffect = { ...slot('plugin'), pluginId: 'eco', params: {} };
    const rig = new Rig(project());
    rig.send({ type: 'registerPlugin', pluginId: 'eco', code }).send({ type: 'snapshot', project: project({ 1: [fx] }) });
    rig.run(60, sine()).power(false).run(20, SILENCE).power(true);
    rig.out.length = 0;
    expect(peak(rig.run(60, SILENCE).out), 'lo que guardaba de antes').toBe(0);
    expect(peak(rig.run(60, sine()).out), 'y sigue funcionando').toBeGreaterThan(0.1);

    const param = (value: number): ToKernel => ({ type: 'effectParam', trackIndex: 1, slotIndex: 0, key: 'bomb', value });
    rig.send(param(1)).run(20, sine()).send(param(0)).power(false).run(20, SILENCE).power(true);
    rig.out.length = 0;
    // El plugin retrasa 4096 muestras: lo de ahora, y nada antes.
    rig.run(120, sine());
    expect(peak(rig.out, FADE * 2, 4000), 'roto, dejaría pasar lo que entra').toBe(0);
    expect(peak(rig.out, 5000)).toBeGreaterThan(0.1);
  });
});

describe('sin tocar nada, todo suena como siempre', () => {
  it('un efecto apagado desde el principio no existe', () => {
    for (const kind of KINDS) {
      const y = new Rig(project({ 1: [slot(kind, false)] })).run(20, sine()).out;
      expect(firstDifference(y, new Rig(project()).run(20, sine()).out), kind).toBe(-1);
    }
  });

  it('uno encendido desde el principio está entero desde la primera muestra', () => {
    const y = new Rig(project({ 1: [slot('stereo', true, { gain: 0, monoBelow: 0 })] })).run(4, sine()).out;
    expect(peak(y)).toBe(0);
  });

  it('un proyecto abierto en silencio también, aunque el motor ya estuviera en marcha', () => {
    const rig = new Rig(project()).run(40, SILENCE);
    rig.send({ type: 'snapshot', project: project({ 1: [slot('stereo', true, { gain: 0, monoBelow: 0 })] }) });
    expect(peak(rig.run(20, sine()).out)).toBe(0);
  });

  it('una pista muteada vuelve con sus efectos ya como estén', () => {
    const mute = (audible: boolean, n: number): ToKernel => ({ type: 'mixerAudible', audible: Array.from({ length: n }, (_, t) => t !== 1 || audible) });
    const c = project({ 1: [slot('delay', true, { feedback: 0.8 }), slot('stereo', false, { gain: 0, monoBelow: 0 })] });
    const rig = new Rig(c).run(200, sine()).send(mute(false, c.mixer.length)).run(20, SILENCE);
    rig.power(false, 1, 0).run(4, SILENCE).power(true, 1, 1).run(4, SILENCE);
    rig.send(mute(true, c.mixer.length));
    rig.out.length = 0;
    expect(peak(rig.run(40, sine()).out), 'el Stereo a 0 calla desde la primera').toBe(0);
    rig.power(false, 1, 1).run(40, SILENCE).power(true, 1, 0);
    rig.out.length = 0;
    expect(peak(rig.run(400, SILENCE).out), 'y el delay no guarda nada').toBeLessThan(1e-12);
  });
});

describe('encender un efecto no reserva memoria', () => {
  it('ni con latencias que aparecen en rutas, envíos y buses', () => {
    const c = project({ 1: [slot('autotune', false), slot('limiter', false)], 2: [slot('reverb', false)], 3: [slot('limiter', false)] });
    c.mixer[1]!.routeTo = 3;
    c.mixer[2]!.sends = [{ target: 1, level: 0.5, tap: 'post', part: 'full', invert: false, mute: false, pan: 0 }] as never;
    const rig = new Rig(c).run(20, sine());
    const block = [new Float32Array(BLK).fill(0.1), new Float32Array(BLK).fill(0.1)];
    const l = new Float32Array(BLK);
    const r = new Float32Array(BLK);
    const allocs = countAllocations(() => {
      for (const enabled of [true, false, true]) {
        for (const [t, s] of [[1, 0], [1, 1], [2, 0], [3, 0]] as const) {
          rig.power(enabled, t, s);
          for (let b = 0; b < 12; b++) rig.core.process(l, r, BLK, block);
        }
      }
    });
    expect(allocs).toEqual({ typed: 0, collections: 0, views: 0 });
  });
});

describe('PdcDelay', () => {
  const noise = Float32Array.from({ length: 4096 }, (_, i) => Math.sin(i * i * 0.37));
  /** Pasa el ruido por la línea en bloques, con `at(b)` antes de cada uno. */
  const through = (line: PdcDelay, at: (block: number) => void = () => {}): Float32Array => {
    const y = noise.slice();
    const r = noise.slice();
    for (let b = 0; b * BLK < y.length; b++) {
      at(b);
      line.process(y.subarray(b * BLK, (b + 1) * BLK), r.subarray(b * BLK, (b + 1) * BLK), BLK);
    }
    expect(r).toEqual(y);
    return y;
  };
  const delayed = (d: number): Float32Array => Float32Array.from(noise, (_, i) => (i < d ? 0 : noise[i - d]!));

  it('con un retardo fijo es un desplazamiento exacto', () => {
    const line = new PdcDelay(300, 64);
    line.settle(300);
    expect(through(line)).toEqual(delayed(300));
  });

  it('al cambiar espera a tener qué leer, funde y llega', () => {
    const line = new PdcDelay(500, 64);
    const y = through(line, (b) => { if (b === 4) line.delay = 500; });
    const from = 4 * BLK + 500;
    expect(y.slice(0, from)).toEqual(noise.slice(0, from));
    expect(y.slice(from + 64)).toEqual(delayed(500).slice(from + 64));
    const h = 0.5; // a mitad del fundido, mitad y mitad
    expect(y[from + 31]).toBeCloseTo(noise[from + 31]! * (1 - h) + delayed(500)[from + 31]! * h, 6);
  });

  it('una que ya iba tarde espera lo que crece', () => {
    const line = new PdcDelay(500, 64);
    line.settle(100);
    const y = through(line, (b) => { if (b === 8) line.delay = 400; });
    const from = 8 * BLK + 300;
    expect(y.slice(0, from)).toEqual(delayed(100).slice(0, from));
    expect(y[from]).not.toBe(delayed(100)[from]);
    expect(y.slice(from + 64)).toEqual(delayed(400).slice(from + 64));
  });

  it('un cambio en medio de otro espera a que acabe', () => {
    const line = new PdcDelay(200, 256);
    const y = through(line, (b) => {
      if (b === 4) line.delay = 200;
      if (b === 6) line.delay = 50;
    });
    expect(y.slice(1400)).toEqual(delayed(50).slice(1400));
    expect(line.idle).toBe(false);
  });

  it('ampliada, sigue donde iba', () => {
    let line = new PdcDelay(100, 64);
    line.settle(100);
    const y = noise.slice();
    const r = noise.slice();
    for (let b = 0; b * BLK < y.length; b++) {
      if (b === 5) line = line.grown(3000);
      line.process(y.subarray(b * BLK, (b + 1) * BLK), r.subarray(b * BLK, (b + 1) * BLK), BLK);
    }
    expect(line.capacity).toBeGreaterThanOrEqual(3000);
    expect(y).toEqual(delayed(100));
  });
});

describe('vaciar un efecto', () => {
  it.each(KINDS)('%s: `reset()` lo deja como recién creado', (kind) => {
    const params = { ...defaultEffectParams(kind), ...STRONG[kind] };
    const [used, fresh] = [createEffect(kind, SR), createEffect(kind, SR)];
    for (const u of [used, fresh]) {
      u.setParams(params);
      u.setTempo?.(97);
    }
    const run = (u: typeof used, blocks: number, f: number): Float32Array => {
      const y = new Float32Array(blocks * BLK);
      const r = new Float32Array(BLK);
      for (let b = 0; b < blocks; b++) {
        const l = y.subarray(b * BLK, (b + 1) * BLK);
        for (let i = 0; i < BLK; i++) {
          l[i] = 0.4 * Math.sin((b * BLK + i) * f) + 0.1 * Math.sin((b * BLK + i) ** 2 * 0.37);
          r[i] = 0.7 * l[i]!;
        }
        u.process(l, r, BLK, null, null);
      }
      return y;
    };
    run(used, 200, 0.021);
    used.reset();
    expect(firstDifference(run(used, 200, 0.013), run(fresh, 200, 0.013))).toBe(-1);
  });
});
