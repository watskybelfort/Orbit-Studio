/**
 * Geometría de la gráfica de tono del panel del Autotune: notas → y,
 * tiempo → x, las tres trazas cortadas donde no hay voz y el auto-centrado
 * vertical. Módulo puro (sin React ni DOM): lo prueba
 * `test/autotune-pitch-graph.test.ts`.
 *
 * Convenciones: la y crece hacia abajo (SVG), una nota MIDI entera ocupa una
 * fila de alto `h / span` centrada en su valor, y el borde derecho de la
 * gráfica es «ahora».
 */

import { keyRootName, midiNoteName } from '@orbit/core';
import { isVoiced, type TunePoint } from './tune-history';

/** Segundos visibles en la gráfica. */
export const GRAPH_WINDOW_SEC = 5;

/** Semitonos visibles en vertical (un poco más de una octava). */
export const GRAPH_SPAN = 14;

/**
 * Dos puntos seguidos separados más que esto no se unen (ms): un frame perdido
 * o el medidor recién encendido no deben dibujar una recta inventada.
 */
export const GAP_MS = 120;

export interface GraphView {
  /** Nota MIDI (fraccionaria) en el centro vertical. */
  center: number;
  /** Semitonos visibles. */
  span: number;
  width: number;
  height: number;
  /** Instante del borde derecho (ms). */
  now: number;
  /** Ventana visible (ms). */
  windowMs: number;
}

export function midiToY(midi: number, v: Pick<GraphView, 'center' | 'span' | 'height'>): number {
  return v.height / 2 - ((midi - v.center) / v.span) * v.height;
}

export function timeToX(t: number, v: Pick<GraphView, 'now' | 'windowMs' | 'width'>): number {
  return v.width - ((v.now - t) / v.windowMs) * v.width;
}

export type TraceField = 'input' | 'target' | 'output';

/**
 * Path SVG (`M x y L x y …`) de una traza. Se corta (nuevo `M`) donde no hay
 * voz, donde el valor no es finito o donde hay un hueco de tiempo > `GAP_MS`.
 * Un tramo de un solo punto se dibuja como un trazo mínimo para que se vea.
 */
export function tracePath(points: readonly TunePoint[], field: TraceField, v: GraphView): string {
  const r = (n: number) => Math.round(n * 10) / 10;
  let d = '';
  let open = false;
  let lastT = -Infinity;
  let runLen = 0;
  let runX = 0;
  let runY = 0;
  const closeRun = () => {
    // Un punto aislado: un segmento de 1 px para que la traza no desaparezca.
    if (open && runLen === 1) d += ` L${r(runX + 1)} ${r(runY)}`;
  };
  for (const p of points) {
    const val = p[field];
    const ok = isVoiced(p) && Number.isFinite(val);
    if (!ok) {
      closeRun();
      open = false;
      continue;
    }
    const x = timeToX(p.t, v);
    const y = midiToY(val, v);
    if (open && p.t - lastT > GAP_MS) {
      closeRun();
      open = false;
    }
    if (!open) {
      d += `${d ? ' ' : ''}M${r(x)} ${r(y)}`;
      open = true;
      runLen = 1;
    } else {
      d += ` L${r(x)} ${r(y)}`;
      runLen++;
    }
    runX = x;
    runY = y;
    lastT = p.t;
  }
  closeRun();
  return d;
}

/** Los puntos de la ventana visible (más un margen a la izquierda para que la traza entre por el borde). */
export function visiblePoints(points: readonly TunePoint[], v: Pick<GraphView, 'now' | 'windowMs'>): TunePoint[] {
  const from = v.now - v.windowMs - GAP_MS;
  return points.filter((p) => p.t >= from && p.t <= v.now + GAP_MS);
}

// ── Auto-centrado ───────────────────────────────────────────────────────────

/** Centro por defecto según el tipo de voz (`range`: Aguda, Media, Grave, Instrumento). */
export function defaultCenterForRange(range: number): number {
  const centers = [67, 57, 48, 60];
  return centers[Math.max(0, Math.min(3, Math.round(range)))]!;
}

