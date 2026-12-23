/**
 * Ningún parámetro de un efecto saca algo que no sea un número (91 §2.4 y §5, regla 3).
 *
 * Un solo NaN se queda para siempre en los filtros de lo que venga detrás, hasta el Máster: la mezcla calla y no vuelve
 * hasta reabrir el proyecto. Hay tres barreras, y aquí se prueba cada una sola:
 *
 * - cada efecto aguanta lo que dan sus perillas, de una en una, todas a la vez y saltando de punta a punta;
 * - lo que llega de fuera —un archivo tocado a mano, un mensaje— entra siendo un número, y un selector, una opción;
 * - si aun así un efecto falla, el kernel lo para ahí: suena lo que le entró y él vuelve a empezar vacío.
 */

import {
  EFFECT_PARAMS,
  createEmptyProject,
  defaultEffectParams,
  denormalizeParam,
  soundParam,
  type EffectKind,
  type EffectSlot,
  type ParamSpec,
} from '@orbit/core';
import { describe, expect, it } from 'vitest';
import { compileProject } from '../src/compile';
import { createEffect, type EffectUnit } from '../src/dsp/effects';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';
import type { CompiledEffect, CompiledProject, ToKernel } from '../src/protocol';

const SR = 48000;
const BLK = MAX_BLOCK;
const KINDS = (Object.keys(EFFECT_PARAMS) as EffectKind[]).filter((k) => EFFECT_PARAMS[k].length > 0);

/** Ruido a tope, un seno grave, continua y silencio: diez bloques de cada. */
const SOURCE = (() => {
  const y = new Float32Array(40 * BLK);
  let s = 1;
  for (let i = 0; i < y.length; i++) {
    s = (Math.imul(s, 1103515245) + 12345) | 0;
    const part = Math.floor(i / (10 * BLK));
    y[i] = part === 0 ? s / 2 ** 31 : part === 1 ? Math.sin(i * 0.007) : part === 2 ? 0.9 : 0;
  }
  return y;
})();

/** Una suma basta: un NaN o un infinito se queda en ella. */
function finite(y: Float32Array): boolean {
  let sum = 0;
  for (let i = 0; i < y.length; i++) sum += y[i]!;
  return Number.isFinite(sum);
}

function rms(y: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < y.length; i++) sum += y[i]! * y[i]!;
  return Math.sqrt(sum / y.length);
}

function firstDifference(a: Float32Array, b: Float32Array): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return i;
  return -1;
}

describe('cada efecto aguanta lo que dan sus perillas', () => {
  const make = (kind: EffectKind, params: Record<string, number>): EffectUnit => {
    const unit = createEffect(kind, SR);
    unit.setTempo?.(140);
    unit.setParams({ ...defaultEffectParams(kind), ...params });
    return unit;
  };
  /** Lo que sale por la izquierda, con `at` antes de cada bloque. */
  const through = (unit: EffectUnit, at?: (block: number) => void): Float32Array => {
    const y = SOURCE.slice();
    const r = new Float32Array(BLK);
    for (let b = 0; b * BLK < y.length; b++) {
      at?.(b);
      const l = y.subarray(b * BLK, (b + 1) * BLK);
      for (let i = 0; i < BLK; i++) r[i] = -0.7 * l[i]!;
      unit.process(l, r, BLK, null, null);
    }
    return y;
  };

  it.each(KINDS)('%s: de una en una, en los extremos y en medio', (kind) => {
    for (const spec of EFFECT_PARAMS[kind]) {
      for (const at of [0, 0.13, 0.5, 0.77, 1]) {
        const value = denormalizeParam(spec, at);
        expect(finite(through(make(kind, { [spec.key]: value }))), `${spec.key} = ${value}`).toBe(true);
      }
    }
  });

  it.each(KINDS)('%s: todas a la vez', (kind) => {
    let s = 7;
    const random = (): number => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 2 ** 32;
    for (let round = 0; round < 20; round++) {
      // Todo al mínimo, todo al máximo y luego al azar, la mitad de las veces en un extremo.
      const at = (): number => (round < 2 ? round : random() < 0.5 ? Math.round(random()) : random());
      const params = Object.fromEntries(EFFECT_PARAMS[kind].map((spec) => [spec.key, denormalizeParam(spec, at())]));
      expect(finite(through(make(kind, params))), JSON.stringify(params)).toBe(true);
    }
  });

  it.each(KINDS)('%s: de punta a punta en cada bloque, con el audio sonando', (kind) => {
    for (const spec of EFFECT_PARAMS[kind]) {
      if (spec.static) continue; // esas no las mueve ninguna curva
      const unit = make(kind, {});
      const params = defaultEffectParams(kind);
      const y = through(unit, (b) => {
        params[spec.key] = b % 2 ? spec.max : spec.min;
        unit.setParams(params);
      });
      expect(finite(y), spec.key).toBe(true);
    }
  });

  const selectors = KINDS.flatMap((kind) => EFFECT_PARAMS[kind].filter((s) => s.options).map((spec) => [kind, spec.key, spec] as const));
  it.each(selectors)('%s, el selector %s: a medias suena como la opción más cercana', (kind, key, spec) => {
    // Una curva entre dos opciones pasa por los valores de en medio.
    for (let k = spec.min; k <= spec.max; k++) {
      const exact = through(make(kind, { [key]: k }));
      for (const near of [k - 0.3, k + 0.3]) {
        expect(firstDifference(through(make(kind, { [key]: near })), exact), `${near} no suena como ${k}`).toBe(-1);
      }
    }
  });
});

