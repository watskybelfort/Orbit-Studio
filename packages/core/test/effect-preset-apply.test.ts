/** Poner un preajuste, reconocerlo, y guardar y leer los de cada uno (PLG-16). */

import { describe, expect, it } from 'vitest';
import {
  EFFECT_CONTEXT_KEYS,
  EFFECT_PRESETS,
  applyCommand,
  applyEffectPresetCommand,
  createEmptyProject,
  defaultEffectParams,
  findSlot,
  matchEffectPreset,
  presetFromSlot,
  presetValues,
  readEffectPreset,
  type EffectKind,
  type EffectSlot,
} from '../src';

const slot = (kind: EffectKind, over: Partial<EffectSlot> = {}): EffectSlot => ({ id: 'fx', kind, enabled: true, mix: 1, params: defaultEffectParams(kind), ...over });
const put = (s: EffectSlot) => {
  const project = createEmptyProject();
  applyCommand(project, { type: 'setEffect', trackIndex: 1, slotIndex: 0, slot: s });
  return project;
};

describe('poner uno de fábrica', () => {
  it.each(EFFECT_PRESETS.map((p) => [p.id, p] as const))('%s: suena igual venga de donde venga, se reconoce y se deshace', (_, preset) => {
    const results = [slot(preset.kind), slot(preset.kind, { params: Object.fromEntries(Object.keys(defaultEffectParams(preset.kind)).map((k) => [k, 0.33])) })].map((from) => {
      const project = put(from);
      const before = structuredClone(findSlot(project, 'fx')!.slot);
      const command = applyEffectPresetCommand(project, 'fx', preset);
      const inverse = command && applyCommand(project, command);
      const after = structuredClone(findSlot(project, 'fx')!.slot);
      expect(matchEffectPreset(after, EFFECT_PRESETS)?.id).toBe(preset.id);
      expect(applyEffectPresetCommand(project, 'fx', preset)).toBeNull();
      if (inverse) applyCommand(project, inverse);
      expect(findSlot(project, 'fx')!.slot).toEqual(before);
      return after.params;
    });
    // Lo de contexto se queda como estaba en cada uno (un selector en 0,33 se lee 0); todo lo demás, igual.
    const context = EFFECT_CONTEXT_KEYS[preset.kind] ?? [];
    for (const key of context) expect([results[0]![key], results[1]![key]], key).toEqual([defaultEffectParams(preset.kind)[key], 0]);
    const heard = (params: Record<string, number>) => Object.fromEntries(Object.entries(params).filter(([key]) => !context.includes(key)));
    expect(heard(results[0]!)).toEqual(heard(results[1]!));
  });

  it('no toca el encendido ni a quién escucha, y sin mezcla la deja como estaba', () => {
    const project = put(slot('compressor', { enabled: false, sidechainSource: 3, mix: 0.4 }));
    applyCommand(project, applyEffectPresetCommand(project, 'fx', { kind: 'compressor', params: { ratio: 9 } })!);
    expect(findSlot(project, 'fx')!.slot).toMatchObject({ enabled: false, sidechainSource: 3, mix: 0.4, params: { ratio: 9, threshold: -18 } });
  });

  it('el de otro efecto, o el de otro plugin, no se pone', () => {
    const project = put(slot('plugin', { pluginId: 'a', params: { x: 1 } }));
    expect(applyEffectPresetCommand(project, 'fx', { kind: 'reverb', params: {} })).toBeNull();
    expect(applyEffectPresetCommand(project, 'fx', { kind: 'plugin', pluginId: 'b', params: { x: 2 } })).toBeNull();
    applyCommand(project, applyEffectPresetCommand(project, 'fx', { kind: 'plugin', pluginId: 'a', params: { x: 2 } })!);
    expect(findSlot(project, 'fx')!.slot.params).toEqual({ x: 2 });
  });
});

describe('guardar los propios', () => {
  it('ida y vuelta por el archivo, con la mezcla y lo que se sale de la perilla', () => {
    // El compositor deja la banda media por encima de los 8 kHz de la perilla.
    const from = slot('eq', { mix: 0.7, params: { ...defaultEffectParams('eq'), midFreq: 14000, midGain: 2 } });
    const saved = readEffectPreset(JSON.parse(JSON.stringify(presetFromSlot(from, 'Mío'))))!;
    expect(saved).toMatchObject({ name: 'Mío', kind: 'eq', mix: 0.7, params: { midFreq: 14000, midGain: 2 } });
    expect(matchEffectPreset(from, [saved])).toBe(saved);
    expect(matchEffectPreset({ ...from, mix: 1 }, [saved])).toBeNull();
  });

  it('de un archivo tocado a mano solo queda lo que se entiende', () => {
    const raw = JSON.parse('{"id":"a","kind":"delay","name":"  Eco  ","mix":7,"params":{"feedback":0.5,"time":"x","otra":3,"__proto__":{"roto":1}}}') as unknown;
    expect(readEffectPreset(raw)).toEqual({ id: 'a', kind: 'delay', name: 'Eco', params: { feedback: 0.5 } });
    // Lo que falta es lo de fábrica, no un hueco.
    expect(presetValues(slot('delay'), readEffectPreset(raw)!).params).toEqual({ ...defaultEffectParams('delay'), feedback: 0.5 });
    for (const bad of [null, 3, [], {}, { id: 'a', kind: 'del-futuro', name: 'x', params: {} }, { id: 'a', kind: 'eq', name: ' ', params: {} }, { id: 'a', kind: 'plugin', name: 'x', params: {} }, { id: 'a', kind: 'eq', name: 'x' }]) {
      expect(readEffectPreset(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});
