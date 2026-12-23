/**
 * Dónde cae un panel flotante: la aritmética, sin DOM, para poder probarla en
 * Node. Los menús los coloca el navegador (`kit/overlay/overlay.css`).
 *
 * La regla es una sola: **lo flotante nunca queda fuera de la pantalla.** Si
 * no cabe debajo de donde se pidió, sube; si no cabe entero, se pega arriba y
 * su contenido se desplaza (el alto máximo lo pone el CSS). Medirlo UNA vez al
 * abrir no basta: el panel del Autotune crece después —su gráfica y sus listas
 * llegan en el render siguiente— y se quedaba colgando por debajo del borde.
 */

export interface Size {
  w: number;
  h: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Margen mínimo contra el borde de la ventana. */
export const EDGE = 4;

/**
 * Mete una caja de tamaño `box` dentro de un viewport `view`, lo más cerca
 * posible de la posición pedida. Si la caja es más grande que el viewport, se
 * pega a la esquina superior izquierda (lo que se corta es el final, que el
 * propio panel desplaza; nunca su barra de título).
 */
export function clampToView(pos: Point, box: Size, view: Size, edge = EDGE): Point {
  const maxX = Math.max(edge, view.w - box.w - edge);
  const maxY = Math.max(edge, view.h - box.h - edge);
  return {
    x: Math.round(Math.max(edge, Math.min(pos.x, maxX))),
    y: Math.round(Math.max(edge, Math.min(pos.y, maxY))),
  };
}

/**
 * Posición mientras se arrastra un panel por su barra: la barra (los primeros
 * `grip` píxeles de alto) nunca puede salir de la pantalla, así que siempre hay
 * de dónde volver a cogerlo. Por los lados se deja salir hasta dejar `keep`
 * píxeles visibles: arrastrar un panel ancho a un lado para ver lo de debajo es
 * un gesto legítimo.
 */
export function dragPosition(pos: Point, box: Size, view: Size, grip = 32, keep = 96): Point {
  const minX = Math.min(EDGE, keep - box.w);
  const maxX = Math.max(EDGE, view.w - keep);
  const maxY = Math.max(EDGE, view.h - grip);
  return {
    x: Math.round(Math.max(minX, Math.min(pos.x, maxX))),
    y: Math.round(Math.max(EDGE, Math.min(pos.y, maxY))),
  };
}

/**
 * Aparta un panel recién abierto del botón del que sale: con el botón a la
 * vista se cierra desde él. Primero a su izquierda, luego a su derecha; si no
 * cabe en ninguno de los dos lados, se queda donde estaba.
 */
export function clearOf(
  pos: Point,
  box: Size,
  view: Size,
  button: { left: number; right: number; top: number; bottom: number } | null,
  gap = 8,
): Point {
  if (!button) return pos;
  const covers = pos.x < button.right && pos.x + box.w > button.left && pos.y < button.bottom && pos.y + box.h > button.top;
  if (!covers) return pos;
  const left = button.left - gap - box.w;
  if (left >= EDGE) return { x: Math.round(left), y: pos.y };
  const right = button.right + gap;
  if (right + box.w + EDGE <= view.w) return { x: Math.round(right), y: pos.y };
  return pos;
}

/**
 * ¿Ese punto es la esquina de abajo a la izquierda del botón? Quien abre un
 * desplegable la pide así (`r.left`, `r.bottom` más un par de píxeles), y eso
 * lo distingue de un clic derecho, que pide el punto del puntero.
 */
export function hangsBelow(button: { left: number; bottom: number }, at: Point): boolean {
  return Math.abs(at.x - button.left) <= 4 && at.y >= button.bottom - 2 && at.y <= button.bottom + 12;
}
