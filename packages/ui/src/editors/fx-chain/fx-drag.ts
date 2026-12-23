/**
 * Arrastrar un efecto con el ratón: a otro sitio de su lista, a otra cadena (la entrada,
 * los inserts, un canal) o encima de una tira del Mixer. Con Ctrl, se queda el que había
 * y llega otro igual.
 *
 * El gesto vive aquí, fuera de React: la lista se repinta a mitad del arrastre y el
 * destino es otra lista. Cada una mira si el efecto caería en ella y dibuja la línea.
 */

import { findSlot, moveEffectCommand, type ChainRef, type Id, type Project } from '@orbit/core';
import { create } from 'zustand';
import { elementsAt } from '../../kit/elements-at';
import { store } from '../../state/app';
import { mixerInsertOf } from '../../state/route-cable';
import { capturePointer } from '../../widgets/pointer';
import { chainKey, chainOfKey } from './chain-address';
import { copyEffectTo, moveEffect } from './fx-actions';

/** Px de movimiento a partir de los cuales deja de ser un clic. */
export const FX_DRAG_PX = 5;

export interface FxDrop {
  into: ChainRef;
  /** Delante de este; null = al final. */
  before: Id | null;
  /** Se soltaría sobre la tira de esta pista, no en una lista. */
  strip: number | null;
}

export interface FxDrag {
  id: Id;
  name: string;
  x: number;
  y: number;
  copy: boolean;
  drop: FxDrop | null;
}

export const useFxDrag = create<{ drag: FxDrag | null }>(() => ({ drag: null }));

export interface RowBox {
  id: Id;
  top: number;
  bottom: number;
}

/** Delante de qué fila cae: la primera cuyo centro queda por debajo del puntero. */
export function dropBefore(rows: readonly RowBox[], y: number): Id | null {
  return rows.find((row) => y < (row.top + row.bottom) / 2)?.id ?? null;
}

/** ¿Cambiaría algo soltarlo ahí? Mudarlo a donde está, no. */
export function changes(project: Project, id: Id, drop: FxDrop, copy: boolean): boolean {
  if (copy) return findSlot(project, id) !== null;
  return moveEffectCommand(project, id, drop.into, drop.before) !== null;
}

/** El atributo con que una lista dice qué cadena es. */
export const CHAIN_ATTR = 'data-fx-chain';

function dropAt(doc: Document, x: number, y: number): FxDrop | null {
  const under = elementsAt(doc, x, y)[0];
  if (!under) return null;
  const strip = mixerInsertOf(under);
  if (strip !== null) return { into: { chain: 'insert', trackIndex: strip }, before: null, strip };
  const list = under.closest(`[${CHAIN_ATTR}]`);
  const into = list && chainOfKey(list.getAttribute(CHAIN_ATTR) ?? '');
  if (!into) return null;
  const rows = [...list.querySelectorAll<HTMLElement>('[data-fx]')].map((row): RowBox => {
    const { top, bottom } = row.getBoundingClientRect();
    return { id: row.dataset['fx'] ?? '', top, bottom };
  });
  return { into, before: dropBefore(rows, y), strip: null };
}

/** A esta distancia del borde de la lista, en px, se desplaza sola: la columna del Mixer es corta. */
const EDGE = 28;
const SCROLL_MS = 16;

/** Cuánto se desplaza con el puntero en `y`: más cuanto más se pega al borde, y nada en medio. */
export function edgeScroll(y: number, { top, bottom }: { top: number; bottom: number }): number {
  const into = y < top + EDGE ? y - (top + EDGE) : y > bottom - EDGE ? y - (bottom - EDGE) : 0;
  return Math.max(-EDGE, Math.min(EDGE, into)) / 3;
}

function scrollUnder(doc: Document, x: number, y: number): boolean {
  let el: Element | null | undefined = elementsAt(doc, x, y)[0]?.closest(`[${CHAIN_ATTR}]`);
  while (el && !(el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
  if (!el) return false;
  const was = el.scrollTop;
  el.scrollTop += edgeScroll(y, el.getBoundingClientRect());
  return el.scrollTop !== was;
}

export function cancelFxDrag(): void {
  useFxDrag.setState({ drag: null });
}

/**
 * Se pulsa una fila. Hasta que el puntero no se mueve de verdad sigue siendo un clic, y
 * abrir el efecto no se entera de nada.
 */
export function pressRow(e: PointerEvent, row: HTMLElement, { id, name }: { id: Id; name: string }): void {
  if (e.button !== 0 || e.pointerType === 'touch') return;
  const doc = row.ownerDocument;
  const start = { x: e.clientX, y: e.clientY };
  const { pointerId } = e;
  let dragging = false;
  let last = e;
  let timer: ReturnType<typeof setInterval> | undefined;

  const follow = (at: PointerEvent): void => {
    last = at;
    const copy = at.ctrlKey || at.metaKey;
    const drop = dropAt(doc, at.clientX, at.clientY);
    useFxDrag.setState({
      drag: { id, name, x: at.clientX, y: at.clientY, copy, drop: drop && changes(store.project, id, drop, copy) ? drop : null },
    });
  };
  const move = (at: PointerEvent): void => {
    if (at.pointerId !== pointerId) return;
    if (!dragging) {
      if (Math.hypot(at.clientX - start.x, at.clientY - start.y) < FX_DRAG_PX) return;
      dragging = true;
      capturePointer(row, pointerId);
      timer = setInterval(() => {
        if (useFxDrag.getState().drag && scrollUnder(doc, last.clientX, last.clientY)) follow(last);
      }, SCROLL_MS);
    } else if (!useFxDrag.getState().drag) return; // Esc lo soltó.
    follow(at);
  };
  const end = (at: PointerEvent): void => {
    if (at.pointerId !== pointerId) return;
    off();
    if (!dragging) return;
    // Soltar no es pulsar: el clic que viene detrás abriría el efecto.
    const swallow = (click: Event): void => {
      click.stopPropagation();
      click.preventDefault();
    };
    row.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => row.removeEventListener('click', swallow, { capture: true }));
    if (at.type === 'pointerup' && useFxDrag.getState().drag) {
      follow(at);
      const drag = useFxDrag.getState().drag;
      if (drag?.drop) (drag.copy ? copyEffectTo : moveEffect)(id, drag.drop.into, drag.drop.before, name);
    }
    cancelFxDrag();
  };
  const off = (): void => {
    clearInterval(timer);
    doc.removeEventListener('pointermove', move);
    doc.removeEventListener('pointerup', end);
    doc.removeEventListener('pointercancel', end);
  };
  doc.addEventListener('pointermove', move);
  doc.addEventListener('pointerup', end);
  doc.addEventListener('pointercancel', end);
}

/** Clave de la cadena sobre la que caería, para que solo se repinte esa. */
export function dropOn(at: ChainRef): (s: { drag: FxDrag | null }) => Id | 'end' | null {
  const key = chainKey(at);
  return ({ drag }) => (drag?.drop && drag.drop.strip === null && chainKey(drag.drop.into) === key ? (drag.drop.before ?? 'end') : null);
}
