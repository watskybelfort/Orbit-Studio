/**
 * Formas de onda de la Playlist: de los picos del sample a una figura que se
 * rellena de UNA vez, con su caché.
 *
 * **Antes** cada onda se pintaba con un `fillRect` por píxel CSS de clip, en
 * cada dibujo: con 84 clips de audio a la vista, `fillRect` pasaba a ser lo más
 * caro del hilo principal. Y cada píxel leía UNA sola columna de picos (la de
 * su borde izquierdo), así que con el clip estrecho —el sample tiene 1400
 * columnas y el clip, cien píxeles— se saltaba la mayoría: los golpes que caían
 * entre dos muestras no salían, y al hacer scroll la onda «parpadeaba» porque
 * cambiaban las que se veían.
 *
 * **Ahora:**
 * - Una columna por píxel de DISPOSITIVO (no CSS): en una pantalla HiDPI la
 *   onda tiene el doble de detalle, en vez de barras de 2×2.
 * - Cada columna es el mínimo y el máximo de TODAS las columnas de picos que
 *   cubre (`fillEnvelope`): ningún golpe se pierde, y la forma no depende de
 *   dónde caiga el scroll.
 * - La onda es un polígono (contorno de arriba hacia la derecha, de abajo de
 *   vuelta) que se rellena con un solo `fill()`, en vez de cientos de
 *   `fillRect`.
 * - El polígono se guarda (`LruBudget`) por trozos de `WAVE_TILE_CSS` píxeles
 *   del clip: un clip larguísimo con el zoom al máximo no fabrica una figura de
 *   cien mil puntos, solo los trozos visibles. Va en coordenadas del propio
 *   trozo, así que hacer scroll no lo invalida (se traslada); lo invalida
 *   cambiar lo que dibuja: picos, offset, duración, ancho, alto o dpr. El color
 *   no entra en la clave: se pone al rellenar.
 *
 * Todo lo de aquí es aritmética pura y se prueba en Node; el `Path2D` lo pone
 * el `.tsx`, que es lo único que necesita un navegador.
 */

/** Ancho de un trozo de onda cacheado, en píxeles CSS del clip. */
export const WAVE_TILE_CSS = 1024;

/**
 * Presupuesto de la caché de ondas, en columnas de dispositivo (cada columna
 * son dos puntos del polígono). 600 000 columnas son ~85 pantallas de 3440 px
 * a dpr 2 —de sobra para todo lo visible más el scroll de ida y vuelta— y unos
 * pocos MB de figura.
 */
export const WAVE_CACHE_BUDGET = 600_000;

/** Picos min/max por columna (los de `sample-peaks` y los de la toma en vivo). */
export interface PeakColumns {
  min: ArrayLike<number>;
  max: ArrayLike<number>;
}

/**
 * Qué columnas de picos cubre la columna de dibujo `j`: escribe `[c0, c1]`
 * (ambas incluidas) en `out` y devuelve `true`, o `false` si ahí no hay audio
 * (antes del principio del sample, después de su final o fuera del clip).
 */
export type ColumnRange = (j: number, out: Int32Array) => boolean;

/**
 * La envolvente de `count` columnas de dibujo: en `top[j]`/`bot[j]` el máximo y
 * el mínimo (recortados a ±1) de las columnas de picos que cubre cada una, o
 * `NaN` en los huecos.
 */
export function fillEnvelope(
  count: number,
  range: ColumnRange,
  peaks: PeakColumns,
  top: Float32Array,
  bot: Float32Array,
): void {
  const span = new Int32Array(2);
  for (let j = 0; j < count; j++) {
    if (!range(j, span)) {
      top[j] = Number.NaN;
      bot[j] = Number.NaN;
      continue;
    }
    let hi = -Infinity;
    let lo = Infinity;
    for (let c = span[0]!; c <= span[1]!; c++) {
      const mx = peaks.max[c]!;
      const mn = peaks.min[c]!;
      if (mx > hi) hi = mx;
      if (mn < lo) lo = mn;
    }
    if (!(hi >= lo)) {
      top[j] = Number.NaN;
      bot[j] = Number.NaN;
      continue;
    }
    top[j] = Math.min(1, Math.max(-1, hi));
    bot[j] = Math.min(1, Math.max(-1, lo));
  }
}

