/** Los preajustes de fábrica dicen cosas que el efecto entiende. Cómo suenan se mide aparte. */

import { describe, expect, it } from 'vitest';
import {
  EFFECT_CONTEXT_KEYS,
  EFFECT_PARAMS,
  EFFECT_PRESETS,
  addEffectCommand,
  createEmptyProject,
  effectPresets,
  findParamSpec,
  freshEffectParams,
  newId,
  applyCommand,
  type EffectKind,
  type EffectSlot,
} from '../src';

describe('los preajustes de fábrica', () => {
  it('son de un efecto que existe, cinco como mucho, y no se repiten', () => {
    expect(new Set(EFFECT_PRESETS.map((p) => p.id)).size).toBe(EFFECT_PRESETS.length);
    for (const kind of Object.keys(EFFECT_PARAMS) as EffectKind[]) {
      const names = effectPresets(kind).map((p) => p.name);
      expect(names.length, kind).toBeLessThanOrEqual(5);
      expect(new Set(names).size, kind).toBe(names.length);
    }
  });

  it.each(EFFECT_PRESETS.map((p) => [p.id, p] as const))('%s: claves suyas, dentro de rango y sin tocar el contexto', (_, preset) => {
    for (const [key, value] of Object.entries(preset.params)) {
      const spec = findParamSpec(EFFECT_PARAMS[preset.kind], key);
      expect(spec, key).toBeDefined();
      expect(value, key).toBeGreaterThanOrEqual(spec!.min);
      expect(value, key).toBeLessThanOrEqual(spec!.max);
      if (spec!.options) expect(Number.isInteger(value), key).toBe(true);
      expect(EFFECT_CONTEXT_KEYS[preset.kind] ?? [], key).not.toContain(key);
    }
  });
});

describe('a la vista, cuatro mandos como mucho; el resto, detrás de «Más»', () => {
  it('los efectos que reparten sus mandos cumplen el tope', () => {
    for (const [kind, specs] of Object.entries(EFFECT_PARAMS)) {
      if (!specs.some((s) => s.more)) continue;
      expect(specs.filter((s) => !s.more).length, kind).toBeLessThanOrEqual(4);
    }
  });
});

describe('Clip en el Máster', () => {
  const slot = (kind: EffectKind): EffectSlot => ({ id: newId(), kind, enabled: true, mix: 1, params: freshEffectParams(kind) });
  const kinds = (order: EffectKind[], trackIndex = 0): (string | undefined)[] => {
    const project = createEmptyProject();
    for (let i = 0; i < 10; i++) project.mixer[trackIndex]!.slots[i] = null;
    order.forEach((kind, i) => (project.mixer[trackIndex]!.slots[i] = slot(kind)));
    applyCommand(project, addEffectCommand(project, { chain: 'insert', trackIndex }, order.length, slot('clipper')));
    return project.mixer[trackIndex]!.slots.map((s) => s?.kind).filter(Boolean);
  };

  it('entra delante del limitador, que detrás no hace nada', () => {
    expect(kinds(['eq', 'limiter'])).toEqual(['eq', 'clipper', 'limiter']);
    expect(kinds(['limiter', 'stereo'])).toEqual(['clipper', 'limiter', 'stereo']);
  });

  it('sin limitador, o en otra pista, al final', () => {
    expect(kinds(['eq'])).toEqual(['eq', 'clipper']);
    expect(kinds(['eq', 'limiter'], 3)).toEqual(['eq', 'limiter', 'clipper']);
  });
});
