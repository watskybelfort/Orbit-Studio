/**
 * El gesto de un control que se arrastra —perilla, fader y número, en vertical;
 * deslizador, de lado—, de pulsar a soltar. La cuenta está en `drag-value.ts`;
 * aquí van el puntero, los botones y el paso de Deshacer. Sin React y sin DOM de
 * verdad: se prueba con eventos de mentira (`test/drag-gesture.test.ts`).
 *
 * - Solo arrastra el botón izquierdo: el derecho es del menú de automatización.
 *   Alt y clic, o el central, vuelven al valor de fábrica.
 * - La captura va sobre `currentTarget` y nunca sobre `target`: ahí caen los
 *   hijos que React redibuja al mover el valor, y con el nodo capturado fuera
 *   del documento el gesto se muere a medio arrastre.
 * - Un arrastre es UN paso de Deshacer, también si el sistema se lleva el
 *   puntero, se pierde la captura o el control desaparece a mitad.
 * - Con ratón, el puntero se queda quieto (92 §11.5): se esconde al empezar a
 *   mover y vuelve a donde se pulsó. Así se gira una perilla pegada al borde de
 *   la pantalla y no se pierde de vista lo que se ajusta. Con dedo o lápiz no:
 *   ahí el puntero ES la mano. En un deslizador tampoco: el pomo va debajo de él.
 *   Si no se concede, se arrastra como siempre.
 */

import { beginDrag, dragBy, dragPosition, isFactoryClick, isFine, type DragRule, type DragState } from './drag-value';
import type { Pacer } from './live-pacer';
import { capturePointer } from './pointer';

/** Lo que se usa del documento para esconder el puntero. */
export interface DragDocument {
  readonly pointerLockElement: unknown;
  exitPointerLock(): void;
  addEventListener(type: 'pointerlockchange', listener: () => void): void;
  removeEventListener(type: 'pointerlockchange', listener: () => void): void;
  readonly defaultView: { readonly innerWidth: number; readonly innerHeight: number } | null;
}

/** Lo que se usa del elemento que se arrastra. */
export interface DragElement {
  setPointerCapture(pointerId: number): void;
  focus(options?: { preventScroll?: boolean; focusVisible?: boolean }): void;
  blur?(): void;
  matches?(selector: string): boolean;
  requestPointerLock?(): Promise<void>;
  readonly ownerDocument?: DragDocument;
}

/** Lo que se mira de un evento de puntero: el de React lo cumple tal cual. */
export interface DragPointerEvent {
  readonly button: number;
  readonly pointerId: number;
  readonly pointerType: string;
  readonly clientX: number;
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

/** Sin freno: cada movimiento, en el acto. */
const AT_ONCE: Pacer = { offer: (run) => run(), flush: () => undefined };

/** Píxeles que hay que mover para esconder el puntero: un clic que tiembla no es un arrastre. */
const LOCK_AFTER_PX = 3;

/**
 * Un movimiento de más de esta parte de la ventana en UN evento no lo hace una
 * mano. Es una tableta en modo ratón (o un escritorio remoto), que manda
 * posiciones absolutas: cada vez que Chromium recoloca el puntero escondido, la
 * siguiente posición sale como un salto de media ventana.
 */
const IMPOSSIBLE_JUMP = 0.3;

/** Dónde está el puntero en el recorrido, en px que bajan cuando el valor sube. */
const along = (e: DragPointerEvent, rule: DragRule): number => (rule.axis === 'x' ? -e.clientX : e.clientY);

interface Drag {
  pointerId: number;
  /** Alto del último evento (`along`), y a partir de cuál se cuenta el siguiente. */
  y: number;
  /** Dónde se pulsó. */
  startY: number;
  state: DragState;
  el: DragElement;
  /** El puntero: a la vista y sin pedir, pedido, escondido, o a la vista hasta soltar. */
  lock: 'free' | 'asked' | 'on' | 'kept';
  /** El siguiente alto es solo una referencia: el puntero acaba de reaparecer donde sea. */
  resync: boolean;
}

export class DragGesture<E extends DragPointerEvent = DragPointerEvent> {
  private drag: Drag | null = null;
  /** Ventanas donde el puntero escondido salta: ahí no se vuelve a pedir. */
  private static readonly jumpy = new WeakSet<DragDocument>();

