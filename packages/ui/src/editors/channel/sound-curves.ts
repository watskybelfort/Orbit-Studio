/**
 * Los dibujos del Editor de canal: la envolvente, el filtro y el LFO de una nota, con las
 * mismas cuentas que el motor (`dsp/env.ts`, `dsp/prisma-voice.ts`). Sin React.
 */

import type { ParamSpec } from '@orbit/core';
import { lfoWave } from '@orbit/engine';
import { filterDb } from '../../plugin-window/curves/filter';
import { fromUnit, toUnit, type Axis } from '../../plugin-window/plot/axes';

/** Qué parte del ancho se lleva cada tramo. Dentro, el tiempo va como en su perilla. */
const ATTACK = 0.28;
const DECAY = 0.3;
const HOLD = 0.12;
const RELEASE = 0.26;

/** El tiempo de un tramo que empieza en `start`, dentro del ancho entero. */
function stretch(spec: ParamSpec, start: number, width: number): Axis {
  const own: Axis = { min: spec.min, max: spec.max, log: spec.curve === 'exp' };
  return {
    ...own,
    to: (v) => start + width * toUnit(own, v),
    from: (t) => fromUnit(own, Math.min(1, Math.max(0, (t - start) / width))),
    ...(spec.curve === 'exp' ? null : { step: 0.01 }),
  };
}

export interface EnvelopeAxes {
  attack: Axis;
  decay?: Axis;
  release: Axis;
}

export interface EnvelopeSpecs {
  attack: ParamSpec;
  decay?: ParamSpec | undefined;
  sustain?: ParamSpec | undefined;
  release: ParamSpec;
}

/** Dónde se suelta la nota. */
export const RELEASE_AT = ATTACK + DECAY + HOLD;

export function envelopeAxes(specs: EnvelopeSpecs, attack: number): EnvelopeAxes {
  const a = stretch(specs.attack, 0, ATTACK);
  return {
    attack: a,
    ...(specs.decay ? { decay: stretch(specs.decay, toUnit(a, attack), DECAY) } : null),
    release: stretch(specs.release, RELEASE_AT, RELEASE),
  };
}

export interface EnvelopeValues {
  attack: number;
  decay?: number;
  /** Sin él, la nota se queda arriba, o cae del todo si hay caída. */
  sustain: number;
  release: number;
}

/** Nivel 0..1 en cada punto del ancho: sube recta y cae como cae el motor. */
export function envelopeAt(axes: EnvelopeAxes, v: EnvelopeValues): (t: number) => number {
  const top = toUnit(axes.attack, v.attack);
  const low = axes.decay && v.decay !== undefined ? toUnit(axes.decay, v.decay) : top;
  const end = toUnit(axes.release, v.release);
  const fall = (from: number, to: number, t: number): number => (to <= from ? 1 : 1 - Math.exp((-4 * (t - from)) / (to - from)));
  const held = (t: number): number => {
    if (t < top) return t / top;
    return low > top ? 1 - (1 - v.sustain) * fall(top, low, t) : v.sustain;
  };
  const last = held(RELEASE_AT);
  return (t) => (t < RELEASE_AT ? held(t) : t >= end ? 0 : last * (1 - fall(RELEASE_AT, end, t)));
}

const NOTCH = 3;

/** La respuesta del filtro de un instrumento. Con `Notch`, el hueco. */
export function voiceFilterDb(type: number, cutoff: number, resonance: number, freq: number, sr: number): number {
  if (Math.round(type) !== NOTCH) return filterDb(type, cutoff, resonance, freq, sr);
  const low = filterDb(0, cutoff, resonance, freq, sr);
  const warp = (f: number): number => Math.tan((Math.PI * Math.min(f, sr * 0.49)) / sr);
  const w = warp(freq) / warp(cutoff);
  return low + 20 * Math.log10(Math.max(1e-6, Math.abs(1 - w * w)));
}

/** Lo que dura el dibujo del LFO, en segundos. */
export const LFO_SECONDS = 2;

/** El LFO de una nota desde que se pulsa: espera su retardo y arranca en su fase cero. */
export function voiceLfo(shape: number, rate: number, amount: number, delay: number): (seconds: number) => number {
  return (s) => (s < delay ? 0 : amount * lfoWave(Math.round(shape), (s - delay) * rate));
}
