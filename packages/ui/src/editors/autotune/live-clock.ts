/**
 * El reloj de lo vivo del panel del Autotune: UN solo `requestAnimationFrame`
 * compartido por la gráfica de tono, el afinador y la chapa de latencia.
 *
 * Antes cada uno tenía su propio rAF y hacía `setState` a 30 fps mientras el
 * panel estaba abierto, hubiera voz o no: ~90 commits de React por segundo con
 * el transporte parado y el micro en silencio (auditoría 03-H9). Ahora:
 *
 * - un bucle para todos, que se para solo cuando no queda nadie suscrito;
 * - cada consumidor decide en el tic si lo que enseña cambió (las funciones de
 *   abajo), y si no, devuelve el MISMO valor y React no re-renderiza.
 *
 * Módulo puro: el rAF se inyecta, así que se prueba en Node sin DOM.
 */

import type { TuneHistory } from './tune-history';

/** Periodo mínimo entre tics (≈30 fps, lo que ya usaba cada reloj suelto). */
export const LIVE_CLOCK_PERIOD_MS = 33;

/** Margen detrás de la ventana de la gráfica que aún se lee (como `since(now - window - 200)`). */
export const GRAPH_TAIL_MS = 200;

type Raf = (cb: (t: number) => void) => number;
type Caf = (id: number) => void;

export class LiveClock {
  private readonly listeners = new Set<(now: number) => void>();
  private raf = 0;
  private last = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly request: Raf = (cb) => requestAnimationFrame(cb),
    private readonly cancel: Caf = (id) => cancelAnimationFrame(id),
    private readonly periodMs = LIVE_CLOCK_PERIOD_MS,
  ) {}

  /** Alta de un consumidor; devuelve la baja. El bucle vive mientras haya alguno. */
  subscribe(listener: (now: number) => void): () => void {
    this.listeners.add(listener);
    if (this.listeners.size === 1) this.raf = this.request(this.tick);
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0 && this.raf) {
        this.cancel(this.raf);
        this.raf = 0;
      }
    };
  }

  /** ¿Hay un bucle en marcha? (diagnóstico y tests). */
  get running(): boolean {
    return this.raf !== 0;
  }

  get size(): number {
    return this.listeners.size;
  }

  private readonly tick = (t: number): void => {
    if (this.listeners.size === 0) {
      this.raf = 0;
      return;
    }
    this.raf = this.request(this.tick);
    if (t - this.last < this.periodMs) return;
    this.last = t;
    for (const l of [...this.listeners]) l(t);
  };
}

/**
 * ¿Hay que repintar la gráfica de tono? Solo si llegaron puntos nuevos (o se
 * vació el historial), o si el punto más nuevo seguía en pantalla en el último
 * pintado: entonces la traza se está desplazando y hay que moverla (o sacarla
 * del todo, el fotograma en el que sale por la izquierda). Sin puntos a la
 * vista, filas y marcas de tiempo no se mueven, y el centrado tampoco (solo
 * persigue a la voz), así que la gráfica está quieta.
 */
export function graphNeedsRepaint(
  newest: number | null,
  lastPaintNow: number,
  lastPaintNewest: number | null,
  windowMs: number,
): boolean {
  if (newest !== lastPaintNewest) return true;
  if (newest === null) return false;
  return newest >= lastPaintNow - windowMs - GRAPH_TAIL_MS;
}

/**
 * La clave de lo que enseña el afinador en `now`: el instante del último punto
 * con voz que aún no caducó (`staleMs`), o null si no hay voz. Mientras no
 * cambie, la aguja y la nota son las mismas.
 */
export function tunerKey(history: Pick<TuneHistory, 'lastVoiced'>, now: number, staleMs = 250): number | null {
  return history.lastVoiced(now - staleMs)?.t ?? null;
}