/** Dónde cae un clip de audio dentro de su sample. */
export interface SampleWaveGeometry {
  /** Segundo del sample donde empieza el clip (`audioOffset`). */
  offset: number;
  /** Segundos del sample que recorre el ancho entero del clip. */
  spanSec: number;
  /** Ancho del clip en px CSS. */
  clipW: number;
  /** Duración del sample, en segundos. */
  duration: number;
  /** Columnas de picos del sample. */
  peakCols: number;
}

/**
 * `ColumnRange` de un clip de audio para un trozo que empieza en `startCss`
 * (px CSS desde el borde izquierdo del clip), con una columna por píxel de
 * dispositivo. Misma correspondencia que el dibujo de siempre
 * (`segundo = offset + px / ancho × span`), pero cubriendo el píxel ENTERO.
 */
export function sampleColumnRange(g: SampleWaveGeometry, startCss: number, dpr: number): ColumnRange {
  const step = 1 / dpr;
  const perPx = g.spanSec / g.clipW;
  const toCol = g.peakCols / g.duration;
  const last = g.peakCols - 1;
  return (j, out) => {
    const u0 = startCss + j * step;
    if (u0 >= g.clipW || !(g.duration > 0) || last < 0) return false;
    const s0 = g.offset + u0 * perPx;
    const s1 = g.offset + Math.min(g.clipW, u0 + step) * perPx;
    if (s1 <= 0 || s0 >= g.duration) return false;
    const c0 = Math.min(last, Math.floor(Math.max(0, s0) * toCol));
    const c1 = Math.min(last, Math.max(c0, Math.ceil(Math.min(g.duration, s1) * toCol) - 1));
    out[0] = c0;
    out[1] = c1;
    return true;
  };
}

/** Lo que hace falta de `LivePeaks` (la toma que se está grabando). */
export interface LiveColumns {
  columns: number;
  columnAt(frame: number): number;
}

/**
 * `ColumnRange` de un trozo de la toma EN VIVO. Misma correspondencia que el
 * dibujo de siempre (`frame = (offsetBeats + px / zoom) × framesPerBeat`); la
 * columna que aún se está llenando no existe, así que el final de la toma se
 * queda en la última completa.
 */
export function liveColumnRange(
  peaks: LiveColumns,
  offsetBeats: number,
  zoom: number,
  framesPerBeat: number,
  startCss: number,
  dpr: number,
): ColumnRange {
  const step = 1 / dpr;
  return (j, out) => {
    const u0 = startCss + j * step;
    const f0 = (offsetBeats + u0 / zoom) * framesPerBeat;
    const c0 = peaks.columnAt(f0);
    if (c0 < 0) return false;
    const f1 = (offsetBeats + (u0 + step) / zoom) * framesPerBeat;
    let c1 = peaks.columnAt(Math.max(f0, f1 - 1));
    if (c1 < 0) c1 = peaks.columns - 1;
    out[0] = c0;
    out[1] = Math.max(c0, c1);
    return true;
  };
}

/** Lo que hace falta de un `Path2D` (o de un contexto 2D) para trazar. */
export interface PathSink {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
}

export interface TraceOptions {
  /** Píxeles de dispositivo por píxel CSS. */
  dpr: number;
  /** Línea central y semialtura, en px CSS relativos al trozo. */
  mid: number;
  amp: number;
  /** Ancho del trozo en px CSS: el contorno no lo pasa (los trozos encajan sin solaparse). */
  width: number;
  /** Grosor mínimo en px CSS: el silencio se ve como la línea central de siempre. */
  minThick: number;
}

/**
 * Traza la envolvente como polígonos (uno por tramo sin huecos): el borde de
 * arriba hacia la derecha por el centro de cada columna, el de abajo de
 * vuelta. Devuelve cuántos tramos trazó.
 */
