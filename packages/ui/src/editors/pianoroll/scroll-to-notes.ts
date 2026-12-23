/**
 * Dónde abre el Piano Roll (DIS-05).
 *
 * Abría siempre con la misma tecla arriba: del bajo de un verso, 58 notas entre
 * las teclas 27 y 50, se veía una. Aquí está la regla, sin React ni lienzo:
 * donde se dejó ese canal de ese patrón si desde ahí se ve alguna nota y, si no,
 * en sus notas.
 *
 * Vale igual para el teclado y para los carriles de batería: las filas llegan
 * como `rowOf` (`drum-lanes.ts`).
 */

import type { Note } from '@orbit/core';
import type { ScrollPos } from '../../state/editor-view-prefs';

type Placed = Pick<Note, 'key' | 'start' | 'duration'>;

/** Lo que se ve de las filas a la vez. */
export interface RollView {
  rowOf: ReadonlyMap<number, number>;
  rowH: number;
  /** Alto, en px, sin el carril de fuerza. */
  height: number;
  /** Beats a lo ancho. */
  beats: number;
}

export interface Opening {
  /** Donde se dejó la última vez, si hay constancia. */
  remembered: ScrollPos | null;
  /** Tecla que se centra cuando no hay notas (`homeKey`). */
  emptyKey: number;
  /** Beats de un compás: se abre al principio de uno. */
  bar: number;
}

/**
 * Tecla de partida de un canal sin notas. Un sampler, un 808 sobre todo, abre en
 * la raíz de su sonido: ahí suena como se grabó y ahí se escribe; a dos octavas,
 * lo que pintaba el rack salía pegado al borde. Los bajos sintetizados se escriben
 * dos octavas por debajo del resto: en 120 beats del compositor, el bajo va de la
 * 27 a la 50, y los acordes y la melodía, de la 46 a la 96.
 */
export function homeKey(isBass: boolean, soundRoot?: number): number {
  return soundRoot ?? (isBass ? 36 : 60);
}

function inTime(n: Placed, x: number, view: RollView): boolean {
  return n.start < x + view.beats && (n.start >= x || n.start + n.duration > x);
}

/** ¿Se ve la nota desde `at`? Cuenta si su fila entra entera. */
export function noteInView(n: Placed, at: ScrollPos, view: RollView): boolean {
  const row = view.rowOf.get(n.key);
  if (row === undefined || !inTime(n, at.x, view)) return false;
  return row * view.rowH >= at.y && (row + 1) * view.rowH <= at.y + view.height;
}

/**
 * ¿Queda alguna a menos de `rows` filas del borde? Lo que llega de fuera a un
 * canal vacío no puede quedarse asomado por arriba o por abajo.
 */
export function nearEdge(notes: readonly Placed[], at: ScrollPos, view: RollView, rows = 2): boolean {
  const tight = { ...view, height: view.height - view.rowH * rows * 2 };
  return !notes.some((n) => noteInView(n, { x: at.x, y: at.y + view.rowH * rows }, tight));
}

/**
 * ¿Han caído todas fuera de la vista? Una fila cortada por el borde cuenta como
 * vista: puede ser donde se está dibujando, y no hay que moverla bajo el ratón.
 */
export function allOutOfSight(notes: readonly Placed[], at: ScrollPos, view: RollView): boolean {
  const wide = { ...view, height: view.height + view.rowH * 2 };
  return !notes.some((n) => noteInView(n, { x: at.x, y: at.y - view.rowH }, wide));
}

/** Scroll que deja las filas `top`–`bottom` en el medio, sin salirse del teclado. */
function centerRows(top: number, bottom: number, view: RollView): number {
  const max = Math.max(0, view.rowOf.size * view.rowH - view.height);
  return Math.min(max, Math.max(0, Math.round(((top + bottom + 1) * view.rowH - view.height) / 2)));
}

/**
 * Las filas que hay que enseñar: todas las del patrón si caben en alto; si no,
 * las del trozo que se ve a lo ancho, y si tampoco, la de la nota mediana. Es
 * una nota y no una media: entre un grave y un agudo no suena nada.
 */
function rowsToShow(notes: readonly Placed[], x: number, view: RollView): number[] {
  const rows = (list: readonly Placed[]) => list.map((n) => view.rowOf.get(n.key)!).sort((a, b) => a - b);
  const fits = (sorted: number[]) => (sorted[sorted.length - 1]! - sorted[0]! + 1) * view.rowH <= view.height;
  const all = rows(notes);
  if (fits(all)) return all;
  const near = rows(notes.filter((n) => inTime(n, x, view)));
  return fits(near) ? near : [near[(near.length - 1) >> 1]!];
}

export function openingScroll(notes: readonly Placed[], view: RollView, opening: Opening): ScrollPos {
  const drawn = notes.filter((n) => view.rowOf.has(n.key));
  const { remembered } = opening;
  if (remembered) {
    const max = Math.max(0, view.rowOf.size * view.rowH - view.height);
    const at = { x: remembered.x, y: Math.min(max, remembered.y) };
    if (drawn.length === 0 || drawn.some((n) => noteInView(n, at, view))) return at;
  }
  if (drawn.length === 0) {
    const row = view.rowOf.get(opening.emptyKey) ?? 0;
    return { x: 0, y: centerRows(row, row, view) };
  }
  // El principio del patrón, el compás de la primera nota o, si con ese zoom no
  // cabe ni un compás, la nota.
  const start = Math.min(...drawn.map((n) => n.start));
  const bar = Math.floor(start / opening.bar) * opening.bar;
  const x = [0, bar, start].find((from) => drawn.some((n) => inTime(n, from, view))) ?? start;
  const rows = rowsToShow(drawn, x, view);
  return { x, y: centerRows(rows[0]!, rows[rows.length - 1]!, view) };
}
