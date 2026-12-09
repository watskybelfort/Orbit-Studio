/**
 * El resumen de análisis conserva la rejilla y la sonoridad (v3.19).
 *
 * Antes se quedaba con el BPM a la décima y la tonalidad, y tiraba el 1 del
 * compás y el periodo exacto: con eso no se puede cuadrar un loop al
 * milisegundo. Aquí se comprueba que (1) el resumen guarda lo que el cuadre
 * necesita, (2) lo guardado antes sigue leyéndose —sin rejilla, y diciéndolo—
 * y (3) un campo corrupto se cae solo, sin llevarse la entrada.
 */

import { describe, expect, it } from 'vitest';
import type { AudioAnalysis } from '@orbit/engine';
import {
  hasGrid,
  parseStoredAnalysis,
  summarizeAnalysis,
} from '../src/state/audio-analysis-summary';

function analysis(): AudioAnalysis {
  return {
    durationSec: 6.86,
    analyzedSec: 6.86,
    loudness: { lufs: -8.234, peakDb: -0.31 },
    tempo: {
      bpm: 140.01,
      confidence: 0.82,
      candidates: [{ bpm: 140.01, confidence: 0.8, octave: 0, score: 1, periodicity: 0.9 }],
      grid: {
        offsetSec: 0.00041,
        downbeatSec: 0.42898,
        beatsPerBar: 4,
        beatPeriodSec: 0.4285651234,
        stability: 0.97,
        beatTimes: [0.00041, 0.42898],
        downbeatConfidence: 0.71,
        phaseRefined: true,
      },
    },
    key: null,
  };
}

describe('resumen con rejilla', () => {
  it('guarda periodo exacto, primer pulso, el 1, su confianza y la sonoridad', () => {
    const s = summarizeAnalysis(analysis(), 1);
    expect(s.bpm).toBe(140);
    // El periodo NO se redondea con el BPM: a microsegundos.
    expect(s.beatPeriodSec).toBe(0.428565);
    expect(s.firstBeatSec).toBe(0.0004);
    expect(s.downbeatSec).toBe(0.429);
    expect(s.downbeatConfidence).toBe(0.71);
    expect(s.gridStability).toBe(0.97);
    expect(s.gridRefined).toBe(true);
    expect(s.lufs).toBe(-8.2);
    expect(s.peakDb).toBe(-0.3);
    expect(hasGrid(s)).toBe(true);
    // Y vuelve igual de settings.json.
    const back = parseStoredAnalysis(JSON.parse(JSON.stringify({ k: s })))['k']!;
    expect(back).toEqual(s);
  });

  it('sin tempo no hay rejilla; sin sonoridad (silencio) no hay LUFS', () => {
    const s = summarizeAnalysis({ ...analysis(), tempo: null, loudness: undefined }, 1);
    expect(hasGrid(s)).toBe(false);
    expect(s.downbeatSec).toBeUndefined();
    expect(s.lufs).toBeUndefined();
  });

  it('lo guardado antes de la v3.19 se lee igual, sin rejilla', () => {
    const old = parseStoredAnalysis({
      abc: { bpm: 92, bpmConfidence: 0.8, keyRoot: 9, keyMode: 'minor', durationSec: 10, at: 5 },
    })['abc']!;
    expect(old.bpm).toBe(92);
    expect(old.keyRoot).toBe(9);
    expect(hasGrid(old)).toBe(false);
  });

  it('un campo de rejilla corrupto se cae solo y el resto se queda', () => {
    const parsed = parseStoredAnalysis({
      abc: {
        bpm: 140,
        durationSec: 8,
        at: 1,
        beatPeriodSec: -3,
        downbeatSec: 'mucho',
        firstBeatSec: 0.01,
        downbeatConfidence: 7,
        gridRefined: 'sí',
        lufs: -900,
        peakDb: Number.NaN,
      },
    })['abc']!;
    expect(parsed.bpm).toBe(140);
    expect(parsed.beatPeriodSec).toBeUndefined();
    expect(parsed.downbeatSec).toBeUndefined();
    expect(parsed.firstBeatSec).toBe(0.01);
    expect(parsed.downbeatConfidence).toBe(1);
    expect(parsed.gridRefined).toBeUndefined();
    expect(parsed.lufs).toBeUndefined();
    expect(parsed.peakDb).toBeUndefined();
    expect(hasGrid(parsed)).toBe(false);
  });
});