/** Cuánto atrás mira el auto-centrado para saber dónde se canta (ms). */
export const CENTER_LOOKBACK_MS = 2000;
/** Constante de tiempo del deslizamiento (s). */
export const CENTER_TAU_SEC = 0.6;
/** Zona muerta: mientras lo cantado esté a menos de esto del centro, no se mueve (semitonos). */
export const CENTER_DEADBAND = 2.5;

/**
 * La mediana de la entrada con voz de los últimos `CENTER_LOOKBACK_MS`, o null
 * si no se ha cantado. Mediana y no media: un salto de octava del detector o
 * una nota suelta no arrastran la vista.
 */
export function singingCenter(points: readonly TunePoint[], now: number): number | null {
  const vals: number[] = [];
  for (const p of points) {
    if (p.t >= now - CENTER_LOOKBACK_MS && p.t <= now && isVoiced(p)) vals.push(p.input);
  }
  if (vals.length === 0) return null;
  vals.sort((a, b) => a - b);
  const m = vals.length >> 1;
  return vals.length % 2 ? vals[m]! : (vals[m - 1]! + vals[m]!) / 2;
}

/**
 * Siguiente centro vertical: se desliza suavemente (exponencial, `CENTER_TAU_SEC`)
 * hacia donde se canta, pero solo si eso queda fuera de la zona muerta; sin voz
 * se queda donde estaba.
 */
export function nextCenter(center: number, target: number | null, dtSec: number): number {
  if (target === null || !Number.isFinite(target)) return center;
  const diff = target - center;
  if (Math.abs(diff) <= CENTER_DEADBAND) return center;
  // Se persigue el borde de la zona muerta, no el valor exacto: la vista se
  // queda quieta en cuanto lo cantado vuelve a caer dentro.
  const goal = target - Math.sign(diff) * CENTER_DEADBAND;
  const k = 1 - Math.exp(-Math.max(0, dtSec) / CENTER_TAU_SEC);
  return center + (goal - center) * k;
}

// ── Filas de notas ──────────────────────────────────────────────────────────

export interface NoteRow {
  midi: number;
  /** Borde superior e inferior de la fila (px). */
  top: number;
  bottom: number;
  /** Centro de la fila (px). */
  y: number;
  /** ¿Está activa (escala o noteMask)? */
  active: boolean;
  /** ¿Es la tónica? */
  isRoot: boolean;
  label: string;
}

/**
 * Las filas de notas que caen en la vista. `active[k]` es la clase de altura
 * RELATIVA A LA TÓNICA k (la misma convención que `noteMask`).
 */
export function noteRows(v: GraphView, root: number, active: readonly boolean[]): NoteRow[] {
  const lo = Math.floor(v.center - v.span / 2) - 1;
  const hi = Math.ceil(v.center + v.span / 2) + 1;
  const rows: NoteRow[] = [];
  const rootN = ((Math.round(root) % 12) + 12) % 12;
  for (let m = lo; m <= hi; m++) {
    const rel = (((m - rootN) % 12) + 12) % 12;
    rows.push({
      midi: m,
      top: midiToY(m + 0.5, v),
      bottom: midiToY(m - 0.5, v),
      y: midiToY(m, v),
      active: active[rel] === true,
      isRoot: rel === 0,
      label: midiNoteName(m),
    });
  }
  return rows;
}

/** Media altura de la etiqueta de una fila (px): texto de 10 px centrado + aire. */
export const ROW_LABEL_HALF = 7;

/**
 * ¿Cabe ENTERA la etiqueta de la fila en la gráfica? Las filas de los bordes
 * se ven a medias (el auto-centrado las mueve) y su nombre salía cortado
 * («Mi5» arriba, «Re4» abajo): la banda se pinta, el nombre solo si cabe.
 */
export function rowLabelFits(row: Pick<NoteRow, 'y'>, height: number, half = ROW_LABEL_HALF): boolean {
  return row.y - half >= 0 && row.y + half <= height;
}

/** Nombre corto de una clase de altura absoluta (0 = Do). */
export function pitchClassName(pc: number): string {
  return keyRootName(pc);
}
