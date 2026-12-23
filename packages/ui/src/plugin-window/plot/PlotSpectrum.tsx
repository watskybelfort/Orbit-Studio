/**
 * Lo que suena, detrás de una gráfica de frecuencias, de 20 Hz a 20 kHz: relleno, lo que
 * sale del efecto; en línea, lo que le entra. Solo lo pide la ventana de más al frente:
 * las demás enseñan su curva.
 */

import { useEffect, useRef } from 'react';
import type { Id } from '@orbit/core';
import { SLOT_POINT_STRIDE } from '@orbit/engine';
import { watchCanvasEnvironment } from '../../editors/canvas/canvas-env';
import { backingSize, fitCanvas, TokenCache } from '../../editors/canvas/canvas-paint';
import { sleepyLoop } from '../../editors/canvas/sleepy-loop';
import { maxAbsDelta, SPECTRUM_SETTLE_DB } from '../../editors/mixer/spectrum-gate';
import { SPECTRUM_DB_FLOOR, SpectrumAnalyzer } from '../../scope/spectrum';
import { engine } from '../../state/app';
import { onThemeVersionChange } from '../../theme/useThemeVersion';
import { audible } from '../../widgets/meter-ballistics';
import { watchSlot } from '../slot-watch';
import { FREQ_AXIS, fromUnit } from './axes';

/** Con ventana larga: en los graves, donde chocan el 808 y el bombo, los tonos se separan. */
const FFT_N = 2048;

export function PlotSpectrum({ id }: { id: Id }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const wrap = wrapRef.current!;
    const view = (wrap.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
    const sides = [new SpectrumAnalyzer(FFT_N), new SpectrumAnalyzer(FFT_N)] as const;
    const was = new Float32Array(sides[0].db.length);
    let before: Float32Array | null = null;
    let after: Float32Array | null = null;
    /** Cambió el tamaño, el tema o quién se mira: hay que pintar aunque el espectro esté quieto. */
    let dirty = true;
    let theme = 0;
    const tokens = new TokenCache();

    const draw = (): boolean => {
      let moved = 0;
      if (before && after) {
        for (const [spectrum, block] of [[sides[0], before], [sides[1], after]] as const) {
          was.set(spectrum.db);
          spectrum.update(block);
          moved = Math.max(moved, maxAbsDelta(was, spectrum.db));
        }
      }
      if (moved < SPECTRUM_SETTLE_DB && !dirty) return false;
      dirty = false;
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx || w === 0 || h === 0) return false;
      const dpr = view.devicePixelRatio || 1;
      const size = fitCanvas(canvas, w, h, dpr);
      ctx.setTransform(size.scaleX, 0, 0, size.scaleY, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (!after) return true;
      tokens.sync(theme, canvas.ownerDocument);
      const color = (name: string): string => tokens.get(name, (token) => getComputedStyle(canvas).getPropertyValue(token));
      const cols = backingSize(w, h, dpr).width;
      const trace = ({ db }: SpectrumAnalyzer): void => {
        ctx.beginPath();
        for (let i = 0; i <= cols; i++) {
          // Entre dos bandas, en recta: en los graves una mide decenas de píxeles y salía a escalones.
          const bin = Math.min(db.length - 2, (fromUnit(FREQ_AXIS, i / cols) * FFT_N) / engine.sampleRate);
          const low = Math.floor(bin);
          const mag = db[low]! + (db[low + 1]! - db[low]!) * (bin - low);
          ctx.lineTo((i / cols) * w, Math.min(h + 2, (mag / SPECTRUM_DB_FLOOR) * h));
        }
      };
      trace(sides[1]);
      ctx.lineTo(w, h + 2);
      ctx.lineTo(0, h + 2);
      ctx.closePath();
      ctx.fillStyle = color('--plot-out');
      ctx.fill();
      trace(sides[0]);
      ctx.strokeStyle = color('--plot-in');
      ctx.stroke();
      return true;
    };

    const { wake, stop } = sleepyLoop(() => canvas.ownerDocument.defaultView ?? window, draw);
    const redraw = (): void => {
      dirty = true;
      wake();
    };
    const size = new view.ResizeObserver(redraw);
    size.observe(wrap);
    const offs = [
      watchSlot(id, 1, (frame) => {
        // Otra ventana pasó al frente y se llevó la escucha: aquí se queda la curva sola.
        if ((after === null) !== (frame.after === null)) dirty = true;
        before = frame.before;
        after = frame.after;
        let loud = false;
        for (let i = 0; i < frame.count && !loud; i++) loud = audible(frame.points[i * SLOT_POINT_STRIDE]) > 0;
        if (loud || dirty) wake();
      }),
      onThemeVersionChange(() => {
        theme += 1;
        redraw();
      }),
      watchCanvasEnvironment(view, redraw),
      () => size.disconnect(),
      stop,
    ];
    return () => offs.forEach((off) => off());
  }, [id]);

  return (
    <div className="plot-live" ref={wrapRef} aria-hidden="true">
      <canvas ref={canvasRef} />
    </div>
  );
}
