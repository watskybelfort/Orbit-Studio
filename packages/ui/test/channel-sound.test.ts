/** El Editor de canal: qué perilla va en qué grupo, y que los dibujos digan lo que suena. */
import { describe, expect, it } from 'vitest';
import { INSTRUMENT_PARAMS, instrumentSpecs, type InstrumentKind } from '@orbit/core';
import { pairUp, soundGroups } from '../src/editors/channel/sound-groups';
import { envelopeAt, envelopeAxes, RELEASE_AT, voiceFilterDb, voiceLfo } from '../src/editors/channel/sound-curves';
import { fromUnit, toUnit } from '../src/plugin-window/plot/axes';

const spec = (kind: InstrumentKind, key: string) => INSTRUMENT_PARAMS[kind].find((s) => s.key === key)!;

describe('los grupos del sonido', () => {
  it.each(Object.keys(INSTRUMENT_PARAMS) as InstrumentKind[])('%s: todas las perillas, una vez, y ningún grupo de una', (kind) => {
    const groups = soundGroups(kind, instrumentSpecs(kind));
    const keys = groups.flatMap((g) => g.specs.map((s) => s.key));
    expect([...keys].sort()).toEqual(instrumentSpecs(kind).map((s) => s.key).sort());
    for (const g of groups) if (g.id !== 'color') expect(g.specs.length, g.title).toBeGreaterThan(1);
  });

  it('Prisma se reparte en ocho', () => {
    const sizes = Object.fromEntries(soundGroups('prisma', instrumentSpecs('prisma')).map((g) => [g.id, g.specs.length]));
    expect(sizes).toEqual({ macros: 8, tone: 6, unison: 3, filter: 5, env: 4, mod: 6, lfo: 5, color: 6 });
  });

  it('un parámetro nuevo no desaparece: sale en Color', () => {
    const groups = soundGroups('prisma', [...instrumentSpecs('prisma'), { key: 'nuevo', label: 'Nuevo', min: 0, max: 1, default: 0 }]);
    expect(groups.find((g) => g.id === 'color')!.specs.at(-1)!.key).toBe('nuevo');
  });
});

describe('cómo se colocan', () => {
  const drawn = new Set(['filter', 'env', 'mod', 'lfo']);
  const laid = (kind: InstrumentKind) => pairUp(soundGroups(kind, instrumentSpecs(kind)).map((g) => ({ ...g, drawn: drawn.has(g.id) })));

  it.each(Object.keys(INSTRUMENT_PARAMS) as InstrumentKind[])('%s: cada fila de dos lleva dos del mismo alto', (kind) => {
    const half = laid(kind).filter((g) => !g.wide);
    expect(half.length % 2).toBe(0);
    for (let i = 0; i < half.length; i += 2) expect(half[i]!.drawn).toBe(half[i + 1]!.drawn);
    expect(laid(kind)).toHaveLength(soundGroups(kind, instrumentSpecs(kind)).length);
  });

  it('Prisma: las macros primero y el color, a lo ancho, al final', () => {
    expect(laid('prisma').map((g) => g.id)).toEqual(['macros', 'tone', 'unison', 'filter', 'env', 'mod', 'lfo', 'color']);
  });

  it('la afinación del Slicer va con sus trozos', () => {
    expect(soundGroups('slicer', instrumentSpecs('slicer')).find((g) => g.id === 'play')!.specs.at(-1)!.key).toBe('pitch');
  });
});

describe('los dibujos', () => {
  const specs = { attack: spec('prisma', 'attack'), decay: spec('prisma', 'decay'), sustain: spec('prisma', 'sustain'), release: spec('prisma', 'release') };
  const v = { attack: 0.05, decay: 0.6, sustain: 0.5, release: 0.3 };

  it('la envolvente sube a 1, cae al sostenido y acaba en cero', () => {
    const axes = envelopeAxes(specs, v.attack);
    const at = envelopeAt(axes, v);
    expect(at(0)).toBe(0);
    expect(at(toUnit(axes.attack, v.attack))).toBeCloseTo(1, 5);
    expect(at(RELEASE_AT - 0.001)).toBeCloseTo(0.5, 1);
    expect(at(1)).toBe(0);
  });

  it('cada nodo vuelve a su valor desde su sitio', () => {
    const axes = envelopeAxes(specs, v.attack);
    for (const [axis, value] of [[axes.attack, 0.05], [axes.decay!, 0.6], [axes.release, 0.3]] as const) expect(fromUnit(axis, toUnit(axis, value))).toBeCloseTo(value, 6);
  });

  it('sin caída, la nota se queda arriba hasta soltarla', () => {
    const axes = envelopeAxes({ attack: specs.attack, release: specs.release }, 0.05);
    expect(envelopeAt(axes, { attack: 0.05, sustain: 1, release: 0.3 })(RELEASE_AT - 0.01)).toBe(1);
  });

  it('el Notch hace un hueco en el corte y deja pasar lo demás', () => {
    expect(voiceFilterDb(3, 1000, 0.15, 1000, 48000)).toBeLessThan(-60);
    expect(voiceFilterDb(3, 1000, 0.15, 50, 48000)).toBeCloseTo(0, 0);
    expect(voiceFilterDb(3, 1000, 0.15, 15000, 48000)).toBeCloseTo(0, 0);
  });

  it('el LFO espera su retardo', () => {
    const lfo = voiceLfo(0, 1, 0.5, 1);
    expect(lfo(0.9)).toBe(0);
    expect(lfo(1.25)).toBeCloseTo(0.5, 5);
  });
});
