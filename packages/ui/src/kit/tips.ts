/**
 * Los globos: el cartelito que dice qué es un botón y con qué tecla va. Aquí, qué
 * dicen, cuándo salen y dónde caen, sin DOM; quien los enseña es `tip-host.ts`.
 *
 * Son el `title` de siempre, que se escribe igual: el globo lo lee de ahí. Las perillas
 * y los faders llevan el suyo, que además es su cifra (`bubble.ts`).
 */

import { BUBBLE_REST_MS } from './bubble';
import type { Box } from './overlay/aim';

/** De un botón al de al lado, si no ha pasado más, sale en el acto. */
export const TIP_NEXT_MS = 300;

/** Lo que falta para enseñarlo. `gone`: hace cuánto se fue el anterior. */
export const tipWait = (gone: number): number => (gone < TIP_NEXT_MS ? 0 : BUBBLE_REST_MS);

const KEY = 'Espacio|Space|Supr|Del|Intro|Enter|Esc|Tab|Inicio|Home|Fin|End|F\\d{1,2}|[A-ZÑ0-9↑↓←→+\\-]';
const SHORTCUT = new RegExp(`^([^]*\\S)\\s*\\(((?:(?:Ctrl|Shift|Mayús|Alt)\\+)*(?:${KEY}))\\)$`);

/** «Reproducir (Espacio)» son dos cosas: el nombre y su tecla. */
export function splitTip(title: string): { text: string; key?: string } {
  const text = title.trim();
  const m = SHORTCUT.exec(text);
  return m ? { text: m[1]!, key: m[2]! } : { text };
}

/** ¿Dice algo que no se esté leyendo ya en el propio control? */
export const saysMore = (title: string, seen: string, cut: boolean): boolean =>
  title.trim() !== '' && (cut || title.trim() !== seen.replace(/\s+/g, ' ').trim());

/** Más grande que esto no es un botón: el globo va con el puntero, no con la caja. */
const BIG = { w: 360, h: 72 };
const GAP = 6;
const EDGE = 6;
/** Lo que baja la flecha del ratón. */
const POINTER = 18;

/** Debajo del control, o encima si no cabe. `beside`: al lado, en las filas de un menú. */
export function placeTip(
  box: Box,
  at: { x: number; y: number },
  size: { w: number; h: number },
  view: { w: number; h: number },
  beside = false,
): { x: number; y: number } {
  const fit = (v: number, room: number) => Math.max(EDGE, Math.min(v, room - EDGE));
  const inside = (x: number, y: number) => ({ x: Math.round(fit(x, view.w - size.w)), y: Math.round(fit(y, view.h - size.h)) });
  if (beside) {
    const right = box.right + GAP;
    return inside(right + size.w + EDGE <= view.w ? right : box.left - GAP - size.w, (box.top + box.bottom - size.h) / 2);
  }
  const big = box.right - box.left > BIG.w || box.bottom - box.top > BIG.h;
  const mid = big ? at.x : (box.left + box.right) / 2;
  const below = big ? at.y + POINTER : box.bottom + GAP;
  const above = (big ? at.y : box.top) - GAP - size.h;
  const y = below + size.h + EDGE <= view.h || above < EDGE ? below : above;
  return inside(mid - size.w / 2, y);
}
