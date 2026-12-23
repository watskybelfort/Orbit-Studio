/** Las perillas de Prisma que llevaba una macro se oyen, en los 133 presets (V24-02). */

import { describe, expect, it } from 'vitest';
import { findParamSpec, INSTRUMENT_PARAMS, PRISMA_PRESETS, prismaPresetParams, prismaPresetRawParams, type PrismaPreset } from '@orbit/core';
import { PrismaVoice, type PrismaDef } from '../src/dsp/prisma-voice';

const SR = 48000;
const defOf = (preset: PrismaPreset, params: Record<string, number>, saved = true): PrismaDef => ({
  layers: preset.layers.map((l) => ({ ...l, params: { ...l.params } })),
  macros: preset.macros.map((m, i) => ({ targets: m.targets, ...(saved ? { saved: params[`macro${i + 1}`]! } : null) })),
});

/** Una nota con su soltada. `now`: las macros como las tiene una curva, sin tocar lo guardado. */
function sound(preset: PrismaPreset, params: Record<string, number>, now: Record<string, number> = {}, saved = true, blocks = 90): Float32Array {
  const keys = preset.layers.map((l) => (l.keyLo <= 48 && l.keyHi >= 48 ? 48 : Math.round((l.keyLo + l.keyHi) / 2)));
  const voice = new PrismaVoice(0, keys[0]!, 1, 0.9, { ...params, ...now }, { sr: SR, samples: new Map() }, defOf(preset, params, saved));
  const n = 128 * blocks;
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let i = 0; i < n; i += 128) {
    if (i === 128 * 20) voice.glideTo(keys[0]! + 5, 0.9);
    if (i === 128 * (blocks - 30)) voice.noteOff();
    if (!voice.render(l, r, i, i + 128, 1, 1)) break;
  }
  voice.dispose();
  const out = new Float32Array(2 * n);
  out.set(l);
  out.set(r, n);
  return out;
}
const same = (a: Float32Array, b: Float32Array): boolean => a.every((v, i) => v === b[i]);

describe('Prisma: la perilla manda', () => {
  // Con el nivel del catálogo, que es el que escribía la macro: al cargarlo hoy, «Nivel» entra más bajo.
  it('con el preset recién cargado suena bit a bit como cuando la macro escribía encima', () => {
    for (const preset of PRISMA_PRESETS) {
      const params = prismaPresetRawParams(preset);
      expect(same(sound(preset, params), sound(preset, params, {}, false)), preset.id).toBe(true);
    }
  });

  it('con una curva sobre la macro, también', () => {
    for (const preset of PRISMA_PRESETS.filter((_, i) => i % 6 === 0)) {
      const params = prismaPresetRawParams(preset);
      for (const now of [{ macro1: 0.13, macro2: 0.9 }, { macro3: 0, macro4: 1 }] as Record<string, number>[]) {
        expect(same(sound(preset, params, now), sound(preset, params, now, false)), preset.id).toBe(true);
      }
    }
  });

  it('girar cualquiera de las que llevaba una macro cambia el sonido', () => {
    const mute: string[] = [];
    let knobs = 0;
    for (const preset of PRISMA_PRESETS) {
      const params = prismaPresetParams(preset);
      const base = sound(preset, params);
      for (const key of new Set(preset.macros.flatMap((m) => m.targets.filter((t) => t.layer < 0).map((t) => t.param)))) {
        knobs++;
        const spec = findParamSpec(INSTRUMENT_PARAMS.prisma, key)!;
        const at = params[key]!;
        const far = at - spec.min > spec.max - at ? spec.min : spec.max;
        const turned = { ...params, [key]: far };
        if (!same(base, sound(preset, turned))) continue;
        // Un ataque o un LFO que entra tarde: con la nota larga. Y la anchura abre lo que esté a un lado: con todo al centro, nada.
        if (key === 'width' && preset.layers.every((l) => l.pan === 0)) continue;
        if (same(sound(preset, params, {}, true, 2200), sound(preset, turned, {}, true, 2200))) mute.push(`${preset.id} ${key}`);
      }
    }
    expect(knobs).toBe(540);
    expect(mute.join('\n')).toEqual('');
  }, 60_000);
});