/** Lo que suena por la pista 1 al meter SOURCE en directo, con los efectos que diga `project`. */
function listen(project: CompiledProject, setUp: (core: KernelCore) => void = () => {}, source = SOURCE): Float32Array {
  const core = new KernelCore(SR);
  core.handleMessage({ type: 'snapshot', project });
  core.handleMessage({ type: 'setLiveInput', listening: true, monitor: true, trackIndex: 1, gain: 1 });
  setUp(core);
  const y = new Float32Array(source.length);
  const r = new Float32Array(BLK);
  for (let at = 0; at < y.length; at += BLK) {
    core.process(y.subarray(at, at + BLK), r, BLK, [source.subarray(at, at + BLK)]);
  }
  return y;
}

describe('lo que llega de fuera entra siendo un número', () => {
  const base = createEmptyProject('finito');
  const all = (kind: EffectKind, value: (spec: ParamSpec) => unknown): Record<string, number> =>
    Object.fromEntries(EFFECT_PARAMS[kind].map((spec) => [spec.key, value(spec) as number]));

  /** Con esos parámetros en el proyecto, o mandados uno a uno a un efecto que ya estaba. */
  const heard = (kind: EffectKind, params: Record<string, number>, how: 'archivo' | 'mensaje', chain: 'slots' | 'inputSlots' = 'slots'): Float32Array => {
    const project = structuredClone(base);
    const stored = how === 'archivo' ? params : defaultEffectParams(kind);
    project.mixer[1]![chain] = [{ id: 'fx', kind, enabled: true, mix: 1, params: stored } as EffectSlot];
    return listen(compileProject(project, { mode: 'song' }), (core) => {
      if (how === 'archivo') return;
      const type = chain === 'slots' ? 'effectParam' : 'inputEffectParam';
      for (const [key, value] of Object.entries(params)) {
        core.handleMessage({ type, trackIndex: 1, slotIndex: 0, key, value } as ToKernel);
      }
    });
  };

  it.each(KINDS)('%s: un texto, un NaN o un infinito suenan como lo de fábrica', (kind) => {
    for (const how of ['archivo', 'mensaje'] as const) {
      const factory = heard(kind, all(kind, (spec) => spec.default), how);
      for (const bad of ['hola', NaN, Infinity]) {
        expect(firstDifference(heard(kind, all(kind, () => bad), how), factory), `${bad}, ${how}`).toBe(-1);
      }
    }
  });

  it.each(KINDS)('%s: con todo mil millones por fuera, sigue saliendo audio', (kind) => {
    for (const how of ['archivo', 'mensaje'] as const) {
      for (const bad of [1e9, -1e9]) expect(finite(heard(kind, all(kind, () => bad), how)), `${bad}, ${how}`).toBe(true);
    }
  });

  it('en la cadena de entrada, igual', () => {
    for (const how of ['archivo', 'mensaje'] as const) {
      const factory = heard('flanger', all('flanger', (spec) => spec.default), how, 'inputSlots');
      expect(firstDifference(heard('flanger', all('flanger', () => NaN), how, 'inputSlots'), factory)).toBe(-1);
    }
  });

  it('un valor fuera de su perilla se queda como está: el compositor pone la banda media a 14 kHz', () => {
    const spec = EFFECT_PARAMS.eq.find((s) => s.key === 'midFreq')!;
    expect(spec.max).toBeLessThan(14500);
    expect(soundParam(spec, 14500)).toBe(14500);
    const at = (midFreq: number): Float32Array => heard('eq', { ...defaultEffectParams('eq'), midFreq, midGain: 6 }, 'archivo');
    expect(firstDifference(at(14500), at(spec.max))).not.toBe(-1);
  });
});

