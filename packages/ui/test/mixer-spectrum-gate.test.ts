/**
 * Espectros del Mixer: el bucle sigue vivo, pero solo alimenta la FFT y pinta
 * cuando algo cambia de verdad — sin perder la animación de caída. Se simula
 * el bucle con el `SpectrumAnalyzer` real (puro) y se lee el fuente del
 * `.tsx` para el cableado.
 */
import { describe, expect, it } from 'vitest';
import { SpectrumAnalyzer, SPECTRUM_FFT_N } from '../src/scope/spectrum';
import { maxAbsDelta, SPECTRUM_SETTLE_DB, SpectrumGate } from '../src/editors/mixer/spectrum-gate';
import { readSource } from './read-source';

function sine(freqBin: number, amp: number): Float32Array {
  const f = new Float32Array(SPECTRUM_FFT_N * 2);
  for (let i = 0; i < f.length; i++) f[i] = amp * Math.sin((2 * Math.PI * freqBin * i) / SPECTRUM_FFT_N);
  return f;
}

/** Un fotograma del bucle tal como lo hace `createSpectrumPainter.begin`. */
function frameStep(gate: SpectrumGate, spectrum: SpectrumAnalyzer, before: Float32Array, frame: Float32Array | null, scene: string) {
  let fed = false;
  let moved = false;
  if (frame && gate.shouldFeed(frame)) {
    before.set(spectrum.db);
    spectrum.update(frame);
    fed = true;
    moved = gate.fed(frame, maxAbsDelta(before, spectrum.db));
  }
  return { fed, painted: gate.shouldPaint(scene, moved) };
}

describe('SpectrumGate', () => {
  it('la caída se anima fotograma a fotograma igual que antes, y luego el bucle descansa', () => {
    const gate = new SpectrumGate();
    const spectrum = new SpectrumAnalyzer();
    const before = new Float32Array(spectrum.db.length);
    // Un golpe fuerte y después silencio (el mismo bloque silencioso repetido,
    // que es lo que ve el bucle entre dos bloques del kernel).
    frameStep(gate, spectrum, before, sine(40, 0.8), 's');
    const silence = new Float32Array(SPECTRUM_FFT_N * 2);
    const reference = new SpectrumAnalyzer();
    reference.update(sine(40, 0.8));

    let animated = 0;
    let lastFed = -1;
    for (let i = 0; i < 400; i++) {
      const { fed, painted } = frameStep(gate, spectrum, before, silence, 's');
      if (fed) {
        // Mientras alimenta, es exactamente lo que hacía el bucle de antes.
        reference.update(silence);
        expect(Array.from(spectrum.db)).toEqual(Array.from(reference.db));
        lastFed = i;
      }
      if (painted) animated++;
    }
    expect(animated).toBeGreaterThan(10); // la caída se vio
    expect(lastFed).toBeLessThan(399); // y en algún momento dejó de trabajar
    // Lo que quedó sin alimentar está a menos de lo invisible del de antes.
    for (let i = 0; i < 50; i++) reference.update(silence);
    expect(maxAbsDelta(spectrum.db, reference.db)).toBeLessThan(SPECTRUM_SETTLE_DB * 4);
  });

  it('parado y sin señal: los bloques nuevos de silencio no repintan', () => {
    const gate = new SpectrumGate();
    const spectrum = new SpectrumAnalyzer();
    const before = new Float32Array(spectrum.db.length);
    expect(frameStep(gate, spectrum, before, new Float32Array(SPECTRUM_FFT_N * 2), 's').painted).toBe(true);
    let paints = 0;
    for (let i = 0; i < 100; i++) {
      // Un bloque nuevo cada ~12 fotogramas (50 ms a 240 Hz), todos de silencio.
      const frame = new Float32Array(SPECTRUM_FFT_N * 2);
      for (let k = 0; k < 12; k++) if (frameStep(gate, spectrum, before, frame, 's').painted) paints++;
    }
    expect(paints).toBe(0);
  });

  it('un bloque nuevo con audio vuelve a animar', () => {
    const gate = new SpectrumGate();
    const spectrum = new SpectrumAnalyzer();
    const before = new Float32Array(spectrum.db.length);
    const silence = new Float32Array(SPECTRUM_FFT_N * 2);
    for (let i = 0; i < 50; i++) frameStep(gate, spectrum, before, silence, 's');
    expect(frameStep(gate, spectrum, before, sine(100, 0.5), 's')).toEqual({ fed: true, painted: true });
  });

  it('sin bloque (otra vista tiene el tap) no alimenta, y pinta solo al cambiar la escena', () => {
    const gate = new SpectrumGate();
    const spectrum = new SpectrumAnalyzer();
    const before = new Float32Array(spectrum.db.length);
    expect(frameStep(gate, spectrum, before, null, 'pausa')).toEqual({ fed: false, painted: true });
    expect(frameStep(gate, spectrum, before, null, 'pausa')).toEqual({ fed: false, painted: false });
    expect(frameStep(gate, spectrum, before, null, 'otro tamaño')).toEqual({ fed: false, painted: true });
  });
});

