/** Lo que suena, detrás de una gráfica de frecuencias: el espectro de su pista, de 20 Hz a 20 kHz. */

import { useEffect, useRef } from 'react';
import { createSpectrumPainter, runSpectrum } from '../../editors/mixer/Analyzers';
import { SpectrumAnalyzer } from '../../scope/spectrum';
import { engine } from '../../state/app';
import { isScopeTrackActive } from '../../state/scope-track';
import { useUiStore } from '../../state/ui';
import { FREQ_AXIS, fromUnit } from './axes';

/** Con ventana larga: en los graves, donde chocan el 808 y el bombo, los tonos se separan. */
const FFT_N = 2048;

export function PlotSpectrum({ trackIndex }: { trackIndex: number }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return undefined;
    const painter = createSpectrumPainter(new SpectrumAnalyzer(FFT_N));
    const draw = () => {
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      if (w === 0 || h === 0) return false;
      // Si otra vista se llevó la escucha, aquí no se pinta el audio de otra pista.
      const owns = isScopeTrackActive(trackIndex);
      const frame = owns ? useUiStore.getState().scopeFrame : null;
      const sr = engine.sampleRate;
      const paint = painter.begin(canvas, w, h, frame, `${sr}`);
      if (!paint) return false;
      paint.ctx.clearRect(0, 0, w, h);
      if (!frame) return true;
      paint.spectrumPath((x) => fromUnit(FREQ_AXIS, x / w), sr);
      paint.ctx.fillStyle = paint.col('--plot-out');
      paint.ctx.fill();
      return true;
    };
    const stop = runSpectrum(canvas, wrap, trackIndex, draw);
    return () => {
      stop();
      painter.dispose();
    };
  }, [trackIndex]);

  return (
    <div className="plot-live" ref={wrapRef} aria-hidden="true">
      <canvas ref={canvasRef} />
    </div>
  );
}
