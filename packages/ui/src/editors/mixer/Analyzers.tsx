/**
 * El espectro en vivo de la pista elegida, siempre a la vista en el panel de cadena,
 * y lo que comparte con el de las gráficas de efecto (`plugin-window/plot/PlotSpectrum`).
 */

import { useEffect, useRef } from 'react';
import { tr } from '@orbit/core';
import { engine, ensureAudioReady, store } from '../../state/app';
import { onMeterFrame } from '../../state/meter-feed';
import { acquireScopeTracked, isScopeTrackActive, useScopeTrack } from '../../state/scope-track';
import { useUiStore } from '../../state/ui';
import { freqToBin, SpectrumAnalyzer, SPECTRUM_DB_FLOOR } from '../../scope/spectrum';
import { onThemeVersionChange } from '../../theme/useThemeVersion';
import { audible } from '../../widgets/meter-ballistics';
import { watchCanvasEnvironment } from '../canvas/canvas-env';
import { backingSize, fitCanvas, TokenCache } from '../canvas/canvas-paint';
import { snapToDevice } from '../canvas/playhead-layer';
import { sleepyLoop } from '../canvas/sleepy-loop';
import { FREQ_MIN } from './eq-response';
import { maxAbsDelta, SpectrumGate } from './spectrum-gate';

/**
 * Pone un espectro en marcha: pide el tap de su pista y lo pinta mientras haya algo
 * nuevo. Con la canción parada se duerme (REN-08), y lo despiertan una señal, el
 * proyecto, el tema, otra vista que suelta el tap o
 * un cambio de tamaño. Devuelve cómo pararlo.
 */
