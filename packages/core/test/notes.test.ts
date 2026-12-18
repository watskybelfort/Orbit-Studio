import { describe, expect, it } from 'vitest';
import { noteToMidi } from '../src/model/notes';

describe('noteToMidi', () => {
  it('convierte nombres válidos con la convención C5 = 60', () => {
    expect(noteToMidi('C5')).toBe(60);
    expect(noteToMidi('c5')).toBe(60);
    expect(noteToMidi('Bb3')).toBe(46);
    expect(noteToMidi('C0')).toBe(0);
    expect(noteToMidi('G10')).toBe(127);
  });

  it('un nombre mal formado dice cómo se escribe una nota', () => {
    expect(() => noteToMidi('H2')).toThrow(/Nota inválida.*F2/);
    expect(() => noteToMidi('C')).toThrow(/Nota inválida.*F2/);
  });

  it('rechaza notas fuera del rango MIDI 0..127', () => {
    expect(() => noteToMidi('C99')).toThrow(/fuera de 0\.\.127/);
    expect(() => noteToMidi('C-1')).toThrow(/fuera de 0\.\.127/);
  });
});