export function traceEnvelope(
  sink: PathSink,
  top: Float32Array,
  bot: Float32Array,
  count: number,
  o: TraceOptions,
): number {
  const step = 1 / o.dpr;
  const yTop = (j: number) => {
    const a = o.mid - top[j]! * o.amp;
    const b = o.mid - bot[j]! * o.amp;
    return b - a >= o.minThick ? a : (a + b) / 2 - o.minThick / 2;
  };
  const yBot = (j: number) => {
    const a = o.mid - top[j]! * o.amp;
    const b = o.mid - bot[j]! * o.amp;
    return b - a >= o.minThick ? b : (a + b) / 2 + o.minThick / 2;
  };
  const right = (j: number) => Math.min(o.width, (j + 1) * step);
  let runs = 0;
  let j = 0;
  while (j < count) {
    if (Number.isNaN(top[j]!)) {
      j++;
      continue;
    }
    const a = j;
    while (j + 1 < count && !Number.isNaN(top[j + 1]!)) j++;
    const b = j;
    sink.moveTo(a * step, yTop(a));
    for (let k = a; k <= b; k++) sink.lineTo(Math.min(o.width, (k + 0.5) * step), yTop(k));
    sink.lineTo(right(b), yTop(b));
    sink.lineTo(right(b), yBot(b));
    for (let k = b; k >= a; k--) sink.lineTo(Math.min(o.width, (k + 0.5) * step), yBot(k));
    sink.lineTo(a * step, yBot(a));
    sink.closePath();
    runs++;
    j = b + 1;
  }
  return runs;
}

/** Trozos de `tile` px que se ven de un clip de `clipW` px colocado en `x`, en una vista de `viewW`. */
export function visibleTiles(
  x: number,
  clipW: number,
  viewW: number,
  tile: number = WAVE_TILE_CSS,
): { first: number; last: number } | null {
  const from = Math.max(0, -x);
  const to = Math.min(clipW, viewW - x);
  if (!(to > from)) return null;
  return { first: Math.floor(from / tile), last: Math.max(0, Math.ceil(to / tile) - 1) };
}

/** Ancho en px CSS del trozo `index` de un clip de `clipW`. */
export function tileWidth(clipW: number, index: number, tile: number = WAVE_TILE_CSS): number {
  return Math.max(0, Math.min(tile, clipW - index * tile));
}

/** Columnas de dispositivo que tiene un trozo de `widthCss`. */
export function tileColumns(widthCss: number, dpr: number): number {
  return Math.max(0, Math.ceil(widthCss * dpr - 1e-6));
}

/** Todo lo que cambia la figura de un trozo de onda de un clip de audio. */
export interface WaveTileKey {
  /**
   * `identityOf(peaks)` (de `canvas-paint.ts`): los picos nuevos de un sample
   * redecodificado son otro objeto y, por tanto, otra clave; los mismos picos
   * compartidos por dos clips, la misma.
   */
  peaks: number;
  offset: number;
  spanSec: number;
  clipW: number;
  height: number;
  dpr: number;
  tile: number;
}

export function waveTileKey(k: WaveTileKey): string {
  return `${k.peaks}|${k.offset}|${k.spanSec}|${k.clipW}|${k.height}|${k.dpr}|${k.tile}`;
}

/**
 * Caché LRU con presupuesto por COSTE (aquí, columnas de onda), no por número
 * de entradas: una onda de un clip estrecho y la de un trozo entero no pesan
 * lo mismo. `Map` conserva el orden de inserción, así que el primero es el
 * menos usado; cada acierto lo vuelve a poner al final.
 */
export class LruBudget<V> {
  private readonly entries = new Map<string, { value: V; cost: number }>();
  private spent = 0;

  constructor(readonly budget: number) {}

  get(key: string): V | undefined {
    const e = this.entries.get(key);
    if (!e) return undefined;
    this.entries.delete(key);
    this.entries.set(key, e);
    return e.value;
  }

  /** Guarda `value`; si él solo no cabe en el presupuesto, no se guarda. */
  set(key: string, value: V, cost: number): void {
    const old = this.entries.get(key);
    if (old) {
      this.entries.delete(key);
      this.spent -= old.cost;
    }
    if (cost > this.budget) return;
    this.entries.set(key, { value, cost });
    this.spent += cost;
    for (const [k, e] of this.entries) {
      if (this.spent <= this.budget) break;
      this.entries.delete(k);
      this.spent -= e.cost;
    }
  }

  clear(): void {
    this.entries.clear();
    this.spent = 0;
  }

  get size(): number {
    return this.entries.size;
  }

  get used(): number {
    return this.spent;
  }
}
