/**
 * Orbit Scope: forma de onda (arriba) y espectro (abajo) del master en vivo,
 * más los tres números de volumen (`loudness-view.ts`) para ver que la mezcla
 * va camino a -14 LUFS ANTES de exportar. El kernel manda
 * los últimos 2048 samples con cada frame de medidores SOLO mientras esta
 * ventana está abierta (engine.setScope). El espectro se calcula aquí con
 * `SpectrumAnalyzer` (FFT radix-2 de 1024 puntos, ventana de Hann, suavizado
 * entre frames) y el loudness con `LiveLoudnessMeter`, el mismo cálculo que
 * `analyzeMix` (engine/render/analysis.ts) pero alimentado a trozos según
 * llega el audio en vez de sobre un archivo terminado.
 */

import { liveSlot } from '../editors/canvas/sleepy-loop';
import { useEffect, useRef } from 'react';
import { formatUnit, tr } from '@orbit/core';
import { engine, ensureAudioReady } from '../state/app';
import { acquireLiveLoudness, useLiveLoudness } from '../state/live-loudness';
import { acquireScopeTracked, isScopeTrackActive, MASTER_TRACK } from '../state/scope-track';
import { useUiStore } from '../state/ui';
import { backingSize, fitCanvas, identityOf, TokenCache } from '../editors/canvas/canvas-paint';
import { LUFS_TARGET } from '../editors/mixer/meter-scale';
import { SPECTRUM_SETTLE_DB } from '../editors/mixer/spectrum-gate';
import { onThemeVersionChange } from '../theme/useThemeVersion';
import { freqToBin, SpectrumAnalyzer, SPECTRUM_DB_FLOOR, SPECTRUM_REF_FRAME_MS } from './spectrum';
import { barPosition, lufsFigure, peakFigure, type LoudnessFigure } from './loudness-view';
import './scope.css';

const FREQ_MIN = 20;

function Figure({ label, title, figure }: { label: string; title: string; figure: LoudnessFigure }) {
  return (
    <div className="scope-lufs-item" title={title}>
      <span className="scope-lufs-label">{label}</span>
      <span className="scope-lufs-val" data-look={figure.look}>{figure.text}</span>
    </div>
  );
}

/** El volumen del Master: tres cifras y dónde cae respecto al objetivo. */
function ScopeLoudness() {
  const integrated = useLiveLoudness((s) => s.integrated);
  const shortTerm = useLiveLoudness((s) => s.shortTerm);
  const truePeak = useLiveLoudness((s) => s.truePeak);
  const main = lufsFigure(integrated);
  const target = formatUnit(LUFS_TARGET, 'LUFS');

  useEffect(() => acquireLiveLoudness(), []);

  return (
    <div className="scope-lufs">
      <Figure label={tr('Integrado', 'Integrated')} title={tr('LUFS de todo lo que ha sonado: es el que cuenta para subirla', 'LUFS of everything played so far: the one that counts for streaming')} figure={main} />
      <Figure label={tr('Corto plazo', 'Short-term')} title={tr('LUFS de los últimos 3 segundos', 'LUFS over the last 3 seconds')} figure={lufsFigure(shortTerm)} />
      <Figure label={tr('Pico real', 'True peak')} title={tr('El pico entre muestras, en dB. Por debajo de −1 no satura al pasarla a MP3', 'The peak between samples, in dB. Below −1 it will not clip when encoded to MP3')} figure={peakFigure(truePeak)} />
      <div className="scope-lufs-target">{tr('objetivo', 'target')} {target}</div>
      <div className="scope-lufs-bar" data-look={main.look} title={tr(`De −30 a 0 LUFS. La marca, el objetivo: ${target}`, `From −30 to 0 LUFS. The mark is the target: ${target}`)}>
        <i style={{ inlineSize: `${barPosition(integrated) * 100}%` }} />
        <b style={{ insetInlineStart: `${barPosition(LUFS_TARGET) * 100}%` }} />
      </div>
    </div>
  );
}

