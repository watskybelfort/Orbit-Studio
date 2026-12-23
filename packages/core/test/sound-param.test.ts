/** Qué oye el motor de lo que hay guardado en un efecto (91 §5, regla 3). */

import { describe, expect, it } from 'vitest';
import { EFFECT_PARAMS, completeEffectParams, soundParam, type EffectKind } from '../src/index';

const spec = (kind: EffectKind, key: string) => EFFECT_PARAMS[kind].find((s) => s.key === key)!;

describe('un valor guardado, como lo oye el motor', () => {
  it('lo que no es un número vale lo de fábrica', () => {
    const feedback = spec('delay', 'feedback');
    for (const bad of [NaN, Infinity, -Infinity, '0.9', null, undefined, {}]) {
      expect(soundParam(feedback, bad)).toBe(feedback.default);
    }
    // Un archivo no puede guardar un NaN, pero sí un número que no cabe.
    expect(completeEffectParams('delay', JSON.parse('{ "feedback": 1e999, "filter": 900 }'))).toMatchObject({
      feedback: feedback.default,
      filter: 900,
    });
  });

  it('un selector vale siempre una de sus opciones, la más cercana', () => {
    const time = spec('delay', 'time');
    expect([-3, 0.4, 0.6, 3.42, 7, 99].map((v) => soundParam(time, v))).toEqual([0, 0, 1, 3, 7, 7]);
    for (const [kind, specs] of Object.entries(EFFECT_PARAMS)) {
      for (const s of specs) if (s.options) expect(s.max - s.min + 1, `${kind}.${s.key}`).toBe(s.options.length);
    }
  });

  it('un valor fuera de su perilla se queda: el compositor pone la banda media a 14 kHz', () => {
    const mid = spec('eq', 'midFreq');
    expect(mid.max).toBeLessThan(14500);
    expect(soundParam(mid, 14500)).toBe(14500);
  });

  it('los de un plugin, y los de un efecto de una versión más nueva, pasan tal cual', () => {
    expect(completeEffectParams('plugin', { depth: 0.3 })).toEqual({ depth: 0.3 });
    expect(completeEffectParams('tiempo' as EffectKind, { mode: 1.3 })).toEqual({ mode: 1.3 });
  });
});
