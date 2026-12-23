/**
 * La rueda de los editores de tiempo (Playlist y Piano Roll), sin DOM.
 *
 * Lo que arregla (auditoría 2026-12-17, 03-H8):
 *
 * 1. **`deltaX` contaba cero.** El deslizamiento horizontal de un trackpad o
 *    la rueda inclinable no movían el tiempo. Ahora el eje horizontal es
 *    `deltaX` (más `deltaY` con Mayús, que es lo que manda un ratón de rueda
 *    simple).
 * 2. **Saltos fijos.** Cada evento era ±15 % de zoom o ±2 beats, mirara lo que
 *    mirara: un trackpad (decenas de eventos pequeños) disparaba el zoom, y 2
 *    beats eran un mundo con zoom alto y nada con zoom bajo. Ahora el zoom es
 *    exponencial en la magnitud (`exp(-dy·k)`: un clic de rueda de 100 px sigue
 *    siendo ≈ ×1,15) y el desplazamiento se hace en PÍXELES de pantalla, así
 *    que se ve igual de largo con cualquier zoom.
 * 3. **Cierres viejos.** Dos eventos en el mismo tick partían del mismo zoom y
 *    se perdía uno. `zoomAnchored` es pura: el editor la aplica sobre el
 *    estado de AHORA (un ref que se actualiza en el acto), no sobre el del
 *    render que creó el manejador.
 */

/** Lo que se lee de un `WheelEvent` (React o DOM). */
export interface WheelLike {
  deltaX: number;
  deltaY: number;
  /** 0 = píxeles, 1 = líneas, 2 = páginas. */
  deltaMode: number;
  ctrlKey: boolean;
  shiftKey: boolean;
  metaKey?: boolean;
}

/** Píxeles por línea y por página cuando el sistema no manda píxeles. */
const LINE_PX = 16;
const PAGE_PX = 800;

/** Zoom por píxel de rueda: ln(1,15)/100, o sea ×1,15 por clic de 100 px. */
const ZOOM_PER_PX = Math.log(1.15) / 100;
/** Ningún evento solo cambia el zoom más que esto (una rueda «libre» manda 1000 px). */
const MAX_STEP = 1.6;

function toPx(delta: number, mode: number): number {
  return mode === 1 ? delta * LINE_PX : mode === 2 ? delta * PAGE_PX : delta;
}

export type WheelIntent =
  | { kind: 'zoom'; factor: number }
  | { kind: 'pan'; dxPx: number; dyPx: number };

/**
 * Qué pide un evento de rueda: zoom horizontal (Ctrl, o el pellizco del
 * trackpad, que Chromium manda como Ctrl+rueda) o desplazamiento en x/y.
 */
export function wheelIntent(e: WheelLike): WheelIntent {
  const dx = toPx(e.deltaX, e.deltaMode);
  const dy = toPx(e.deltaY, e.deltaMode);
  if (e.ctrlKey || e.metaKey) {
    const raw = Math.exp(-dy * ZOOM_PER_PX);
    return { kind: 'zoom', factor: Math.min(MAX_STEP, Math.max(1 / MAX_STEP, raw)) };
  }
  if (e.shiftKey) return { kind: 'pan', dxPx: dx + dy, dyPx: 0 };
  return { kind: 'pan', dxPx: dx, dyPx: dy };
}

/** Un clic de rueda de 100 px sube la fuerza de una nota 5 puntos de 100. */
const VELOCITY_PER_PX = 0.05 / 100;

/** Alt+rueda sobre una nota: cuánto sube (hacia arriba) o baja su fuerza. */
export function wheelVelocity(e: Pick<WheelLike, 'deltaY' | 'deltaMode'>): number {
  return -toPx(e.deltaY, e.deltaMode) * VELOCITY_PER_PX;
}

/**
 * Zoom anclado al puntero: el beat que está bajo `px` sigue ahí después.
 * `zoom` en píxeles por beat, `scrollX` en beats.
 */
export function zoomAnchored(
  zoom: number,
  scrollX: number,
  px: number,
  factor: number,
  min: number,
  max: number,
): { zoom: number; scrollX: number } {
  const beat = px / zoom + scrollX;
  const next = Math.min(max, Math.max(min, zoom * factor));
  return { zoom: next, scrollX: Math.max(0, beat - px / next) };
}
