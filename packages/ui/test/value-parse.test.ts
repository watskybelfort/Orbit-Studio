/** Escribir el valor de un control: lo que se teclea acaba siendo lo que se ve (IOS-03, PLG-21). */
import { afterEach, describe, expect, it } from 'vitest';
import {
  EFFECT_PARAMS,
  findParamSpec,
  formatGain,
  formatNumber,
  formatPan,
  formatParamValue,
  formatPercent,
  formatTimes,
  formatUnit,
  INSTRUMENT_PARAMS,
  paramStep,
  setLocale,
  type EffectKind,
  type ParamSpec,
} from '@orbit/core';
import { fromPosition, toPosition } from '../src/widgets/knob-scale';
import { parseValue, readNumber, type ValueScale } from '../src/widgets/value-parse';

afterEach(() => setLocale('es'));

function scale(min: number, max: number, format: (v: number) => string, more: Partial<ValueScale> & { curve?: 'lin' | 'exp' } = {}): ValueScale {
  const curve = more.curve ?? 'lin';
  return {
    min,
    max,
    value: more.value ?? min,
    format,
    step: more.step,
    toPosition: (v) => toPosition(v, min, max, curve),
    fromPosition: (t) => fromPosition(t, min, max, curve),
  };
}
const param = (spec: ParamSpec, value = spec.default): ValueScale =>
  scale(spec.min, spec.max, (v) => formatParamValue(spec, v), { curve: spec.curve, value, step: paramStep(spec) });
const fx = (kind: EffectKind, key: string) => findParamSpec(EFFECT_PARAMS[kind], key)!;

describe('leer un número', () => {
  it('con coma o punto, con el menos de verdad o el guion, con miles', () => {
    expect(readNumber('-18')).toBe(-18);
    expect(readNumber('−18,5')).toBe(-18.5);
    expect(readNumber(' 140.5 ')).toBe(140.5);
    expect(readNumber(',5')).toBe(0.5);
    expect(readNumber('1.200,5')).toBe(1200.5);
    expect(readNumber('1,200.5')).toBe(1200.5);
    expect(readNumber('128 BPM')).toBe(128);
  });

  it('una fracción vale lo que vale; lo demás, nada', () => {
    expect(readNumber('1/8')).toBe(0.125);
    expect(readNumber('1/0')).toBeNull();
    expect(readNumber('hola')).toBeNull();
    expect(readNumber('')).toBeNull();
  });
});

describe('lo que pide la auditoría: «2k», «-18», «1/8», «35%»', () => {
  it('2k en un corte', () => {
    const cutoff = fx('autofilter', 'cutoff');
    expect(parseValue('2k', param(cutoff))).toBe(2000);
    expect(parseValue('2 kHz', param(cutoff))).toBe(2000);
    expect(parseValue('440', param(cutoff, 800))).toBe(440);
    expect(parseValue('440 Hz', param(cutoff, 5000))).toBe(440);
  });

  it('sin unidad manda la que se está viendo; si no cabe, la otra', () => {
    const cutoff = fx('autofilter', 'cutoff');
    // Se ve «800 Hz»: 2 Hz no cabe en el recorrido, 2 kHz sí.
    expect(parseValue('2', param(cutoff, 800))).toBe(2000);
    // Se ve «1,20 kHz»: 5000 kHz no cabe, 5000 Hz sí.
    expect(parseValue('5000', param(cutoff, 1200))).toBe(5000);
    const attack = fx('compressor', 'attack');
    expect(parseValue('15', param(attack, 0.01))).toBe(0.015);
    expect(parseValue('0,1 s', param(attack, 0.01))).toBe(0.1);
  });

  it('-18 en un umbral, con guion o con el menos de verdad', () => {
    const threshold = fx('compressor', 'threshold');
    for (const text of ['-18', '−18', '-18 dB', '-18,0', '−18db']) expect(parseValue(text, param(threshold))).toBe(-18);
  });

  it('35% en una mezcla, y con más cifras de las que se ven', () => {
    const mix = scale(0, 1, formatPercent);
    expect(parseValue('35%', mix)).toBe(0.35);
    expect(parseValue('35', mix)).toBe(0.35);
    expect(parseValue('35,4', mix)).toBeCloseTo(0.354, 6);
    expect(parseValue('99,7', mix)).toBeCloseTo(0.997, 6);
    expect(parseValue('100', mix)).toBe(1);
    expect(parseValue('0', mix)).toBe(0);
  });

  it('1/8 donde el control enseña fracciones, y en un factor', () => {
    const names = ['1/4', '1/8', '1/16'];
    const rate = scale(0, 2, (v) => names[Math.round(v)]!, { step: 1 });
    expect(parseValue('1/8', rate)).toBe(1);
    expect(parseValue('1/16', rate)).toBe(2);
    const times = scale(0.25, 4, formatTimes, { curve: 'exp', value: 1 });
    expect(parseValue('1/2', times)).toBeCloseTo(0.5, 6);
    expect(parseValue('×2', times)).toBe(2);
    expect(parseValue('x1,5', times)).toBe(1.5);
  });
});

