/**
 * El gesto de un control que se arrastra en vertical —perilla, fader, número—,
 * de pulsar a soltar. La cuenta está en `drag-value.ts`; aquí van el puntero,
 * los botones y el paso de Deshacer. Sin React y sin DOM de verdad: se prueba
 * con eventos de mentira (`test/drag-gesture.test.ts`).
 *
 * - Solo arrastra el botón izquierdo: el derecho es del menú de automatización.
 *   Alt y clic, o el central, vuelven al valor de fábrica.
 * - La captura va sobre `currentTarget` y nunca sobre `target`: ahí caen los
 *   hijos que React redibuja al mover el valor, y con el nodo capturado fuera
 *   del documento el gesto se muere a medio arrastre.
 * - Un arrastre es UN paso de Deshacer, también si el sistema se lleva el
 *   puntero, se pierde la captura o el control desaparece a mitad.
 */

import { beginDrag, dragBy, dragPosition, isFactoryClick, isFine, type DragRule, type DragState } from './drag-value';
import { capturePointer } from './pointer';

/** Lo que se usa del elemento que se arrastra. */
export interface DragElement {
  setPointerCapture(pointerId: number): void;
  focus(options?: { preventScroll?: boolean }): void;
}

/** Lo que se mira de un evento de puntero: el de React lo cumple tal cual. */
export interface DragPointerEvent {
  readonly button: number;
  readonly pointerId: number;
  readonly pointerType: string;
  readonly clientY: number;
  readonly movementX: number;
  readonly movementY: number;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly currentTarget: unknown;
  preventDefault(): void;
}

export interface DragHandlers<E extends DragPointerEvent = DragPointerEvent> {
  /** Recorrido, topes e imán, leídos en cada evento: pueden cambiar a mitad. */
  rule(): DragRule;
  /** Pulsado: dónde queda el control (el carril del fader lo mueve ahí). */
  press(e: E): number;
  /** Nueva posición. */
  move(position: number): void;
  /** Valor de fábrica; sin él, Alt y clic arrastra como siempre. */
  factory?: () => void;
  /** Gesto terminado. */
  end?: () => void;
}

/** El historial: `store.beginGesture` y `store.endGesture`. */
export interface GestureHistory {
  beginGesture(): void;
  endGesture(): unknown;
}

export class DragGesture<E extends DragPointerEvent = DragPointerEvent> {
  private drag: { pointerId: number; y: number; state: DragState } | null = null;

  constructor(
    private readonly history: GestureHistory,
    private readonly handlers: () => DragHandlers<E>,
  ) {}

  /** ¿Hay un arrastre en curso? */
  get active(): boolean {
    return this.drag !== null;
  }

  readonly onPointerDown = (e: E): void => {
    const h = this.handlers();
    if (h.factory && isFactoryClick(e)) {
      e.preventDefault();
      h.factory();
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget as DragElement;
    capturePointer(el, e.pointerId);
    // El foco al control: después del arrastre, las flechas lo afinan.
    el.focus({ preventScroll: true });
    this.history.beginGesture();
    const position = h.press(e);
    this.drag = { pointerId: e.pointerId, y: e.clientY, state: beginDrag(position, h.rule()) };
  };

  readonly onPointerMove = (e: E): void => {
    const drag = this.drag;
    if (!drag || e.pointerId !== drag.pointerId) return;
    const h = this.handlers();
    const rule = h.rule();
    const fine = isFine(e);
    const up = drag.y - e.clientY;
    drag.y = e.clientY;
    drag.state = dragBy(drag.state, up, fine, rule);
    h.move(dragPosition(drag.state, fine, rule));
  };

  readonly onPointerUp = (e: E): void => {
    if (this.drag?.pointerId === e.pointerId) this.finish();
  };

  /** El sistema se lleva el puntero: soltar igual, o seguiría moviéndose con el simple paso del ratón. */
  readonly onPointerCancel = (e: E): void => {
    if (this.drag?.pointerId === e.pointerId) this.finish();
  };

  readonly onLostPointerCapture = (e: E): void => {
    if (this.drag?.pointerId === e.pointerId) this.finish();
  };

  /** El control desaparece: el paso de Deshacer no se queda abierto. */
  dispose(): void {
    if (!this.drag) return;
    this.drag = null;
    this.history.endGesture();
  }

  private finish(): void {
    if (!this.drag) return;
    this.drag = null;
    this.history.endGesture();
    this.handlers().end?.();
  }
}
