/**
 * Dónde nace el clip de una toma cuya captura empezó en el pre-roll
 * (`placePrerollClip`, en `input-latency.ts`): la cabeza oculta, la anacrusa,
 * la latencia del aparato y el final de lo anterior.
 */
import { describe, expect, it } from 'vitest';
import { placePrerollClip, placeRecordedClip } from '../src/state/input-latency';

const base = { sampleRate: 48_000, tempoBpm: 120, delaySamples: 0 };
// A 120 BPM un beat son 0.5 s.

describe('placePrerollClip', () => {
  it('sin voz antes del target: el clip nace en el target y oculta el pre-roll en su offset', () => {
    const p = placePrerollClip({ ...base, captureStart: 4, target: 8, durationSec: 6 });
    expect(p).toEqual({ start: 8, audioOffset: 2, lengthBeats: 8, pickup: false });
  });

  it('con voz medio beat antes: arranca en target − 0.5 cuantizado a 1/16', () => {
    // Ataque a 1.76 s de captura = beat 7.52 → 7.5.
    const p = placePrerollClip({ ...base, captureStart: 4, target: 8, durationSec: 6, onsetSec: 1.76 });
    expect(p.start).toBe(7.5);
    expect(p.audioOffset).toBeCloseTo(1.75, 9);
    expect(p.pickup).toBe(true);
    expect(p.lengthBeats).toBeCloseTo(8.5, 9);
  });

  it('nunca antes del final de la toma anterior', () => {
    const p = placePrerollClip({ ...base, captureStart: 4, target: 8, durationSec: 6, onsetSec: 1.6, prevEnd: 7.8 });
    expect(p.start).toBe(7.8);
  });

  it('una voz más de un beat antes no es anacrusa (es la frase anterior)', () => {
    const p = placePrerollClip({ ...base, captureStart: 4, target: 8, durationSec: 6, onsetSec: 1 });
    expect(p).toMatchObject({ start: 8, pickup: false });
  });

  it('con la latencia compensada el offset nunca es negativo, también desde el compás 1', () => {
    const delaySamples = 4800; // 0.1 s = 0.2 beats
    const p = placePrerollClip({ ...base, delaySamples, captureStart: 4, target: 8, durationSec: 6 });
    expect(p.start).toBe(8);
    expect(p.audioOffset).toBeCloseTo(2.1, 9);
    const zero = placePrerollClip({ ...base, delaySamples, captureStart: 0, target: 0, durationSec: 2 });
    expect(zero.start).toBe(0);
    expect(zero.audioOffset).toBeGreaterThanOrEqual(0);
    // Desde el compás 1 coincide con la colocación de siempre.
    const old = placeRecordedClip(0, 2, delaySamples, 48_000, 120);
    expect(zero.audioOffset).toBeCloseTo(old.audioOffset, 9);
    expect(zero.lengthBeats).toBeCloseTo(old.lengthBeats, 9);
  });

  it('sin pre-roll ni latencia es el clip de siempre', () => {
    expect(placePrerollClip({ ...base, captureStart: 8, target: 8, durationSec: 2 })).toEqual({
      start: 8, audioOffset: 0, lengthBeats: 4, pickup: false,
    });
  });
});