describe('cada cosa, en lo suyo', () => {
  it('un volumen se escribe en decibelios', () => {
    const volume = scale(0, 2, formatGain, { value: 1 });
    expect(parseValue('0', volume)).toBe(1);
    expect(20 * Math.log10(parseValue('-6', volume)!)).toBeCloseTo(-6, 2);
    expect(20 * Math.log10(parseValue('-3,25 dB', volume)!)).toBeCloseTo(-3.25, 2);
    expect(parseValue('-inf', volume)).toBe(0);
    expect(parseValue('—', volume)).toBe(0);
    expect(parseValue('-140', volume)).toBe(0);
    expect(parseValue('40', volume)).toBe(2);
  });

  it('el paneo, con su lado o con signo', () => {
    const pan = scale(-1, 1, formatPan, { value: 0 });
    expect(parseValue('40L', pan)).toBe(-0.4);
    expect(parseValue('40 i', pan)).toBe(-0.4);
    expect(parseValue('L40', pan)).toBe(-0.4);
    expect(parseValue('-40', pan)).toBe(-0.4);
    expect(parseValue('65R', pan)).toBe(0.65);
    expect(parseValue('65 d', pan)).toBe(0.65);
    expect(parseValue('65', pan)).toBe(0.65);
    expect(parseValue('c', pan)).toBe(0);
    expect(parseValue('centro', pan)).toBe(0);
    expect(parseValue('100l', pan)).toBe(-1);
  });

  it('la palabra que enseña en un extremo también se escribe', () => {
    const width = scale(0, 2, (v) => (v === 0 ? 'Mono' : formatPercent(v)), { value: 1 });
    expect(parseValue('mono', width)).toBe(0);
    expect(parseValue('0', width)).toBe(0);
    expect(parseValue('150', width)).toBe(1.5);
    const speed = scale(0, 200, (v) => (Math.round(v) === 0 ? 'Al instante' : formatUnit(v, 'ms')), { value: 40 });
    expect(parseValue('al instante', speed)).toBe(0);
    expect(parseValue('0', speed)).toBe(0);
    expect(parseValue('20', speed)).toBe(20);
  });

  it('una proporción, con «:1» o sin él', () => {
    const ratio = fx('compressor', 'ratio');
    expect(parseValue('4', param(ratio))).toBe(4);
    expect(parseValue('4:1', param(ratio))).toBe(4);
    expect(parseValue('2,5:1', param(ratio))).toBe(2.5);
  });

  it('lo que se cuenta va entero', () => {
    const octave = INSTRUMENT_PARAMS.synth.find((s) => s.key === 'octave')!;
    expect(parseValue('1', param(octave))).toBe(1);
    expect(parseValue('-1,4', param(octave))).toBe(-1);
    expect(parseValue('9', param(octave))).toBe(2);
    const unison = INSTRUMENT_PARAMS.synth.find((s) => s.key === 'unison')!;
    expect(parseValue('3 voces', param(unison))).toBe(3);
    expect(parseValue('3', param(unison))).toBe(3);
  });

  it('lo que se pasa del recorrido se queda en el tope', () => {
    const threshold = fx('compressor', 'threshold');
    expect(parseValue('-200', param(threshold))).toBe(threshold.min);
    expect(parseValue('50', param(threshold))).toBe(threshold.max);
  });

  it('lo que no se entiende, o va en otra unidad, no cambia nada', () => {
    const threshold = fx('compressor', 'threshold');
    for (const text of ['', '  ', 'hola', '35 %', '2 kHz', '3 s', '--3']) expect(parseValue(text, param(threshold))).toBeNull();
  });
});

describe('ida y vuelta: escribir lo que se ve deja lo que se ve', () => {
  const all = [...Object.entries(INSTRUMENT_PARAMS), ...Object.entries(EFFECT_PARAMS)].flatMap(([kind, specs]) =>
    specs.filter((s) => !s.options).map((spec) => ({ name: `${kind}.${spec.key}`, spec })),
  );

  for (const locale of ['es', 'en'] as const) {
    it(`todos los parámetros, en ${locale}`, () => {
      setLocale(locale);
      const wrong: string[] = [];
      for (const { name, spec } of all) {
        const step = paramStep(spec);
        for (let i = 0; i <= 10; i++) {
          let v = fromPosition(i / 10, spec.min, spec.max, spec.curve ?? 'lin');
          if (step) v = Math.round(v / step) * step;
          const text = formatParamValue(spec, v);
          const back = parseValue(text, param(spec, v));
          if (back === null || formatParamValue(spec, back) !== text) wrong.push(`${name} «${text}» → ${back === null ? 'nada' : formatParamValue(spec, back)}`);
        }
      }
      expect(wrong).toEqual([]);
    });
  }

  it('un número redondo queda redondo, sin colas', () => {
    expect(parseValue('440', scale(20, 20000, (v) => formatUnit(v, 'Hz'), { curve: 'exp', value: 100 }))).toBe(440);
    expect(parseValue('0,7', scale(0, 1, (v) => formatNumber(v, 2)))).toBe(0.7);
  });
});
