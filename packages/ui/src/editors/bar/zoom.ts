/** El zoom de la barra de un editor. Sin React. */

/** Lo que se acerca un lienzo que se estira a lo ancho. */
export const MAX_ZOOM = 8;

const RATIO = 1.25;

/** Un paso más cerca (`1`) o más lejos (`-1`). Pasa siempre por el 100 %. */
export function zoomStep(value: number, direction: 1 | -1, min: number, max: number): number {
  const next = direction > 0 ? value * RATIO : value / RATIO;
  const crossed = (value < 1 - 1e-6 && next > 1) || (value > 1 + 1e-6 && next < 1);
  return Math.min(max, Math.max(min, crossed ? 1 : next));
}

/** Un lienzo no pasa de aquí de ancho: a partir de ahí el navegador lo pinta a trozos o no lo pinta. */
const MAX_WIDTH = 12_000;

/** El ancho del lienzo dentro de su caja, que se desplaza. */
export const zoomedWidth = (zoom: number): string => `min(${zoom * 100}%, ${MAX_WIDTH}px)`;
