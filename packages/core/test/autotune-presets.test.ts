/**
 * Presets del Orbit Autotune (model/autotune-presets.ts, docs/AUTOTUNE.md §2.3).
 */

import { describe, expect, it } from 'vitest';
import {
  AUTOTUNE_CONTEXT_KEYS,
  AUTOTUNE_PRESETS,
  AUTOTUNE_PRESET_KEYS,
  EFFECT_PARAMS,
  applyAutotunePreset,
  autotuneWarnings,
  defaultEffectParams,
  findAutotunePreset,
  matchAutotunePreset,
} from '../src';

describe('AUTOTUNE_PRESETS', () => {
  it('trae al menos los seis del contrato, con ids únicos y texto', () => {
    const labels = AUTOTUNE_PRESETS.map((p) => p.label);
    for (const want of ['Trap duro', 'Reggaetón', 'Natural', 'Boom bap suave', 'Robot extremo', 'Ardilla (sin formantes)']) {
      expect(labels).toContain(want);
    }
    const ids = AUTOTUNE_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of AUTOTUNE_PRESETS) {
      expect(p.id).toMatch(/^[a-z0-9-]+$/);
      expect(p.why.length).toBeGreaterThan(20);
    }
  });

  it('cada preset fija TODOS los params de carácter, dentro de rango, y ninguno de contexto', () => {
    const specs = new Map(EFFECT_PARAMS.autotune.map((s) => [s.key, s]));
    // Las dos listas reparten los params del efecto sin huecos ni solapes.
    expect([...AUTOTUNE_PRESET_KEYS, ...AUTOTUNE_CONTEXT_KEYS].sort()).toEqual([...specs.keys()].sort());
    for (const p of AUTOTUNE_PRESETS) {
      expect(Object.keys(p.params).sort()).toEqual([...AUTOTUNE_PRESET_KEYS].sort());
      for (const key of AUTOTUNE_CONTEXT_KEYS) expect(p.params).not.toHaveProperty(key);
      for (const [key, value] of Object.entries(p.params)) {
        const spec = specs.get(key)!;
        expect(value).toBeGreaterThanOrEqual(spec.min);
        expect(value).toBeLessThanOrEqual(spec.max);
      }
    }
  });

  it('cada uno suena a lo que dice', () => {
    const p = (id: string) => findAutotunePreset(id)!.params;
    const trap = AUTOTUNE_PRESETS.find((x) => x.label === 'Trap duro')!.params;
    expect(trap['speed']).toBe(0);
    expect(trap['vibrato']).toBe(0);
    expect(trap['preserve']).toBe(1);
    const natural = AUTOTUNE_PRESETS.find((x) => x.label === 'Natural')!.params;
    expect(natural['speed']).toBeGreaterThanOrEqual(40);
    expect(natural['speed']).toBeLessThanOrEqual(80);
    expect(natural['humanize']).toBeGreaterThan(0);
    const ardilla = AUTOTUNE_PRESETS.find((x) => x.label === 'Ardilla (sin formantes)')!.params;
    expect(ardilla['preserve']).toBe(0);
    expect(ardilla['transpose']).toBeGreaterThan(0);
    // Ninguno salvo la ardilla transpone ni toca las formantes.
    for (const x of AUTOTUNE_PRESETS) {
      if (x.params === ardilla) continue;
      expect(x.params['transpose']).toBe(0);
      expect(x.params['preserve']).toBe(1);
    }
    expect(p('boom-bap-suave')['speed']!).toBeGreaterThan(natural['speed']!);
  });

  it('son inmutables', () => {
    expect(Object.isFrozen(AUTOTUNE_PRESETS)).toBe(true);
    for (const p of AUTOTUNE_PRESETS) expect(Object.isFrozen(p.params)).toBe(true);
  });
});

describe('applyAutotunePreset / matchAutotunePreset', () => {
  it('aplica el carácter y respeta la tonalidad, el rango, la máscara, el modo MIDI y Formantes/Directo', () => {
    const before: Record<string, number> = { ...defaultEffectParams('autotune'), root: 2, scale: 1, noteMask: 5, range: 2, midi: 1, mode: 0, transpose: 7 };
    const after = applyAutotunePreset(before, 'natural');
    expect(after).not.toBe(before);
    expect(before['transpose']).toBe(7);
    for (const key of AUTOTUNE_CONTEXT_KEYS) expect(after[key]).toBe(before[key]);
    expect(after['transpose']).toBe(0);
    expect(after['speed']).toBe(findAutotunePreset('natural')!.params['speed']);
  });

  it('pasar de un preset a otro no deja restos', () => {
    const base = defaultEffectParams('autotune');
    const twice = applyAutotunePreset(applyAutotunePreset(base, 'ardilla'), 'trap-duro');
    expect(twice).toEqual(applyAutotunePreset(base, 'trap-duro'));
  });

  it('un id desconocido devuelve una copia sin tocar', () => {
    const base = defaultEffectParams('autotune');
    expect(applyAutotunePreset(base, 'no-existe')).toEqual(base);
    expect(findAutotunePreset('no-existe')).toBeUndefined();
  });

  it('reconoce el preset puesto, y nada si se toca una perilla', () => {
    for (const p of AUTOTUNE_PRESETS) {
      const params = applyAutotunePreset({ ...defaultEffectParams('autotune'), root: 4 }, p.id);
      expect(matchAutotunePreset(params)?.id).toBe(p.id);
      expect(matchAutotunePreset({ ...params, amount: 0.37 })).toBeNull();
    }
    // Los params de fábrica no son ningún preset (vibrato 1, velocidad 0).
    expect(matchAutotunePreset(defaultEffectParams('autotune'))).toBeNull();
  });
});

describe('autotuneWarnings', () => {
  const ids = (p: Record<string, number>) => autotuneWarnings({ ...defaultEffectParams('autotune'), ...p }).map((w) => w.id);

  it('de fábrica (Directo, sin transponer) no avisa de nada', () => {
    expect(ids({})).toEqual([]);
    // Afinar mueve menos de 2 st: no cuenta como transponer.
    expect(ids({ transpose: 1 })).toEqual([]);
  });

  it('en Directo, transponer avisa de que arrastra las formantes (ronda 1 del crítico)', () => {
    expect(ids({ transpose: 5 })).toEqual(['directo-arrastra-formantes']);
    expect(ids({ transpose: -12 })).toEqual(['directo-arrastra-formantes']);
  });

  it('en Directo, formante y conservar formantes avisan de que no actúan', () => {
    expect(ids({ formant: 3 })).toEqual(['formante-solo-en-calidad']);
    expect(ids({ preserve: 0 })).toEqual(['formante-solo-en-calidad']);
  });

  it('en Formantes nada de eso aplica, pero avisa de la latencia para el monitor', () => {
    expect(ids({ mode: 0, transpose: 5, formant: 3 })).toEqual(['calidad-no-es-para-monitor']);
    for (const w of autotuneWarnings({ mode: 0 })) expect(w.text.length).toBeGreaterThan(20);
  });
});
