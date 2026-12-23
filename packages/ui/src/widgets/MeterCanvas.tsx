/**
 * Los medidores de un panel, pintados en un solo lienzo.
 *
 * Con un `<div>` por barra, cuatro editores sonando gastaban un tercio del hilo principal
 * en repintarlos (REN-01). Aquí React solo coloca los huecos (`MeterSlot`): el lienzo va
 * encima, lee el último cuadro del motor y repinta las barras que se han movido medio
 * píxel. Cuando ya no baja nada se duerme, y lo despierta la siguiente señal.
 *
 * Va dentro de un contenedor con `position: relative`, que es donde busca los huecos.
 * Cómo suben y bajan las barras está en `meter-ballistics.ts`; a qué altura, en
 * `fader-law.ts`.
 */

import { useEffect, useLayoutEffect, useRef } from 'react';
import { engine } from '../state/app';
import { onMeterFrame } from '../state/meter-feed';
import { onThemeVersionChange } from '../theme/useThemeVersion';
import { watchCanvasEnvironment } from '../editors/canvas/canvas-env';
import { fitCanvas, TokenCache } from '../editors/canvas/canvas-paint';
import { sleepyLoop } from '../editors/canvas/sleepy-loop';
import { gainToPos } from './fader-law';
import { fallFactor, MeterBank } from './meter-ballistics';
import { sourcePeak, sourceRms, type MeterSource } from './meter-source';
import './widgets.css';

/** El hueco de una barra: su fondo y su sitio. */
export function MeterSlot({ source, className = '' }: { source: MeterSource; className?: string }) {
  return <div className={`meter ${className}`} data-meter={source} />;
}

/** Desde aquí la barra va en ámbar; por encima de 0 dB, en rojo. */
const HOT = gainToPos(10 ** (-3 / 20));
const CLIP = gainToPos(1);
/** Un cuadro que llega tras un descanso: no se baja de golpe lo que duró. */
const NAP_MS = 250;
const FRAME_MS = 16;

interface Bar {
  source: MeterSource;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Lo último pintado: barra, línea y marca, en píxeles de dispositivo. */
  level: number;
  rms: number;
  hold: number;
}

/** Los huecos del panel, medidos dentro de él. */
function findBars(host: HTMLElement): Bar[] {
  return [...host.querySelectorAll<HTMLElement>('[data-meter]')].flatMap((slot) => {
    let x = slot.clientLeft;
    let y = slot.clientTop;
    for (let el: HTMLElement | null = slot; el && el !== host; el = el.offsetParent as HTMLElement | null) {
      x += el.offsetLeft;
      y += el.offsetTop;
    }
    const w = slot.clientWidth;
    const h = slot.clientHeight;
    return w > 0 && h > 0 ? [{ source: slot.dataset.meter as MeterSource, x, y, w, h, level: 0, rms: 0, hold: 0 }] : [];
  });
}

