import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SPECTRUM_FFT_N, SPECTRUM_REF_FRAME_MS, SpectrumAnalyzer } from '../src/scope/spectrum';

/** Un bloque de seno (frecuencia en bins) con la amplitud dada. */
function sine(bin: number, amp: number, n = 2048): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * bin * i) / SPECTRUM_FFT_N);
  return out;
}

describe('Orbit Scope: FFT por bloque y suavizado por tiempo (auditoría 04-H14)', () => {
  it('la caída es la misma a 60 Hz que a 144 Hz: depende del tiempo, no de los fotogramas', () => {
    const at60 = new SpectrumAnalyzer();
    const at144 = new SpectrumAnalyzer();
    for (const s of [at60, at144]) {
      s.analyze(sine(40, 0.8));
      s.analyze(sine(40, 0.01)); // la señal cae
    }
    // 250 ms en fotogramas de 60 Hz (15) y de 144 Hz (36).
    for (let t = 0; t < 15; t++) at60.advance(1000 / 60);
    for (let t = 0; t < 36; t++) at144.advance(1000 / 144);
    for (let i = 0; i < at60.db.length; i++) expect(at144.db[i]).toBeCloseTo(at60.db[i]!, 2);
  });

  it('analizar un bloque no suaviza: el primero entra directo, los siguientes esperan a advance()', () => {
    const s = new SpectrumAnalyzer();
    s.analyze(sine(40, 0.8));
    const loud = s.db[40]!;
    expect(loud).toBeCloseTo(s.raw[40]!, 5);
    s.analyze(sine(40, 0.01));
    expect(s.db[40]).toBe(loud);
    expect(s.advance(SPECTRUM_REF_FRAME_MS)).toBeGreaterThan(0);
    expect(s.db[40]).toBeLessThan(loud);
  });

  it('quieto, advance() dice que no hay nada que repintar', () => {
    const s = new SpectrumAnalyzer();
    s.analyze(sine(40, 0.5));
    for (let t = 0; t < 400; t++) s.advance(SPECTRUM_REF_FRAME_MS);
    expect(s.advance(SPECTRUM_REF_FRAME_MS)).toBeLessThan(0.01);
  });

  it('el panel: fitCanvas, colores por tema y sin FFT por fotograma (00-H1)', () => {
    const src = readFileSync(new URL('../src/scope/ScopePanel.tsx', import.meta.url), 'utf8');
    expect(src).toMatch(/fitCanvas\(canvas, w, h, dpr\)/);
    expect(src).not.toMatch(/canvas\.width = w \* dpr/);
    expect(src).not.toMatch(/spectrum\.update\(/);
    expect(src).toMatch(/if \(frame && frame !== analyzed\)/);
    expect(src).toMatch(/tokens\.get\(name, read\)/);
    expect(src).toMatch(/if \(!moved && scene === shown\) return;/);
  });
});

describe('Orbit Scope en español (crítico C-14)', () => {
  it('las etiquetas de loudness van con tr(), no en inglés fijo', () => {
    const src = readFileSync(new URL('../src/scope/ScopePanel.tsx', import.meta.url), 'utf8');
    expect(src).toMatch(/tr\('Corto plazo', 'Short-term'\)/);
    expect(src).toMatch(/tr\('Pico real', 'True peak'\)/);
    expect(src).not.toMatch(/>Short-term</);
    expect(src).not.toMatch(/>True peak</);
  });
});
