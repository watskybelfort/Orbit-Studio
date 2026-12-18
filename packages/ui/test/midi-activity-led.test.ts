import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MIDI_ACTIVITY_MS, midiLedOffIn, midiLedOn } from '../src/settings/midi-activity';

describe('LED de actividad MIDI (auditoría 04-H15)', () => {
  it('se enciende con un mensaje y se apaga a los 250 ms', () => {
    expect(midiLedOn(0, 1000)).toBe(false); // nunca llegó nada
    expect(midiLedOn(1000, 1100)).toBe(true);
    expect(midiLedOn(1000, 1000 + MIDI_ACTIVITY_MS)).toBe(false);
  });

  it('un solo temporizador, hasta el instante exacto del apagado; apagado, ninguno', () => {
    expect(midiLedOffIn(1000, 1100)).toBe(MIDI_ACTIVITY_MS - 100);
    expect(midiLedOffIn(1000, 2000)).toBeNull();
    expect(midiLedOffIn(0, 5)).toBeNull();
  });

  it('la sección MIDI ya no se repinta entera con un intervalo para el LED', () => {
    const src = readFileSync(new URL('../src/settings/MidiSection.tsx', import.meta.url), 'utf8');
    expect(src).not.toMatch(/setInterval\(/);
    expect(src).toMatch(/<MidiActivityLed \/>/);
    // lastMessageAt solo lo lee el LED.
    expect(src.match(/s\.lastMessageAt/g)).toHaveLength(1);
  });
});
