/**
 * El gesto de arrastre de `drag-gesture.ts`, puesto en un componente: un gesto
 * por control que lee los manejadores del último render, así que el valor, los
 * topes y el destino pueden cambiar con el botón pulsado.
 */

import { useEffect, useRef, useState } from 'react';
import { store } from '../state/app';
import { DragGesture, type DragHandlers } from './drag-gesture';

export type ReactDragGesture = DragGesture<React.PointerEvent>;

export function useDragGesture(handlers: DragHandlers<React.PointerEvent>): ReactDragGesture {
  const latest = useRef(handlers);
  latest.current = handlers;
  const [gesture] = useState((): ReactDragGesture => new DragGesture(store, () => latest.current));
  useEffect(() => () => gesture.dispose(), [gesture]);
  return gesture;
}

/** Los manejadores, para repartirlos en el elemento que se arrastra. */
export function dragProps(gesture: ReactDragGesture) {
  return {
    onPointerDown: gesture.onPointerDown,
    onPointerMove: gesture.onPointerMove,
    onPointerUp: gesture.onPointerUp,
    onPointerCancel: gesture.onPointerCancel,
    onLostPointerCapture: gesture.onLostPointerCapture,
    onMouseDown: noAutoscroll,
  };
}

/** El botón central es «valor de fábrica»: sin esto, Windows arranca además su desplazamiento automático. */
function noAutoscroll(e: React.MouseEvent): void {
  if (e.button === 1) e.preventDefault();
}