describe('si algo falla, el kernel lo para ahí', () => {
  const fx = (id: string, kind: EffectKind): CompiledEffect => ({ id, kind, enabled: true, mix: 1, params: defaultEffectParams(kind) });
  const project = (slots: CompiledEffect[]): CompiledProject => {
    const compiled = compileProject(createEmptyProject('falla'), { mode: 'song' });
    compiled.mixer[1]!.slots = slots;
    compiled.mixer[0]!.slots = [fx('techo', 'limiter')];
    return compiled;
  };
  const tone = (() => {
    const y = new Float32Array(200 * BLK);
    for (let i = 0; i < y.length; i++) y[i] = 0.3 * Math.sin(i * 0.05);
    return y;
  })();

  /** Un Stereo que falla en los bloques que diga `breaks`, y detrás un ecualizador; en el Máster, un limitador. */
  const failing = (breaks: (block: number) => boolean, bad = NaN): Float32Array =>
    listen(
      project([fx('roto', 'stereo'), fx('eq', 'eq')]),
      (core) => {
        const unit = (core as unknown as { effects: Map<string, EffectUnit> }).effects.get('roto')!;
        const healthy = unit.process.bind(unit);
        let block = 0;
        unit.process = (l, r, n, scL, scR) => {
          healthy(l, r, n, scL, scR);
          if (breaks(block++)) l[n - 1] = bad;
        };
      },
      tone,
    );
  const healthy = failing(() => false);

  it.each([NaN, Infinity, -Infinity])('un bloque con %s no se oye, y todo sigue', (bad) => {
    const y = failing((b) => b === 60, bad);
    expect(finite(y)).toBe(true);
    expect(firstDifference(y.subarray(0, 60 * BLK), healthy.subarray(0, 60 * BLK))).toBe(-1);
    // El Stereo de fábrica no cambia nada: ni el bloque malo ni lo de después se tienen que notar.
    expect(firstDifference(y, healthy)).toBe(-1);
  });

  it('el efecto vuelve, vacío y fundiendo, a los 20 ms', () => {
    const half = { ...fx('roto', 'stereo'), params: { ...defaultEffectParams('stereo'), gain: 0.5 } };
    const y = listen(
      project([half]),
      (core) => {
        const unit = (core as unknown as { effects: Map<string, EffectUnit> }).effects.get('roto')!;
        const healthyUnit = unit.process.bind(unit);
        let block = 0;
        unit.process = (l, r, n, scL, scR) => {
          healthyUnit(l, r, n, scL, scR);
          if (block++ === 60) r[0] = NaN;
        };
      },
      tone,
    );
    const level = (from: number, to: number): number => rms(y.subarray(from * BLK, to * BLK)) / (0.3 / Math.SQRT2);
    expect(level(40, 60)).toBeCloseTo(0.5, 1);
    expect(level(61, 63)).toBeCloseTo(1, 1); // suena lo que entra
    expect(level(80, 200)).toBeCloseTo(0.5, 1);
  });

  it('si falla siempre, suena lo que le entra', () => {
    expect(firstDifference(failing((b) => b >= 60), healthy)).toBe(-1);
  });

  it('un NaN que ya venía en el audio dura lo que dura: ni los efectos ni la EQ de la pista se quedan mudos', () => {
    const dirty = tone.slice();
    dirty[60 * BLK + 5] = NaN;
    const after = 90 * BLK;
    for (const slots of [[fx('eq', 'eq')], []]) {
      const compiled = project(slots);
      if (slots.length === 0) compiled.mixer[1]!.eqLow = 6;
      const y = listen(compiled, undefined, dirty);
      const clean = listen(compiled, undefined, tone);
      expect(finite(y.subarray(after))).toBe(true);
      expect(rms(y.subarray(after)) / rms(clean.subarray(after))).toBeCloseTo(1, 2);
    }
  });
});