export function ScopePanel() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    ensureAudioReady();
    // Préstamo con recuento: el EQ del mixer usa el MISMO tap del kernel y,
    // sin esto, plegarlo dejaba esta ventana en blanco para siempre.
    const releaseScope = acquireScopeTracked(MASTER_TRACK);
    let raf = 0;

    const spectrum = new SpectrumAnalyzer();
    // Colores una vez por tema (no `getComputedStyle` por fotograma), y el
    // contador de tema propio porque el bucle vive fuera de React.
    const tokens = new TokenCache();
    let theme = 0;
    const offTheme = onThemeVersionChange(() => {
      theme += 1;
    });
    /** Último bloque del kernel que pasó por la FFT (cada bloque es un array nuevo). */
    let analyzed: Float32Array | null = null;
    let lastTime = -1;
    /** Firma de lo pintado: si no cambia y el espectro no se mueve, no se repinta. */
    let shown = '';

    let slot = -1;
    const drawLoop = (now: number) => {
      raf = requestAnimationFrame(drawLoop);
      if (liveSlot(now) === slot) return;
      slot = liveSlot(now);
      const dt = lastTime < 0 ? SPECTRUM_REF_FRAME_MS : Math.min(250, now - lastTime);
      lastTime = now;
      const canvas = canvasRef.current;
      const wrap = wrapRef.current;
      if (!canvas || !wrap) return;
      const dpr = (canvas.ownerDocument.defaultView ?? window).devicePixelRatio || 1;
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      if (w === 0 || h === 0) return;

      // Si otra vista (un EQ del mixer, el espectro de una pista) pidió el tap
      // después que esta ventana, es SU audio el que viaja ahora por
      // scopeFrame: pintarlo igual sería mostrar la pista de otro como si
      // fuera el master. Se deja en blanco (con la rejilla) en vez de mentir.
      const owns = isScopeTrackActive(MASTER_TRACK);
      const frame = owns ? useUiStore.getState().scopeFrame : null;

      // La FFT, una vez por bloque del kernel (~46 ms), no por fotograma; el
      // suavizado, por tiempo: la caída se ve igual a 60 que a 144 Hz (04-H14).
      if (frame && frame !== analyzed) {
        spectrum.analyze(frame);
        analyzed = frame;
      }
      const moved = frame ? spectrum.advance(dt) >= SPECTRUM_SETTLE_DB : false;
      const want = backingSize(w, h, dpr);
      const scene = `${want.width}x${want.height}|${theme}|${owns ? 1 : 0}|${frame ? identityOf(frame) : 0}|${engine.sampleRate}`;
      if (!moved && scene === shown) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      shown = scene;
      // Búfer redondeado y con su escala exacta: a 125/150 % ya no se
      // realoja en cada fotograma ni sale borroso (00-H1).
      const size = fitCanvas(canvas, w, h, dpr);
      ctx.setTransform(size.scaleX, 0, 0, size.scaleY, 0, 0);

      tokens.sync(theme, canvas.ownerDocument);
      let style: CSSStyleDeclaration | null = null;
      const read = (name: string) => (style ??= getComputedStyle(canvas)).getPropertyValue(name);
      const col = (name: string) => tokens.get(name, read);
      const accent = col('--accent-mark');
      const dim = col('--text-dim');
      const line = col('--border');
      const grid = col('--separator') || line;
      const font = col('font-family');

      ctx.clearRect(0, 0, w, h);
      const waveH = Math.floor(h * 0.42);
      const specTop = waveH + 8;
      const specH = h - specTop - 14;

      if (!owns) {
        ctx.fillStyle = dim;
        ctx.font = `12px ${font}`;
        ctx.fillText(tr('En pausa — hay un espectro de otra pista abierto', 'Paused — a spectrum for another track is open'), 8, waveH / 2 + 3);
      }

      // ── Forma de onda ──
      ctx.strokeStyle = line;
      ctx.strokeRect(0.5, 0.5, w - 1, waveH - 1);
      ctx.beginPath();
      ctx.moveTo(0, waveH / 2);
      ctx.lineTo(w, waveH / 2);
      ctx.stroke();
      if (frame) {
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (let x = 0; x < w; x++) {
          const s = frame[Math.floor((x / w) * frame.length)]!;
          const y = waveH / 2 - s * (waveH / 2 - 2);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.lineWidth = 1;
      }

      // ── Espectro ──
      ctx.strokeStyle = line;
      ctx.strokeRect(0.5, specTop + 0.5, w - 1, specH - 1);
      const sr = engine.sampleRate;
      const nyquist = sr / 2;
      const logMin = Math.log10(FREQ_MIN);
      const logMax = Math.log10(nyquist);
      const freqToX = (f: number) => ((Math.log10(Math.max(FREQ_MIN, f)) - logMin) / (logMax - logMin)) * w;

      ctx.fillStyle = dim;
      ctx.font = `600 10px ${font}`;
      for (const f of [100, 1000, 10000]) {
        const x = freqToX(f);
        ctx.fillStyle = grid;
        ctx.fillRect(Math.round(x), specTop, 1, specH);
        ctx.fillStyle = dim;
        ctx.fillText(f >= 1000 ? `${f / 1000}k` : String(f), x + 3, h - 3);
      }

      if (frame) {
        const db = spectrum.db;
        ctx.beginPath();
        ctx.moveTo(0, specTop + specH);
        for (let x = 0; x < w; x++) {
          const f = Math.pow(10, logMin + (x / w) * (logMax - logMin));
          const bin = freqToBin(f, spectrum.fftN, sr);
          const mag = db[bin]!;
          const y = specTop + (mag / SPECTRUM_DB_FLOOR) * specH;
          ctx.lineTo(x, Math.min(specTop + specH, y));
        }
        ctx.lineTo(w, specTop + specH);
        ctx.closePath();
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.55;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    };
    raf = requestAnimationFrame(drawLoop);

    return () => {
      cancelAnimationFrame(raf);
      offTheme();
      releaseScope();
    };
  }, []);

  return (
    <div className="scope">
      <ScopeLoudness />
      <div className="scope-canvas-wrap" ref={wrapRef}>
        <canvas ref={canvasRef} className="scope-canvas" />
      </div>
    </div>
  );
}