  constructor(
    private readonly history: GestureHistory,
    private readonly handlers: () => DragHandlers<E>,
    /** Cuántos px de la página vale uno de `movementY` (que viene en px de pantalla). */
    private readonly pixelsPerMovement: () => number = () => 1,
    /** A qué ritmo llegan los valores a `move`; el recorrido se cuenta siempre entero. */
    private readonly pacer: Pacer = AT_ONCE,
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
    // El foco al control: después del arrastre, las flechas lo afinan. Sin el
    // anillo: con la última tecla reciente, salía alrededor de lo que se arrastra.
    // Y si ya lo tenía, volver a dárselo no lo quita: antes hay que soltarlo.
    if (el.matches?.(':focus-visible')) el.blur?.();
    el.focus({ preventScroll: true, focusVisible: false });
    this.history.beginGesture();
    const position = h.press(e);
    const rule = h.rule();
    this.drag = {
      pointerId: e.pointerId,
      y: along(e, rule),
      startY: along(e, rule),
      state: beginDrag(position, rule),
      el,
      lock: 'free',
      resync: false,
    };
  };

  readonly onPointerMove = (e: E): void => {
    const drag = this.drag;
    if (!drag || e.pointerId !== drag.pointerId) return;
    const h = this.handlers();
    const fine = isFine(e);
    let rule = h.rule();
    const at = along(e, rule);
    let up = drag.resync ? 0 : drag.y - at;
    drag.y = at;
    drag.resync = false;
    if (drag.lock === 'on') {
      up = -e.movementY * this.pixelsPerMovement();
      // Sin puntero a la vista no hay a qué ir pegado: volver del tope responde ya.
      rule = { ...rule, follow: false };
      const view = drag.el.ownerDocument?.defaultView;
      if (view && Math.abs(up) > IMPOSSIBLE_JUMP * Math.min(view.innerWidth, view.innerHeight)) {
        up = 0;
        drag.resync = true;
        DragGesture.jumpy.add(drag.el.ownerDocument!);
        this.keepVisible(drag);
      }
    }
    drag.state = dragBy(drag.state, up, fine, rule);
    const position = dragPosition(drag.state, fine, rule);
    this.pacer.offer(() => this.handlers().move(position));
    if (drag.lock === 'free' && e.pointerType === 'mouse' && rule.axis !== 'x' && Math.abs(at - drag.startY) >= LOCK_AFTER_PX) this.askLock(drag);
  };

  readonly onPointerUp = (e: E): void => {
    if (this.drag?.pointerId === e.pointerId) this.finish();
  };

  /** El sistema se lleva el puntero: soltar igual, o seguiría moviéndose con el simple paso del ratón. */
  readonly onPointerCancel = (e: E): void => {
    if (this.drag?.pointerId === e.pointerId) this.finish();
  };

  readonly onLostPointerCapture = (e: E): void => {
    // Al esconder el puntero, Chromium suelta la captura: ahí no se ha soltado nada.
    if (this.drag?.pointerId === e.pointerId && (this.drag.lock === 'free' || this.drag.lock === 'kept')) this.finish();
  };

  /** El control desaparece: ni el paso de Deshacer ni el puntero se quedan a medias. */
  dispose(): void {
    if (this.close()) this.history.endGesture();
  }

  private finish(): void {
    if (!this.close()) return;
    this.history.endGesture();
    this.handlers().end?.();
  }

  /** Suelta el arrastre y devuelve el puntero. `false` si no había ninguno. */
  private close(): boolean {
    const drag = this.drag;
    if (!drag) return false;
    this.drag = null;
    this.pacer.flush();
    const doc = drag.el.ownerDocument;
    doc?.removeEventListener('pointerlockchange', this.onLockChange);
    if (doc && doc.pointerLockElement === drag.el) doc.exitPointerLock();
    return true;
  }

  private askLock(drag: Drag): void {
    const doc = drag.el.ownerDocument;
    if (!doc || !drag.el.requestPointerLock || DragGesture.jumpy.has(doc)) return;
    drag.lock = 'asked';
    doc.addEventListener('pointerlockchange', this.onLockChange);
    drag.el.requestPointerLock().then(
      () => {
        // Concedido tarde: ya se había soltado el botón.
        if (this.drag !== drag && doc.pointerLockElement === drag.el) doc.exitPointerLock();
      },
      () => this.keepVisible(drag),
    );
  }

  /** Lo que queda de este arrastre, con el puntero a la vista. */
  private keepVisible(drag: Drag): void {
    drag.lock = 'kept';
    const doc = drag.el.ownerDocument;
    doc?.removeEventListener('pointerlockchange', this.onLockChange);
    if (doc && doc.pointerLockElement === drag.el) doc.exitPointerLock();
  }

  private readonly onLockChange = (): void => {
    const drag = this.drag;
    if (!drag) return;
    if (drag.el.ownerDocument?.pointerLockElement === drag.el) drag.lock = 'on';
    // Se lo llevó el sistema a mitad (Esc, otra ventana): se suelta donde está.
    else if (drag.lock === 'on') this.finish();
  };
}
