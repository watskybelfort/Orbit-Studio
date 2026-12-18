import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  isClipped,
  isSilentTake,
  noSignalText,
  peakOf,
  shouldWarnNoSignal,
  silentTakeWarning,
  TAKE_CLIP_THRESHOLD,
  takeClipWarning,
} from '../src/state/capture-peak';

describe('peakOf', () => {
  it('mide el máximo absoluto de los dos canales', () => {
    expect(peakOf(new Float32Array([0.1, -0.5, 0.2]), new Float32Array([0.3, 0.1]))).toBeCloseTo(0.5);
  });

  it('un canal más alto manda, aunque el otro sea el que tiene el signo', () => {
    expect(peakOf(new Float32Array([0.01]), new Float32Array([-0.9]))).toBeCloseTo(0.9);
  });

  it('sin muestras o con NaN devuelve 0, no NaN', () => {
    expect(peakOf(new Float32Array([]))).toBe(0);
    expect(peakOf(new Float32Array([NaN, 0.2]))).toBeCloseTo(0.2);
  });
});

describe('isClipped', () => {
  it('el umbral deja fuera un pico que solo roza 1', () => {
    expect(isClipped(TAKE_CLIP_THRESHOLD - 1e-6)).toBe(false);
    expect(isClipped(TAKE_CLIP_THRESHOLD)).toBe(true);
    expect(isClipped(1)).toBe(true);
  });

  it('NaN no se anuncia como clipping', () => {
    expect(isClipped(NaN)).toBe(false);
  });
});

describe('takeClipWarning', () => {
  it('sin tomas recortadas no hay aviso', () => {
    expect(takeClipWarning([{ name: 'Voz', peak: 0.5 }])).toBeNull();
  });

  it('nombra la toma recortada, y solo esa', () => {
    const text = takeClipWarning([
      { name: 'Voz', peak: 1 },
      { name: 'Guitarra', peak: 0.6 },
    ]);
    expect(text).toContain('«Voz»');
    expect(text).not.toContain('Guitarra');
    expect(text).toContain('ganancia del aparato');
  });

  it('con dos recortadas las nombra a las dos', () => {
    const text = takeClipWarning([
      { name: 'Voz', peak: 1 },
      { name: 'Guitarra', peak: 0.999 },
    ]);
    expect(text).toContain('«Voz»');
    expect(text).toContain('«Guitarra»');
  });
});

describe('entrada muerta (C-07)', () => {
  it('silencio digital y un dispositivo que no entrega nada son «sin señal»; una voz bajita no', () => {
    expect(isSilentTake(0)).toBe(true);
    expect(isSilentTake(1e-6)).toBe(true);
    expect(isSilentTake(Number.NaN)).toBe(true);
    // −70 dBFS: ruido de fondo de un previo real, o una voz muy lejos del micro.
    expect(isSilentTake(Math.pow(10, -70 / 20))).toBe(false);
  });

  it('en vivo avisa una sola vez, a los 2 s sin señal', () => {
    const rate = 48000;
    expect(shouldWarnNoSignal(0, rate, rate, false)).toBe(false);
    expect(shouldWarnNoSignal(0, rate * 2, rate, false)).toBe(true);
    expect(shouldWarnNoSignal(0, rate * 2, rate, true)).toBe(false);
    expect(shouldWarnNoSignal(0.3, rate * 5, rate, false)).toBe(false);
    expect(shouldWarnNoSignal(0, rate * 5, 0, false)).toBe(false);
  });

  it('al guardar, una toma en silencio no es «Toma guardada»: dice que no llega señal', () => {
    expect(silentTakeWarning([{ name: 'Voz · toma 1', peak: 0.4 }])).toBeNull();
    const text = silentTakeWarning([{ name: 'Voz · toma 1', peak: 0 }])!;
    expect(text.startsWith(noSignalText())).toBe(true);
    expect(text).toContain('«Voz · toma 1»');
    expect(noSignalText()).toBe('No llega señal del micro — revisa Entrada, micro y latencia.');
  });

  it('el grabador usa el aviso de silencio antes que el de recorte, en vivo y al guardar', () => {
    const src = readFileSync(fileURLToPath(new URL('../src/state/recorder.ts', import.meta.url)), 'utf8');
    expect(src).toContain('silentTakeWarning(peaks) ?? takeClipWarning(peaks)');
    expect(src).toMatch(/shouldWarnNoSignal\(take\.peak, take\.total/);
  });
});
