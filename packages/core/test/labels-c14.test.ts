/**
 * Crítico de usuario 2026-12-17 · C-14 y C-16: «Master · volume» con la interfaz
 * en español, el volumen como ganancia 0.00–2.00, «Orbit Scope» y «Pista N» fijos.
 */

import { afterEach, describe, expect, it } from 'vitest';
import {
  createEmptyProject,
  createPlaylistTrack,
  decodeMidi,
  describeParamRef,
  formatParamRef,
  setLocale,
  type ParamRef,
} from '../src';

afterEach(() => setLocale('es'));

describe('C-14: etiquetas de destino traducidas', () => {
  it('mixer, mezcla de canal y transporte usan el nombre legible, no la clave', () => {
    const p = createEmptyProject('x');
    const master: ParamRef = { kind: 'mixer', trackIndex: 0, param: 'volume' };
    expect(describeParamRef(master, p)).toMatch(/· Volumen$/);
    expect(describeParamRef({ kind: 'mixer', trackIndex: 0, param: 'eqLow' }, p)).toMatch(/· EQ graves$/);
    expect(describeParamRef({ kind: 'transport', param: 'tempo' }, p)).toBe('Transporte · Tempo');
    setLocale('en');
    expect(describeParamRef(master, p)).toMatch(/· Volume$/);
    expect(describeParamRef({ kind: 'mixer', trackIndex: 0, param: 'stereoWidth' }, p)).toMatch(/· Stereo width$/);
  });

  it('un parámetro de efecto o de instrumento, también (V24-16)', () => {
    const p = createEmptyProject('x');
    p.mixer[1]!.slots[0] = { id: 's1', kind: 'compressor', enabled: true, mix: 1, params: { threshold: -18 } };
    const threshold: ParamRef = { kind: 'effect', trackIndex: 1, slotIndex: 0, param: 'threshold' };
    expect(describeParamRef(threshold, p)).toMatch(/· Umbral$/);
    setLocale('en');
    expect(describeParamRef(threshold, p)).toMatch(/· Threshold$/);
  });
});

describe('C-16: el volumen en dB', () => {
  it('formatParamRef da dB para el volumen de mixer y de canal', () => {
    const p = createEmptyProject('x');
    const master: ParamRef = { kind: 'mixer', trackIndex: 0, param: 'volume' };
    expect(formatParamRef(master, p, 0.5)).toBe('0,0\u00a0dB'); // ganancia 1
    expect(formatParamRef(master, p, 1)).toBe('+6,0\u00a0dB');
    expect(formatParamRef(master, p, 0)).toBe('—');
    expect(formatParamRef({ kind: 'mixer', trackIndex: 0, param: 'stereoWidth' }, p, 0.5)).toBe('100\u00a0%');
  });
});

describe('C-14: nombres de fábrica con tr', () => {
  it('«Pista N» / «Track N» según el idioma', () => {
    expect(createPlaylistTrack('a', 2).name).toBe('Pista 3');
    setLocale('en');
    expect(createPlaylistTrack('a', 2).name).toBe('Track 3');
  });

  it('decodeMidi nombra las pistas sin nombre en el idioma de la interfaz', () => {
    // Formato 1 con una pista sin nombre: un note-on/off en el canal 0.
    const track = [0x00, 0x90, 60, 100, 0x60, 0x80, 60, 0, 0x00, 0xff, 0x2f, 0x00];
    const bytes = new Uint8Array([
      0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 1, 0, 96,
      0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, track.length, ...track,
    ]);
    setLocale('en');
    expect(decodeMidi(bytes).tracks[0]!.name).toBe('Track 1');
  });
});
