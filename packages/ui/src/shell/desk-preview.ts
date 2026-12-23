/** Un escritorio de «Organizar» en miniatura: el mismo reparto que se aplica, a 72×48. */

import type { LayoutWindow } from '@orbit/core';

export const DESK = { w: 72, h: 48 } as const;
/** El escritorio de un monitor corriente, donde caben enteros los cuatro. */
const AREA = { w: 1680, h: 960 } as const;
/** Lo que ocupa el Navegador. */
const SIDE = 13;
/** Hueco entre ventanas: con el de verdad, a este tamaño se tocan. */
const GAP = 1.5;

export interface Tile {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** La primera es la que manda en ese escritorio. */
export function deskPreview(preset: { build: (area: { w: number; h: number }) => Record<string, LayoutWindow> }): Tile[] {
  const windows = preset.build(AREA);
  const boxes = Object.values(windows).filter((w) => w.open && w.w > 0 && w.h > 0);
  // El Navegador va sin medidas: solo dice que está.
  const side = Object.values(windows).some((w) => w.open && w.w === 0) ? SIDE : 0;
  const sx = (DESK.w - side) / AREA.w;
  const sy = DESK.h / AREA.h;
  const tiles = boxes.map((b) => ({
    x: side + b.x * sx + GAP,
    y: b.y * sy + GAP,
    width: b.w * sx - GAP * 2,
    height: b.h * sy - GAP * 2,
  }));
  return side > 0 ? [...tiles, { x: GAP, y: GAP, width: side - GAP, height: DESK.h - GAP * 2 }] : tiles;
}