describe('Analyzers.tsx: los espectros pasan por la puerta', () => {
  const src = readSource('editors/mixer/Analyzers.tsx');
  /** El cuerpo de una función del módulo: hasta la siguiente, exportada o no. */
  const bodyOf = (name: string): string => {
    const at = src.indexOf(name);
    expect(at).toBeGreaterThanOrEqual(0);
    const rest = src.slice(at + 10);
    const next = rest.search(/\n(export )?function /);
    return src.slice(at, next < 0 ? undefined : at + 10 + next);
  };

  it('TrackSpectrum: sin getComputedStyle ni reasignar el búfer en cada fotograma', () => {
    const body = bodyOf('function TrackSpectrum(');
    expect(body).not.toContain('getComputedStyle');
    expect(body).not.toContain('canvas.width = ');
    expect(body).toContain('painter.begin(canvas, w, h, frame,');
    // Sin nada que pintar lo dice, y así el bucle puede dormirse (REN-08).
    expect(body).toContain('if (!paint) return false;');
    expect(body).toContain('runSpectrum(canvas, wrap, trackIndex, draw)');
    expect(body).toContain('painter.dispose();');
    expect(body).not.toContain('requestAnimationFrame');
  });

  // Los de la ventana de un efecto miran otra señal, con las mismas reglas.
  for (const name of ['PlotSpectrum', 'PlotHistory']) {
    it(`${name}: lee los colores una vez por tema, no reasigna el búfer y se duerme`, () => {
      const body = readSource(`plugin-window/plot/${name}.tsx`);
      expect(body.match(/getComputedStyle/g)).toHaveLength(1);
      expect(body).toContain('tokens.get(name, (token) => getComputedStyle(canvas)');
      expect(body).toContain('tokens.sync(theme, canvas.ownerDocument);');
      expect(body).toContain('fitCanvas(canvas, w, h,');
      expect(body).not.toContain('canvas.width = ');
      expect(body).toContain('sleepyLoop(');
      expect(body).toContain('&& !dirty) return false;');
      expect(body).not.toContain('requestAnimationFrame');
      for (const cause of ['watchSlot(', 'onThemeVersionChange(', 'ResizeObserver(redraw)', 'watchCanvasEnvironment(view, redraw)']) {
        expect(body, cause).toContain(cause);
      }
    });
  }

  it('dormidos los despierta una señal de su pista, el proyecto, el tema, el tap o el tamaño', () => {
    const body = bodyOf('function runSpectrum(');
    expect(body).toMatch(/onMeterFrame\(\(frame\) => \{\s*if \(audible\(frame\.peaks\[trackIndex\]\) > 0\) wake\(\);/);
    for (const cause of ['store.subscribe(wake)', 'useScopeTrack.subscribe(wake)', 'onThemeVersionChange(wake)', 'ResizeObserver(wake)', 'watchCanvasEnvironment(view, wake)']) {
      expect(body, cause).toContain(cause);
    }
  });

  it('el pintor común lee estilos solo por tema y mide el movimiento del espectro', () => {
    const body = bodyOf('function createSpectrumPainter(');
    expect(body).toContain('tokens.sync(theme, canvas.ownerDocument);');
    expect(body).toContain('onThemeVersionChange(');
    expect(body).toContain('gate.shouldFeed(frame)');
    expect(body).toContain('gate.fed(frame, maxAbsDelta(before, spectrum.db))');
    expect(body).toContain('fitCanvas(');
  });
});
