/**
 * Exportar no presenta el silencio como una medida: «El master mide −120.7
 * LUFS» era el medidor con la canción parada (`state/loudness-gate.ts`).
 */
import { describe, expect, it } from 'vitest';
import { loudnessHint, pickMeasurement } from '../src/export/export-presets';
import { isMeasuredLoudness, SILENCE_GATE_LUFS } from '../src/state/loudness-gate';
import { readSource } from './read-source';

describe('el suelo del silencio no es una medida', () => {
  it('la puerta absoluta es −70 LUFS', () => {
    expect(SILENCE_GATE_LUFS).toBe(-70);
    expect(isMeasuredLoudness(-120.7)).toBe(false);
    expect(isMeasuredLoudness(-70)).toBe(false);
    expect(isMeasuredLoudness(-69.9)).toBe(true);
    expect(isMeasuredLoudness(-14)).toBe(true);
    expect(isMeasuredLoudness(null)).toBe(false);
    expect(isMeasuredLoudness(Number.NEGATIVE_INFINITY)).toBe(false);
  });

  it('loudnessHint con −120.7 pide play, no dice «106.7 dB por debajo»', () => {
    const h = loudnessHint(-120.7, -120, true);
    expect(h.level).toBe('unknown');
    expect(h.text).toContain('Dale play al tema para medir el volumen');
    expect(h.text).not.toContain('El master mide');
  });

  it('mientras se mide offline lo dice', () => {
    const h = loudnessHint(null, null, true, true);
    expect(h.level).toBe('unknown');
    expect(h.text).toBe('Midiendo el volumen del tema…');
    // Una medida buena gana a «midiendo».
    expect(loudnessHint(-14, -1, true, true).level).toBe('ok');
  });

  it('pickMeasurement: offline primero, luego en vivo, nunca el silencio', () => {
    const offline = { integrated: -9, truePeak: -0.5 };
    const live = { integrated: -11, truePeak: -1 };
    const silence = { integrated: -120.7, truePeak: -120 };
    expect(pickMeasurement(offline, live)).toEqual({ ...offline, partial: false });
    expect(pickMeasurement(null, live)).toEqual({ ...live, partial: true });
    expect(pickMeasurement(silence, live)).toEqual({ ...live, partial: true });
    expect(pickMeasurement(null, silence)).toBeNull();
    expect(pickMeasurement(null, null)).toBeNull();
  });

  it('el medidor en vivo no guarda como «última medida» una lectura bajo la puerta', () => {
    const src = readSource('state/live-loudness.ts');
    expect(src).toMatch(/const lastMeasured =\s*(\/\/.*\s*)*isMeasuredLoudness\(snap\.integrated\)\s*\?/);
  });

  it('Exportar mide el tema offline al abrir y elige con pickMeasurement', () => {
    const src = readSource('export/ExportPanel.tsx');
    expect(src).toContain('measureProjectLoudness(project, source)');
    expect(src).toContain('pickMeasurement(offlineNow?.value ?? null, liveMeasured)');
    expect(src).toContain('cancelLoudnessMeasure()');
  });
});
