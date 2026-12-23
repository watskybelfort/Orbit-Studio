/**
 * Panel del Autotune: el afinador (`tuner.ts`) y el anillo de puntos del
 * medidor (`tune-history.ts`).
 */

import { describe, expect, it } from 'vitest';
import { formatCents, tunerReading } from '../src/editors/autotune/tuner';
import { DEFAULT_FRAME_SPAN_MS, MAX_FRAME_SPAN_MS, TuneHistory } from '../src/editors/autotune/tune-history';

describe('afinador', () => {
  it('cents = entrada − objetivo; la aguja se acota a ±50', () => {
    const r = tunerReading({ input: 69.12, target: 69 })!;
    expect(r.note).toBe('La5'); // convención FL: 60 = Do5
    expect(r.cents).toBeCloseTo(12);
    expect(r.needle).toBeCloseTo(0.24);
    expect(r.inTune).toBe(false);
    expect(tunerReading({ input: 68, target: 69 })!.needle).toBe(-1);
  });

  it('afinado dentro de ±5 cents', () => {
    expect(tunerReading({ input: 60.03, target: 60 })!.inTune).toBe(true);
  });

  it('sin objetivo compara con el semitono más cercano; sin entrada, nada', () => {
    const r = tunerReading({ input: 61.8, target: NaN })!;
    expect(r.targetMidi).toBe(62);
    expect(r.cents).toBeCloseTo(-20);
    expect(tunerReading({ input: NaN, target: 60 })).toBeNull();
    expect(tunerReading(null)).toBeNull();
  });

  it('formatCents con signo', () => {
    expect(formatCents(12.4)).toBe('+12\u00a0ct');
    expect(formatCents(-3.2)).toBe('−3\u00a0ct');
    expect(formatCents(0.2)).toBe('0\u00a0ct');
  });
});

const frame = (...pts: [number, number, number, number][]) => new Float32Array(pts.flat());

describe('TuneHistory', () => {
  it('reparte los puntos de un frame entre la llegada anterior y esta', () => {
    const h = new TuneHistory(64);
    h.ingest(undefined, 1000);
    h.ingest(frame([60, 60, 60, 1], [61, 61, 61, 1], [62, 62, 62, 1], [63, 63, 63, 1]), 1040, 512);
    expect(h.size).toBe(4);
    expect(h.at(0).t).toBeCloseTo(1010);
    expect(h.at(3).t).toBeCloseTo(1040);
    expect(h.at(2).input).toBe(62);
    expect(h.latency).toBe(512);
  });

  it('el primer frame usa el reparto por defecto y un hueco largo se acota', () => {
    const h = new TuneHistory(64);
    h.ingest(frame([60, 60, 60, 1], [60, 60, 60, 1]), 5000);
    expect(h.at(0).t).toBeCloseTo(5000 - DEFAULT_FRAME_SPAN_MS / 2);
    h.ingest(frame([60, 60, 60, 1]), 9000);
    h.ingest(frame([60, 60, 60, 1], [60, 60, 60, 1]), 20_000);
    expect(h.at(4).t - h.at(3).t).toBeCloseTo(MAX_FRAME_SPAN_MS / 2);
    expect(h.at(3).t).toBeCloseTo(20_000 - MAX_FRAME_SPAN_MS / 2);
  });

  it('sonoro 0 y midi NaN se guardan tal cual (son los huecos de la gráfica)', () => {
    const h = new TuneHistory(8);
    h.ingest(frame([NaN, NaN, NaN, 0]), 100);
    const p = h.at(0);
    expect(p.voiced).toBe(false);
    expect(Number.isNaN(p.input)).toBe(true);
    expect(h.lastVoiced()).toBeNull();
  });

  it('el anillo descarta lo más viejo al llenarse y conserva el orden', () => {
    const h = new TuneHistory(3);
    for (let i = 0; i < 5; i++) h.push(i * 10, 60 + i, 60, 60, true);
    expect(h.size).toBe(3);
    expect([0, 1, 2].map((i) => h.at(i).input)).toEqual([62, 63, 64]);
    expect(h.since(35).map((p) => p.input)).toEqual([64]);
  });

  it('lastVoiced devuelve el último con voz y respeta la caducidad', () => {
    const h = new TuneHistory(8);
    h.push(100, 60, 60, 60, true);
    h.push(200, NaN, NaN, NaN, false);
    expect(h.lastVoiced()?.t).toBe(100);
    expect(h.lastVoiced(150)).toBeNull();
  });

  it('clear vacía y olvida la latencia', () => {
    const h = new TuneHistory(8);
    h.ingest(frame([60, 60, 60, 1]), 100, 256);
    h.clear();
    expect(h.size).toBe(0);
    expect(h.latency).toBeNull();
  });
});
