/**
 * Dónde cae un panel o un menú flotante: la aritmética, sin DOM, para poder
 * probarla en Node.
 *
 * La regla es una sola: **lo flotante nunca queda fuera de la pantalla.** Si
 * no cabe debajo de donde se pidió, sube; si no cabe entero, se pega arriba y
 * su contenido se desplaza (el alto máximo lo pone el CSS). Antes un menú se
 * medía UNA vez al montarse: el panel del Autotune crece después —su gráfica y
 * sus listas llegan en el render siguiente— y se quedaba colgando por debajo
 * del borde, con media ventana cortada.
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
 * Submenú: a la derecha de su fila si cabe; si no, a la izquierda; y de alto,
 * alineado con la fila pero subido lo que haga falta para no salirse por abajo.
 */
export function submenuPosition(row: { left: number; right: number; top: number }, box: Size, view: Size, edge = EDGE): Point {
  const fitsRight = row.right + box.w + edge <= view.w;
  const x = fitsRight ? row.right : Math.max(edge, row.left - box.w);
  const y = Math.max(edge, Math.min(row.top, view.h - box.h - edge));
  return { x: Math.round(x), y: Math.round(y) };
}

/**
 * Desplegable anclado a un botón: debajo y alineado a su izquierda; si no cabe
 * a la derecha, se alinea a su borde derecho; si no cabe debajo pero sí
 * encima, se abre hacia arriba. Si no cabe en ninguno, debajo y desplazable.
 */
export function dropdownPosition(button: { left: number; right: number; top: number; bottom: number }, box: Size, view: Size, gap = 4, edge = EDGE): Point {
  let x = button.left;
  if (x + box.w + edge > view.w) x = button.right - box.w;
  x = Math.max(edge, Math.min(x, view.w - box.w - edge));
  const below = button.bottom + gap;
  const above = button.top - gap - box.h;
  let y = below;
  if (below + box.h + edge > view.h && above >= edge) y = above;
  return { x: Math.round(x), y: Math.round(Math.max(edge, y)) };
}
