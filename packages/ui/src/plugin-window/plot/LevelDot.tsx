/** El punto que corre por una curva de entrada a salida: por dónde va el nivel ahora mismo. */

import { useEffect, useRef } from 'react';
import type { Id } from '@orbit/core';
import { SLOT_POINT_STRIDE } from '@orbit/engine';
import type { Size } from '../../widgets/floating-place';
import { toDb } from '../levels';
import { watchSlot } from '../slot-watch';
import { toUnit, type Axis } from './axes';

export interface LevelDotProps {
  id: Id;
  size: Size;
  x: Axis;
  y: Axis;
  /** Del nivel que cuenta el efecto al de la entrada, si no es el mismo. */
  level?: (db: number) => number;
  out: (db: number) => number;
  /** ¿Está actuando a ese nivel? Cambia de color. */
  working: (db: number) => boolean;
}

export function LevelDot(props: LevelDotProps) {
  const el = useRef<SVGCircleElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const { id } = props;
  useEffect(() => watchSlot(id, 0, ({ points, count }) => {
    if (count === 0 || !el.current) return;
    let most = 0;
    for (let i = 0; i < count; i++) most = Math.max(most, points[i * SLOT_POINT_STRIDE + 3]!);
    const { size, x, y, level, out, working } = latest.current;
    const db = level ? level(toDb(most)) : toDb(most);
    el.current.style.opacity = db > x.min ? '1' : '0';
    el.current.style.transform = `translate(${Math.min(1, toUnit(x, db)) * size.w}px, ${(1 - toUnit(y, out(db))) * size.h}px)`;
    el.current.classList.toggle('is-working', working(db));
  }), [id]);
  return <circle ref={el} className="plot-level" r={4.5} style={{ opacity: 0 }} />;
}
