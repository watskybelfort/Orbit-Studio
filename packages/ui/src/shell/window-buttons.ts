/**
 * Minimizar, maximizar y cerrar siguen respondiendo con un diálogo delante.
 *
 * Un `<dialog>` modal deja inerte todo lo que no es él, también los botones de la
 * ventana: al abrir Orbit, con «¿Qué vas a hacer hoy?» en pantalla, no se podía ni
 * minimizar. El clic que cae sobre uno de ellos llega entonces al velo; aquí se le
 * devuelve a su botón, y el velo no se entera (en muchos diálogos, tocarlo cierra).
 *
 * Solo el velo: un panel que de verdad esté encima de los botones se queda su clic.
 */

const BUTTONS = '[data-window-button]';
/** Lo que se pone en el botón mientras el ratón le pasa por encima a través del velo. */
const HOVER = 'data-hover';

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export const within = (box: Box, x: number, y: number): boolean =>
  x >= box.left && x < box.right && y >= box.top && y < box.bottom;

/** ¿Lo que hay bajo el puntero es solo el velo de algo? El fondo de un diálogo es el propio diálogo. */
export function isVeil(target: Element | null, x: number, y: number): boolean {
  if (!target) return false;
  if (target.matches('html, body, .ov-full')) return true;
  return target.tagName === 'DIALOG' && !within(target.getBoundingClientRect(), x, y);
}

/** Devuelve cómo dejar de escuchar. */
export function keepWindowButtonsAlive(view: Window): () => void {
  let lit: Element | null = null;
  const light = (button: Element | null): void => {
    if (button === lit) return;
    lit?.removeAttribute(HOVER);
    button?.setAttribute(HOVER, '');
    lit = button;
  };
  const under = (e: MouseEvent): HTMLElement | null => {
    if (!isVeil(e.target as Element | null, e.clientX, e.clientY)) return null;
    return [...view.document.querySelectorAll<HTMLElement>(BUTTONS)].find((b) => within(b.getBoundingClientRect(), e.clientX, e.clientY)) ?? null;
  };
  const move = (e: Event): void => light(under(e as MouseEvent));
  const press = (e: Event): void => {
    const button = under(e as MouseEvent);
    if (!button) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.type === 'click') button.click();
  };
  const types = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick'];
  view.addEventListener('pointermove', move, true);
  for (const type of types) view.addEventListener(type, press, true);
  return () => {
    light(null);
    view.removeEventListener('pointermove', move, true);
    for (const type of types) view.removeEventListener(type, press, true);
  };
}
