/**
 * La cuenta de arrastrar un nodo: uno o dos valores a la vez. Con Mayús, seis veces
 * más fino; con Alt, solo por el eje que más se haya movido; y un imán de 3 px en el
 * valor donde no hace nada. Sin DOM.
 */

import type { ParamSpec } from '@orbit/core';
import { fromUnit, tidy, toUnit, type Axis } from './axes';

export interface NodeSide {
  key: string;
  axis: Axis;
  spec: Pick<ParamSpec, 'min' | 'max' | 'default'>;
  /** Aquí tira el imán. */
  neutral?: number;
}

export interface NodeSides {
  x?: NodeSide;
  y?: NodeSide;
}

export interface NodeDrag {
  /** Por dónde va cada eje, 0..1, antes del imán. */
  x: number;
  y: number;
  /** Los topes: los del parámetro, abiertos hasta donde estuviera. */
  limits: { x: readonly [number, number]; y: readonly [number, number] };
  /** Lo andado desde que se pulsó Alt. */
  alt: { x: number; y: number } | null;
}

export const FINE = 6;
export const MAGNET_PX = 3;

const limitsOf = (side: NodeSide | undefined, value: number): readonly [number, number] =>
  side ? [Math.min(side.spec.min, value), Math.max(side.spec.max, value)] : [0, 0];

export function beginNodeDrag(sides: NodeSides, get: (key: string) => number): NodeDrag {
  const x = sides.x ? get(sides.x.key) : 0;
  const y = sides.y ? get(sides.y.key) : 0;
  return {
    x: sides.x ? toUnit(sides.x.axis, x) : 0,
    y: sides.y ? toUnit(sides.y.axis, y) : 0,
    limits: { x: limitsOf(sides.x, x), y: limitsOf(sides.y, y) },
    alt: null,
  };
}

const clamp = (v: number, [min, max]: readonly [number, number]): number => Math.min(max, Math.max(min, v));

function sideValue(side: NodeSide, t: number, limits: readonly [number, number], px: number, fine: boolean): number {
  if (side.neutral !== undefined && !fine && Math.abs(t - toUnit(side.axis, side.neutral)) * px <= MAGNET_PX) return side.neutral;
  return clamp(tidy(side.axis, fromUnit(side.axis, t), fine), limits);
}

/** `dx` y `dy`, en píxeles desde el último evento. Devuelve por dónde va y los valores que quedan. */
export function moveNode(
  drag: NodeDrag,
  sides: NodeSides,
  size: { w: number; h: number },
  move: { dx: number; dy: number; fine: boolean; alt: boolean },
): { drag: NodeDrag; values: Record<string, number> } {
  const alt = move.alt ? { x: (drag.alt?.x ?? 0) + move.dx, y: (drag.alt?.y ?? 0) + move.dy } : null;
  const only = alt && sides.x && sides.y ? (Math.abs(alt.x) >= Math.abs(alt.y) ? 'x' : 'y') : null;
  const k = move.fine ? 1 / FINE : 1;
  const step = (axis: 'x' | 'y', by: number): number => {
    const side = sides[axis];
    if (!side) return 0;
    if (only !== null && only !== axis) return drag[axis];
    // Pasado el tope no se acumula: volver responde ya.
    const [min, max] = drag.limits[axis];
    // Y en una escala que va al revés, el máximo queda debajo.
    const [a, b] = [toUnit(side.axis, min), toUnit(side.axis, max)];
    return clamp(drag[axis] + by * k, [Math.min(a, b), Math.max(a, b)]);
  };
  const next: NodeDrag = { ...drag, alt, x: step('x', move.dx / size.w), y: step('y', -move.dy / size.h) };
  const values: Record<string, number> = {};
  if (sides.x) values[sides.x.key] = sideValue(sides.x, next.x, drag.limits.x, size.w, move.fine);
  if (sides.y) values[sides.y.key] = sideValue(sides.y, next.y, drag.limits.y, size.h, move.fine);
  return { drag: next, values };
}

/** Una flecha: un 2 % del recorrido, y con Mayús seis veces menos. */
export function nudge(side: NodeSide, value: number, by: number, fine: boolean): number {
  const t = toUnit(side.axis, value) + by * 0.02 * (fine ? 1 / FINE : 1);
  const { step } = side.axis;
  let next = tidy(side.axis, fromUnit(side.axis, t), fine);
  // De división en división, un 2 % no llega a la siguiente: se pasa a la de ese lado.
  if (step && next === value) next = tidy(side.axis, value + (toUnit(side.axis, value + step) < toUnit(side.axis, value) ? -by : by) * step, fine);
  return clamp(next, limitsOf(side, value));
}