function startMeters(canvas: HTMLCanvasElement, host: HTMLElement): { remeasure: () => void; stop: () => void } {
  const view = (canvas.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
  const ctx = canvas.getContext('2d');
  const tokens = new TokenCache();
  let theme = 0;
  let stale = true;
  let last = 0;
  let bars: Bar[] = [];
  let bank = new MeterBank(0);
  let scaleY = 1;
  let ink = '';
  const gradients = new Map<string, CanvasGradient>();

  const measure = (): void => {
    stale = false;
    const next = findBars(host);
    // Mismos medidores en otro sitio (se alargó la ventana): siguen donde iban.
    if (next.length !== bars.length || next.some((bar, i) => bar.source !== bars[i]!.source)) bank = new MeterBank(next.length);
    bars = next;
    gradients.clear();
    if (!ctx || bars.length === 0) return;
    const left = Math.min(...bars.map((b) => b.x));
    const top = Math.min(...bars.map((b) => b.y));
    canvas.style.left = `${left}px`;
    canvas.style.top = `${top}px`;
    const size = fitCanvas(
      canvas,
      Math.max(...bars.map((b) => b.x + b.w)) - left,
      Math.max(...bars.map((b) => b.y + b.h)) - top,
      view.devicePixelRatio,
    );
    scaleY = size.scaleY;
    ctx.setTransform(size.scaleX, 0, 0, size.scaleY, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    tokens.sync(theme, canvas.ownerDocument);
    const style = view.getComputedStyle(canvas);
    const token = (name: string) => tokens.get(name, (n) => style.getPropertyValue(n));
    const [ok, hot, clip] = [token('--meter'), token('--meter-hot'), token('--meter-clip')];
    ink = token('--text');
    if (!ok || !hot || !clip || !ink) {
      // Una ventana suelta cuya hoja de estilos aún no ha llegado.
      stale = true;
      return;
    }
    // En píxeles enteros de la pantalla: si no, el borde de cada barra deja rastro al borrarla.
    const snap = (v: number, scale: number): number => Math.round(v * scale) / scale;
    for (const bar of bars) {
      bar.x = snap(bar.x - left, size.scaleX);
      bar.y = snap(bar.y - top, size.scaleY);
      bar.w = Math.max(1 / size.scaleX, snap(bar.w, size.scaleX));
      bar.h = snap(bar.h, size.scaleY);
      const key = `${bar.y}|${bar.h}`;
      if (gradients.has(key)) continue;
      const zones = ctx.createLinearGradient(0, bar.y + bar.h, 0, bar.y);
      zones.addColorStop(0, ok);
      zones.addColorStop(HOT, ok);
      zones.addColorStop(HOT, hot);
      zones.addColorStop(CLIP, hot);
      zones.addColorStop(CLIP, clip);
      zones.addColorStop(1, clip);
      gradients.set(key, zones);
    }
  };

  /** Pinta una barra si se ha movido medio píxel desde la última vez. */
  const paint = (bar: Bar, i: number): boolean => {
    if (!ctx) return false;
    const height = (level: number): number => Math.round(gainToPos(level) * bar.h * scaleY * 2) / 2;
    const level = height(bank.level[i]!);
    const rms = height(bank.rms[i]!);
    const hold = height(bank.hold[i]!);
    if (level === bar.level && rms === bar.rms && hold === bar.hold) return false;
    bar.level = level;
    bar.rms = rms;
    bar.hold = hold;
    ctx.clearRect(bar.x, bar.y, bar.w, bar.h);
    const floor = bar.y + bar.h;
    ctx.fillStyle = gradients.get(`${bar.y}|${bar.h}`) ?? ink;
    const tall = level / scaleY;
    if (tall > 0) {
      ctx.beginPath();
      ctx.roundRect(bar.x, floor - tall, bar.w, tall, Math.min(bar.w, tall) / 2);
      ctx.fill();
    }
    if (hold - level > 1) ctx.fillRect(bar.x, floor - hold / scaleY, bar.w, 1.5);
    if (rms > 1) {
      ctx.globalAlpha = 0.65;
      ctx.fillStyle = ink;
      ctx.fillRect(bar.x, floor - rms / scaleY, bar.w, 1);
      ctx.globalAlpha = 1;
    }
    return true;
  };

  const draw = (now: number): boolean => {
    const ms = now - last > NAP_MS ? FRAME_MS : now - last;
    last = now;
    if (stale) measure();
    const frame = engine.lastMeters;
    const fall = fallFactor(ms);
    let busy = stale;
    for (let i = 0; i < bars.length; i++) {
      const bar = bars[i]!;
      if (bank.step(i, frame ? sourcePeak(frame, bar.source) : 0, frame ? sourceRms(frame, bar.source) : 0, ms, fall)) busy = true;
      if (paint(bar, i)) busy = true;
    }
    return busy;
  };

  const loop = sleepyLoop(() => canvas.ownerDocument.defaultView ?? window, draw, 3);
  const remeasure = (): void => {
    stale = true;
    loop.wake();
  };
  const size = new view.ResizeObserver(remeasure);
  size.observe(host);
  const slot = host.querySelector('[data-meter]');
  if (slot) size.observe(slot);
  const off = [
    // En silencio y ya abajo del todo no hay nada que pintar.
    onMeterFrame((frame) => {
      if (bars.some((bar) => sourcePeak(frame, bar.source) > SILENT)) loop.wake();
    }),
    onThemeVersionChange(() => {
      theme++;
      remeasure();
    }),
    watchCanvasEnvironment(view, remeasure),
  ];
  loop.wake();
  return {
    remeasure,
    stop() {
      loop.stop();
      size.disconnect();
      for (const undo of off) undo();
    },
  };
}

/** Lo que ya no se ve ni en la barra más larga. */
const SILENT = 1e-5;

export function MeterCanvas() {
  const ref = useRef<HTMLCanvasElement>(null);
  const meters = useRef<ReturnType<typeof startMeters> | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas?.parentElement) return;
    meters.current = startMeters(canvas, canvas.parentElement);
    return () => {
      meters.current?.stop();
      meters.current = null;
    };
  }, []);

  // Se repinta con su panel: puede haber una tira más, o una chapa que las baja.
  useLayoutEffect(() => meters.current?.remeasure());

  return <canvas ref={ref} className="meter-canvas" aria-hidden="true" />;
}
