/**
 * Los últimos cuatro segundos de la dinámica (PLG-14): en gris lo que entra, encima lo
 * que sale y, colgando de arriba, cuánto baja. Va en lienzo; los umbrales y los techos,
 * encima, son nodos de `Plot`.
 */

import { useEffect, useRef } from 'react';
import type { Id } from '@orbit/core';
import { SLOT_POINT_STRIDE } from '@orbit/engine';
import { watchCanvasEnvironment } from '../../editors/canvas/canvas-env';
import { fitCanvas, TokenCache } from '../../editors/canvas/canvas-paint';
import { sleepyLoop } from '../../editors/canvas/sleepy-loop';
import { engine } from '../../state/app';
import { onThemeVersionChange } from '../../theme/useThemeVersion';
import { audible } from '../../widgets/meter-ballistics';
import { watchSlot } from '../slot-watch';
import { toDb } from '../levels';
import { toUnit, type Axis } from './axes';
import { History, HISTORY_S } from './history';

/** Un paso cada dos píxeles: más fino no se ve, y con cuatro ventanas se nota. */
const STEP_PX = 2;
/** Los puntos de una tanda. */
const BATCH = 17;

export function PlotHistory({ id, axis }: { id: Id; axis: Axis }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { min, max } = axis;

  useEffect(() => {
    const canvas = canvasRef.current!;
    const wrap = wrapRef.current!;
    const view = (wrap.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
    const history = new History(engine.sampleRate);
    const perMs = history.size / (HISTORY_S * 1000);
    const tokens = new TokenCache();
    let theme = 0;
    let dirty = true;
    /** El último cuadro, y cuándo dejó de oírse algo: cuatro segundos después, está vacía. */
    let at = 0;
    let loudAt = -Infinity;

    const draw = (now: number): boolean => {
      const live = now - loudAt < (HISTORY_S + 0.5) * 1000;
      if (!live && !dirty) return false;
      dirty = false;
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx || w === 0 || h === 0) return false;
      const size = fitCanvas(canvas, w, h, view.devicePixelRatio || 1);
      ctx.setTransform(size.scaleX, 0, 0, size.scaleY, 0, 0);
      ctx.clearRect(0, 0, w, h);
      tokens.sync(theme, canvas.ownerDocument);
      const color = (name: string): string => tokens.get(name, (token) => getComputedStyle(canvas).getPropertyValue(token));

      // Los puntos llegan a tandas, 22 veces por segundo: se enseña una de retraso, y así
      // entre una y otra se sigue corriendo sin quedarse sin nada que pintar a la derecha.
      const ahead = live ? Math.min(0, (now - at) * perMs - BATCH) : 0;
      const perStep = (history.size / w) * STEP_PX;
      const span = Math.max(1, Math.ceil(perStep));
      // Cada columna coge siempre los mismos puntos, o los picos titilan al correr.
      const drift = Math.max(0, history.total + ahead) % perStep;
      const area = (k: number, rest: number, lowest: boolean, y: (v: number) => number, base: number): void => {
        ctx.beginPath();
        ctx.moveTo(w + STEP_PX, base);
        for (let i = -1; i * STEP_PX <= w + STEP_PX; i++) {
          const ago = Math.round(i * perStep + drift - ahead);
          ctx.lineTo(w - (i * STEP_PX + (drift / perStep) * STEP_PX), y(history.extreme(ago, span, k, rest, lowest)));
        }
        ctx.lineTo(-STEP_PX, base);
        ctx.closePath();
      };
      const level = (v: number): number => (1 - Math.max(-0.02, toUnit({ min, max }, toDb(v)))) * h;
      area(0, 0, false, level, h + 2);
      ctx.fillStyle = color('--plot-in');
      ctx.fill();
      area(1, 0, false, level, h + 2);
      ctx.fillStyle = color('--plot-out');
      ctx.fill();
      ctx.strokeStyle = color('--plot-node');
      ctx.stroke();
      // La reducción cuelga del techo de la gráfica, en los mismos decibelios.
      area(2, 1, true, (v) => (Math.min(max - min, -toDb(v)) / (max - min)) * h - 1, -2);
      ctx.strokeStyle = color('--plot-gr');
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.lineWidth = 1;
      return live;
    };

    const { wake, stop } = sleepyLoop(() => canvas.ownerDocument.defaultView ?? window, draw);
    const redraw = (): void => {
      dirty = true;
      wake();
    };
    const size = new view.ResizeObserver(redraw);
    size.observe(wrap);
    const offs = [
      watchSlot(id, 0, ({ points, count }) => {
        history.push(points, count);
        at = performance.now();
        for (let i = 0; i < count; i++) if (audible(points[i * SLOT_POINT_STRIDE]) > 0) loudAt = at;
        if (at - loudAt < HISTORY_S * 1000 + 500) wake();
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
  }, [id, min, max]);

  return (
    <div className="plot-live" ref={wrapRef} aria-hidden="true">
      <canvas ref={canvasRef} />
    </div>
  );
}
