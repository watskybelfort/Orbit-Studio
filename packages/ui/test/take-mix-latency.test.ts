/**
 * PDC del motor (263bfd5): con un Autotune o un limitador en el proyecto, lo
 * que oye quien graba va `mixLatencySeconds()` tarde, y la toma tiene que
 * correrse también eso para caer alineada con el beat.
 */

import { describe, expect, it } from 'vitest';
import { placeRecordedClip, takeCompensationSamples } from '../src/state/input-latency';
import { readSource } from './read-source';

const SR = 48000;

describe('la toma compensa la latencia de la mezcla', () => {
  it('calibrado: el bucle medido más la mezcla (el chirp no pasa por la mezcla)', () => {
    expect(takeCompensationSamples(480, 0, 0.02, SR)).toBe(480);
    expect(takeCompensationSamples(480, 64 / SR, 0.02, SR)).toBe(544);
  });

  it('sin calibrar: la salida del contexto más la mezcla; sin audio arrancado, solo la mezcla', () => {
    expect(takeCompensationSamples(0, 0.01, 0.02, SR)).toBe(1440);
    expect(takeCompensationSamples(0, 0.01, null, SR)).toBe(480);
    expect(takeCompensationSamples(0, 0, null, SR)).toBe(0);
  });

  it('con mixLatency > 0, una toma cantada encima del beat retrasado cae en su sitio', () => {
    // Beat a 120 BPM; el cantante entra justo en el compás 2 (beat 4) de lo
    // que OYE. Con 10 ms de mezcla y 5 ms de bucle, lo oído iba 15 ms tarde:
    // la grabación arranca en el beat 4 del transporte pero su voz llega 15 ms
    // después. Compensado, el clip empieza 15 ms antes y la voz cae en el 4.
    const tempo = 120;
    const lateSec = 0.015;
    const delay = takeCompensationSamples(Math.round(0.005 * SR), 0.01, 0.003, SR);
    const placed = placeRecordedClip(4, 2, delay, SR, tempo);
    const voiceAtBeat = placed.start + (lateSec * tempo) / 60;
    expect(voiceAtBeat).toBeCloseTo(4, 6);
    // Sin sumar la mezcla, la voz quedaba 10 ms tarde.
    const without = placeRecordedClip(4, 2, Math.round(0.005 * SR), SR, tempo);
    expect(without.start + (lateSec * tempo) / 60 - 4).toBeCloseTo((0.01 * tempo) / 60, 6);
  });

  it('el grabador la usa al empezar la toma', () => {
    const src = readSource('state/recorder.ts');
    expect(src).toMatch(/latency: takeCompensationSamples\(\s*getLatencyCompensationSamples\(\),\s*engine\.mixLatencySeconds\(\),\s*engine\.outputLatencySeconds\(\),/);
  });
});
