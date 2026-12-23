/** El teclado y el ratón de una lista abierta, sobre sus filas de verdad. */

import { isLetter, nextMenuIndex, typeLetter, typeahead, type Typed } from './typeahead';

interface Key {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  preventDefault: () => void;
}

/**
 * Flechas, Inicio, Fin y letras. Mueve el foco DE VERDAD, así el lector de
 * pantalla sigue a la vista e Intro y Espacio los sirve el propio botón.
 * Devuelve si la tecla era de esas.
 */
export function roam(e: Key, rows: readonly HTMLElement[], typed: { current: Typed }): boolean {
  const at = rows.findIndex((row) => row === row.ownerDocument.activeElement);
  let to = nextMenuIndex(e.key, at, rows.length);
  if (to === null && isLetter(e)) {
    typed.current = typeLetter(typed.current, e.key, performance.now());
    const found = typeahead(rows.map((row) => row.textContent), at, typed.current.text);
    if (found >= 0) to = found;
  }
  if (to === null) return false;
  e.preventDefault();
  const row = rows[to]!;
  hoverOff(row.closest<HTMLElement>('.ov-surface'));
  row.focus();
  return true;
}

/** El ratón deja de señalar la fila que tiene debajo, hasta que `point` lo devuelva. */
export const hoverOff = (surface: HTMLElement | null): void => surface?.setAttribute('data-hover', 'off');

/** Tab da la vuelta dentro, en lo que se rellena: detrás del último campo no hay nada. */
export function wrapTab(e: Key, surface: HTMLElement): void {
  if (e.key !== 'Tab') return;
  const stops = [...surface.querySelectorAll<HTMLElement>('button,input,select,textarea,[tabindex]')].filter(
    (el) => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length > 0,
  );
  const active = surface.ownerDocument.activeElement;
  const last = e.shiftKey ? stops[0] : stops[stops.length - 1];
  if (active !== last && active !== surface) return;
  e.preventDefault();
  (e.shiftKey ? stops[stops.length - 1] : stops[0])?.focus();
}

/**
 * Al moverse, el ratón vuelve a mandar y el foco va con él: así hay una sola
 * fila señalada, y ↓ sigue desde la que estás apuntando.
 */
export function point(surface: HTMLElement, row: HTMLElement | null): void {
  surface.removeAttribute('data-hover');
  const active = surface.ownerDocument.activeElement;
  if (row && row !== active) row.focus({ preventScroll: true });
}
