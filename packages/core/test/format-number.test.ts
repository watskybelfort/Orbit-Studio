/**
 * Los números que se leen en pantalla (92 §3.7 y §11.2). Los esperados están
 * escritos a mano, con sus signos de verdad: «−» es U+2212 y el espacio antes
 * de la unidad es duro (U+00A0).
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  formatCount,
  formatDb,
  formatGain,
  formatHz,
  formatNumber,
  formatPan,
  formatPercent,
  formatRatio,
  formatSeconds,
  formatTimes,
  formatUnit,
  setLocale,
} from '../src';

const MINUS = '\u2212';
const NBSP = '\u00a0';

afterEach(() => setLocale('es'));

describe('número', () => {
  it('coma en español, punto en inglés', () => {
    expect(formatNumber(141.04, 1)).toBe('141,0');
    setLocale('en');
    expect(formatNumber(141.04, 1)).toBe('141.0');
  });

  it('el signo menos es U+2212, y el más solo si se pide', () => {
    expect(formatNumber(-3.2, 1)).toBe(`${MINUS}3,2`);
    expect(formatNumber(3.2, 1)).toBe('3,2');
    expect(formatNumber(3.2, 1, { signed: true })).toBe('+3,2');
  });

  it('lo que se redondea a cero no lleva signo', () => {
    expect(formatNumber(-0.04, 1)).toBe('0,0');
    expect(formatNumber(0.04, 1, { signed: true })).toBe('0,0');
    expect(formatNumber(-0, 0)).toBe('0');
  });

  it('sin ceros de relleno, si se pide', () => {
    expect(formatNumber(3, 2, { trim: true })).toBe('3');
    expect(formatNumber(3.5, 2, { trim: true })).toBe('3,5');
    expect(formatNumber(100, 0, { trim: true })).toBe('100');
  });

  it('lo que no es un número se dice con una raya', () => {
    expect(formatNumber(Number.NaN, 1)).toBe('—');
    expect(formatNumber(-Infinity, 1)).toBe('—');
  });

  it('una cantidad grande lleva sus miles, en cada idioma', () => {
    expect(formatCount(48000)).toBe('48.000');
    setLocale('en');
    expect(formatCount(48000)).toBe('48,000');
  });
});

describe('decibelios', () => {
  it('un decimal, con su unidad', () => {
    expect(formatDb(-18)).toBe(`${MINUS}18,0${NBSP}dB`);
    expect(formatDb(6, { signed: true })).toBe(`+6,0${NBSP}dB`);
    expect(formatDb(-14.23, { unit: 'LUFS' })).toBe(`${MINUS}14,2${NBSP}LUFS`);
    expect(formatDb(-14.23, { unit: '' })).toBe(`${MINUS}14,2`);
  });

  it('el silencio es una raya: ni menos infinito ni −240', () => {
    for (const db of [-96, -240, -Infinity, Number.NaN]) expect(formatDb(db)).toBe('—');
    expect(formatGain(0)).toBe('—');
  });

  it('una ganancia se lee en decibelios, con el signo a la vista', () => {
    expect(formatGain(1)).toBe(`0,0${NBSP}dB`);
    expect(formatGain(2)).toBe(`+6,0${NBSP}dB`);
    expect(formatGain(0.5)).toBe(`${MINUS}6,0${NBSP}dB`);
  });
});

describe('porcentaje, proporción y veces', () => {
  it('el porcentaje lleva espacio en español y va pegado en inglés', () => {
    expect(formatPercent(0.35)).toBe(`35${NBSP}%`);
    expect(formatPercent(-0.5, { signed: true })).toBe(`${MINUS}50${NBSP}%`);
    setLocale('en');
    expect(formatPercent(0.35)).toBe('35%');
  });

  it('la proporción va junta', () => {
    expect(formatRatio(3.2)).toBe('3,2:1');
    expect(formatRatio(4)).toBe('4:1');
  });

  it('las veces', () => {
    expect(formatTimes(1.2)).toBe('×1,20');
    setLocale('en');
    expect(formatTimes(0.5)).toBe('×0.50');
  });
});

describe('tiempo', () => {
  it('milisegundos por debajo de un segundo, con un decimal si son pocos', () => {
    expect(formatSeconds(0)).toBe(`0${NBSP}ms`);
    expect(formatSeconds(0.0005)).toBe(`0,5${NBSP}ms`);
    expect(formatSeconds(0.35)).toBe(`350${NBSP}ms`);
    expect(formatSeconds(1.25)).toBe(`1,25${NBSP}s`);
    expect(formatSeconds(12.5)).toBe(`12,5${NBSP}s`);
  });

  it('no hay escalón raro donde cambia de unidad', () => {
    expect(formatSeconds(0.00996)).toBe(`10${NBSP}ms`);
    expect(formatSeconds(0.9996)).toBe(`1,00${NBSP}s`);
    expect(formatSeconds(9.996)).toBe(`10,0${NBSP}s`);
  });
});

describe('frecuencia', () => {
  it('hercios y kilohercios, siempre con tres cifras que dicen algo', () => {
    // Un LFO lento salía como «0 Hz».
    expect(formatHz(0.35)).toBe(`0,35${NBSP}Hz`);
    expect(formatHz(80)).toBe(`80${NBSP}Hz`);
    expect(formatHz(440.4)).toBe(`440${NBSP}Hz`);
    expect(formatHz(1250)).toBe(`1,25${NBSP}kHz`);
    expect(formatHz(12500)).toBe(`12,5${NBSP}kHz`);
    expect(formatHz(999.7)).toBe(`1,00${NBSP}kHz`);
  });
});

describe('unidad suelta y panorama', () => {
  it('cualquier unidad, con el mismo espacio', () => {
    expect(formatUnit(3, 'st', 0, { signed: true })).toBe(`+3${NBSP}st`);
    expect(formatUnit(Number.NaN, 'st')).toBe('—');
  });

  it('el panorama', () => {
    expect(formatPan(0)).toBe('C');
    expect(formatPan(-0.004)).toBe('C');
    expect(formatPan(-0.4)).toBe('40L');
    expect(formatPan(1)).toBe('100R');
  });
});
