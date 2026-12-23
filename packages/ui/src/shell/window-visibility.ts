/**
 * ¿Se ve una ventana interna, o está abierta pero tapada? (C-17 del crítico)
 *
 * F6 con el Channel Rack abierto DEBAJO de la Playlist lo cerraba, y el menú
 * Ver le ponía ✓ aunque no se viera: «abierta» no es «a la vista». Aquí se
 * decide con las cajas, sin DOM: una ventana está tapada si las que tiene
 * encima (más z, abiertas y en el escritorio) le cubren al menos
 * `COVERED_FRACTION` de su superficie.
 *
 * Puro (sin stores): lo usan `window-actions` (el atajo y el menú) y los tests.
 */

import { fitArrangementToWorkspace, openArrangementExtent, type WindowBox, type WorkspaceSize } from './window-bounds';

/**
 * Parte de la ventana que tiene que quedar tapada para tratarla como tapada.
 * Un 40 %: una esquina pisada por otra ventana sigue siendo una ventana que se
 * ve (F6 la cierra, como siempre); media ventana debajo de la Playlist ya no.
 */
export const COVERED_FRACTION = 0.4;

export interface StackedWindow extends WindowBox {
  open: boolean;
  z: number;
  /** Vive en una ventana nativa aparte: ni tapa ni puede ser tapada aquí. */
  detached?: boolean;
  /** Mínimo con el que la pinta `InternalWindow` (para medir la caja visible). */
  minimum?: WorkspaceSize;
}

/** La caja que se ve de verdad: la del store ajustada como la pinta el escritorio. */
function shownBox(win: StackedWindow, area: WorkspaceSize | null, extent: WorkspaceSize | null): WindowBox {
  return fitArrangementToWorkspace(win, extent, area, win.minimum ?? { w: 0, h: 0 });
}

/** Otra ventana que también tapa, aunque no sea un editor: las de efecto. */
export interface CoveringBox extends WindowBox {
  z: number;
}

/**
 * Fracción (0..1) de la ventana `id` que tapan las que tiene encima.
 *
 * Se mide sobre una rejilla de la propia caja en vez de sumar intersecciones:
 * dos ventanas que se pisan entre sí encima de ésta no pueden contar el mismo
 * trozo dos veces. 24×24 celdas son de sobra para un umbral del 40 %.
 */
export function coveredFraction(
  id: string,
  windows: Readonly<Record<string, StackedWindow>>,
  area: WorkspaceSize | null = null,
  covering: readonly CoveringBox[] = [],
): number {
  const target = windows[id];
  if (!target?.open || target.detached) return 0;
  const extent = openArrangementExtent(windows);
  const box = shownBox(target, area, extent);
  if (box.w <= 0 || box.h <= 0) return 0;
  const above: WindowBox[] = covering.filter((c) => c.z > target.z);
  for (const [other, win] of Object.entries(windows)) {
    if (other === id || !win.open || win.detached || win.z <= target.z) continue;
    const b = shownBox(win, area, extent);
    if (b.x < box.x + box.w && b.x + b.w > box.x && b.y < box.y + box.h && b.y + b.h > box.y) above.push(b);
  }
  if (above.length === 0) return 0;
  const N = 24;
  let covered = 0;
  for (let i = 0; i < N; i++) {
    const px = box.x + ((i + 0.5) * box.w) / N;
    for (let j = 0; j < N; j++) {
      const py = box.y + ((j + 0.5) * box.h) / N;
      if (above.some((b) => px >= b.x && px < b.x + b.w && py >= b.y && py < b.y + b.h)) covered++;
    }
  }
  return covered / (N * N);
}

/** ¿Se ve? Abierta y no tapada (una desacoplada se ve en su propia ventana). */
export function isWindowShownIn(
  id: string,
  windows: Readonly<Record<string, StackedWindow>>,
  area: WorkspaceSize | null = null,
  covering: readonly CoveringBox[] = [],
): boolean {
  const win = windows[id];
  if (!win?.open) return false;
  return coveredFraction(id, windows, area, covering) < COVERED_FRACTION;
}

/**
 * Qué hace F5/F6/F7/F9 (y el menú Ver) con una ventana:
 * - cerrada → abrirla;
 * - abierta pero tapada → traerla al frente;
 * - a la vista → cerrarla.
 */
export function windowKeyAction(
  id: string,
  windows: Readonly<Record<string, StackedWindow>>,
  area: WorkspaceSize | null = null,
  covering: readonly CoveringBox[] = [],
): 'open' | 'raise' | 'close' {
  if (!windows[id]?.open) return 'open';
  return isWindowShownIn(id, windows, area, covering) ? 'close' : 'raise';
}