export function runSpectrum(canvas: HTMLCanvasElement, wrap: HTMLElement, trackIndex: number, draw: () => boolean): () => void {
  const view = (wrap.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
  const { wake, stop } = sleepyLoop(() => canvas.ownerDocument.defaultView ?? window, draw);
  // Préstamo con recuento: el tap del kernel es uno solo y lo comparte con la
  // ventana del Orbit Scope. Al plegar un EQ, el tap vuelve a quien lo tuviera
  // antes en vez de apagarse y dejar al otro en blanco.
  const releaseScope = acquireScopeTracked(trackIndex);
  const size = new view.ResizeObserver(wake);
  size.observe(wrap);
  const off = [
    onMeterFrame((frame) => {
      if (audible(frame.peaks[trackIndex]) > 0) wake();
    }),
    store.subscribe(wake),
    useScopeTrack.subscribe(wake),
    onThemeVersionChange(wake),
    watchCanvasEnvironment(view, wake),
  ];
  wake();
  // Con el audio ya en marcha se sabe la frecuencia de muestreo: cambia la rejilla.
  void ensureAudioReady().then(wake);
  return () => {
    stop();
    size.disconnect();
    for (const undo of off) undo();
    releaseScope();
  };
}

/**
 * Lo común a los espectros en vivo (gráfica de un efecto y pista seleccionada):
 * búfer del lienzo redondeado y con su escala exacta, colores leídos una vez
 * por tema y la puerta que decide si este fotograma alimenta la FFT y si
 * pinta (`spectrum-gate.ts`). Vive lo que el efecto del bucle: se crea al
 * montar y `dispose()` da de baja el aviso de tema.
 */
export function createSpectrumPainter(spectrum: SpectrumAnalyzer) {
  const tokens = new TokenCache();
  const gate = new SpectrumGate();
  /** Espectro de antes de alimentar la FFT, para medir cuánto se movió. */
  const before = new Float32Array(spectrum.db.length);
  // Contador de tema propio: el bucle vive fuera de React, así que en vez de
  // `useThemeVersion` se escucha el mismo aviso directamente.
  let theme = 0;
  const offTheme = onThemeVersionChange(() => {
    theme += 1;
  });
  return {
    /**
     * Prepara el fotograma: alimenta la FFT si toca y decide si se pinta.
     * Devuelve `null` si no hay nada que repintar (el lienzo ya muestra esto).
     */
    begin(canvas: HTMLCanvasElement, w: number, h: number, frame: Float32Array | null, scene: string) {
      let moved = false;
      if (frame && gate.shouldFeed(frame)) {
        before.set(spectrum.db);
        spectrum.update(frame);
        moved = gate.fed(frame, maxAbsDelta(before, spectrum.db));
      }
      const dpr = (canvas.ownerDocument.defaultView ?? window).devicePixelRatio || 1;
      const want = backingSize(w, h, dpr);
      const fullScene = `${want.width}x${want.height}|${theme}|${frame ? 1 : 0}|${scene}`;
      if (!gate.shouldPaint(fullScene, moved)) return null;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      const size = fitCanvas(canvas, w, h, dpr);
      ctx.setTransform(size.scaleX, 0, 0, size.scaleY, 0, 0);
      tokens.sync(theme, canvas.ownerDocument);
      let style: CSSStyleDeclaration | null = null;
      const read = (name: string) => (style ??= getComputedStyle(canvas)).getPropertyValue(name);
      const scale = size.scaleX;
      /** Columnas de dispositivo a lo ancho: el espectro y la curva van a esa resolución. */
      const cols = Math.max(1, Math.round(w * scale));
      return {
        ctx,
        cols,
        col: (name: string) => tokens.get(name, read),
        /** Línea fina de un número entero de píxeles de dispositivo. */
        hair: Math.max(1, Math.round(scale)) / scale,
        /** x alineada a la columna de dispositivo (líneas nítidas). */
        snap: (x: number) => snapToDevice(x, scale),
        /** Traza el contorno del espectro (cerrado contra el suelo) como trayecto actual. */
        spectrumPath(xToFreq: (x: number) => number, sr: number) {
          const db = spectrum.db;
          ctx.beginPath();
          ctx.moveTo(0, h);
          for (let i = 0; i <= cols; i++) {
            const x = (i / cols) * w;
            const mag = db[freqToBin(xToFreq(x), spectrum.fftN, sr)]!;
            ctx.lineTo(x, Math.min(h, (mag / SPECTRUM_DB_FLOOR) * h));
          }
          ctx.lineTo(w, h);
          ctx.closePath();
        },
      };
    },
    dispose() {
      offTheme();
    },
  };
}

/**
 * Espectro en vivo de la pista seleccionada, SIEMPRE visible en el panel de
 * cadena: no hace falta insertar ni abrir un EQ para verlo. Es lo que hace falta para encontrar dónde choca el 808 con
 * el bombo sin exportar: seleccioná la pista y mirá dónde se pisa la energía.
 *
 * Mismo tap y misma FFT que el Orbit Scope y el EQ (`SpectrumAnalyzer`,
 * `acquireScopeTracked`): si otra vista pidió el tap después, este panel se
 * queda en pausa en vez de mostrar el audio de una pista ajena.
 */
export function TrackSpectrum({ trackIndex }: { trackIndex: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const spectrum = new SpectrumAnalyzer();
    const painter = createSpectrumPainter(spectrum);

    const draw = () => {
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      if (w === 0 || h === 0) return false;

      const owns = isScopeTrackActive(trackIndex);
      const frame = owns ? useUiStore.getState().scopeFrame : null;
      const sr = engine.sampleRate;
      const paint = painter.begin(canvas, w, h, frame, `${owns ? 1 : 0}|${sr}`);
      if (!paint) return false;
      const { ctx, col } = paint;
      const accent = col('--accent-mark');
      const dim = col('--text-dim');
      const line = col('--border');
      const font = col('font-family');

      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = line;
      ctx.strokeRect(0.5, 0.5, w - 1, h - 1);

      const nyquist = sr / 2;
      const logMin = Math.log10(FREQ_MIN);
      const logMax = Math.log10(nyquist);
      const freqToX = (f: number) =>
        ((Math.log10(Math.max(FREQ_MIN, f)) - logMin) / (logMax - logMin)) * w;

      ctx.fillStyle = dim;
      ctx.font = `9px ${font}`;
      for (const f of [60, 250, 1000, 5000, 12000]) {
        const x = paint.snap(freqToX(f));
        ctx.globalAlpha = 0.3;
        ctx.fillRect(x, 0, paint.hair, h);
        ctx.globalAlpha = 1;
        ctx.fillText(f >= 1000 ? `${f / 1000}k` : String(f), x + 3, h - 3);
      }

      if (frame) {
        paint.spectrumPath((x) => Math.pow(10, logMin + (x / w) * (logMax - logMin)), sr);
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.4;
        ctx.fill();
        ctx.globalAlpha = 1;
      } else if (!owns) {
        ctx.fillStyle = dim;
        ctx.font = `9px ${font}`;
        ctx.fillText(tr('En pausa — el Orbit Scope tiene el tap abierto', 'Paused — the Orbit Scope has the tap open'), 6, h / 2);
      }
      return true;
    };

    const stop = runSpectrum(canvas, wrap, trackIndex, draw);
    return () => {
      stop();
      painter.dispose();
    };
  }, [trackIndex]);

  return (
    <div className="track-spectrum" ref={wrapRef}>
      <canvas ref={canvasRef} />
    </div>
  );
}
