/**
 * La burbuja de valor: UNA en toda la app, y la misma pieza en sus dos momentos,
 * el globo de un control en reposo y la cifra mientras se arrastra (92 §11.8).
 * Aquí, cuándo sale, de quién es y dónde cae. Sin React ni DOM; la pinta
 * `ValueBubble.tsx` y la maneja cada control con `use-value-bubble.ts`.
 *
 * - Al arrastrar, en el acto; en reposo, a los 500 ms; se va 600 ms después de
 *   soltar (92 §3.5).
 * - Mientras uno se arrastra o se escribe, los demás no la pueden pedir.
 */

import type { Box } from './overlay/aim';

/** Con el puntero quieto encima. */
export const BUBBLE_REST_MS = 500;
/** Después de soltar, de la última rueda o de la última flecha. */
export const BUBBLE_LINGER_MS = 600;

/**
 * - `rest`: el globo, con el puntero quieto encima.
 * - `live`: la cifra mientras cambia, y un rato después.
 * - `editing`: el campo donde se escribe.
 */
export type BubblePhase = 'closed' | 'rest' | 'live' | 'editing';

export interface BubbleContent {
  /** Cómo se llama, si no está ya a la vista. */
  name?: string;
  /** Su cifra, si no está ya a la vista. */
  text?: string;
}

/** El control que la enseña. */
export interface BubbleOwner {
  /** Dónde está, en px de su ventana. */
  box(): Box;
  /** Dónde se ve su cifra, si se ve: el campo se abre encima de ella. */
  field?(): Box | null;
  /** En qué ventana, y dentro de qué diálogo, hay que pintarla. */
  anchor(): Element | null;
  /** Qué enseña; `null` si en ese momento no añade nada a lo que ya se ve. */
  content(phase: 'rest' | 'live'): BubbleContent | null;
  /** Su cifra ya se ve debajo: al arrastrar no hace falta. */
  quiet?(): boolean;
  /** Solo se lee: pulsarla no abre un campo donde escribir. */
  readOnly?: boolean;
  /** Nombre y cifra completos, estén o no a la vista: los del campo. */
  full(): { name: string; text: string };
  /** Aplica lo escrito; `false` si no se entiende. */
  commit(text: string): boolean;
  /** El foco vuelve al control al acabar de escribir. */
  focus(): void;
}

export interface BubbleState {
  phase: BubblePhase;
  owner: BubbleOwner | null;
  /** Lo primero que se tecleó, si se empezó tecleando sobre el control. */
  draft?: string;
  /** Ya nadie lo está moviendo: mientras se despide, se puede pulsar para escribir. */
  settled?: boolean;
}

const CLOSED: BubbleState = { phase: 'closed', owner: null };

export class BubbleController {
  private state: BubbleState = CLOSED;
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** El control con el botón pulsado. */
  private pressed: BubbleOwner | null = null;
  /** El que espera los 500 ms. */
  private waiting: BubbleOwner | null = null;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly snapshot = (): BubbleState => this.state;

  /** El puntero (o el foco del teclado) llega al control. */
  enter(owner: BubbleOwner): void {
    if (this.busy) return;
    this.stop();
    this.waiting = owner;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.waiting = null;
      this.set({ phase: 'rest', owner });
    }, BUBBLE_REST_MS);
  }

  leave(owner: BubbleOwner): void {
    if (this.waiting === owner) this.stop();
    // Recién soltada se despide a su tiempo; el globo se va con el puntero.
    if (this.state.phase === 'rest' && this.state.owner === owner) this.set(CLOSED);
  }

  press(owner: BubbleOwner): void {
    this.stop();
    this.pressed = owner;
    this.set(owner.quiet?.() ? CLOSED : { phase: 'live', owner });
  }

  release(owner: BubbleOwner): void {
    if (this.pressed !== owner) return;
    this.pressed = null;
    if (this.state.owner !== owner) return;
    this.set({ ...this.state, settled: true });
    this.linger(owner);
  }

  /** Un paso de rueda o de teclado. `lingerMs`: lo que se queda, si hay más que leer que una cifra. */
  nudge(owner: BubbleOwner, lingerMs = BUBBLE_LINGER_MS): void {
    if (this.busy || owner.quiet?.()) return;
    this.set({ phase: 'live', owner, settled: true });
    this.linger(owner, lingerMs);
  }

  /** El puntero está sobre la propia burbuja: no se va. */
  hold(): void {
    if (this.state.phase === 'live') this.stop();
  }

  unhold(): void {
    if (this.state.phase === 'live' && this.pressed === null && this.state.owner) this.linger(this.state.owner);
  }

  /** Cambió el valor: que se lea el nuevo. */
  refresh(owner: BubbleOwner): void {
    if (this.state.owner === owner) this.set({ ...this.state });
  }

  edit(owner: BubbleOwner, draft?: string): void {
    this.stop();
    this.pressed = null;
    this.set({ phase: 'editing', owner, draft });
  }

  done(owner: BubbleOwner): void {
    if (this.state.phase === 'editing' && this.state.owner === owner) this.set(CLOSED);
  }

  /** Fuera ya, sin despedida: se abre un menú sobre el control. */
  dismiss(): void {
    if (this.busy) return;
    this.stop();
    this.set(CLOSED);
  }

  /** El control desaparece. */
  drop(owner: BubbleOwner): void {
    if (this.pressed === owner) this.pressed = null;
    if (this.waiting === owner) this.stop();
    if (this.state.owner !== owner) return;
    this.stop();
    this.set(CLOSED);
  }

  private get busy(): boolean {
    return this.pressed !== null || this.state.phase === 'editing';
  }

  private linger(owner: BubbleOwner, ms = BUBBLE_LINGER_MS): void {
    this.stop();
    this.timer = setTimeout(() => {
      this.timer = null;
      this.set(CLOSED);
    }, ms);
  }

  private stop(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.waiting = null;
  }

  private set(next: BubbleState): void {
    if (next === this.state) return;
    this.state = next;
    for (const listener of this.listeners) listener();
  }
}

/** La de la app. */
export const bubble = new BubbleController();

/** Aire entre el control y la burbuja. */
const GAP = 6;
/** Y entre la burbuja y el borde de la ventana. */
const EDGE = 6;

/**
 * La caja de un control que puede haberse ido al desplazar la lista: si ya no está
 * a la vista, arrimada al lado por el que salió.
 */
export function pulledInto(view: Box, box: Box): Box {
  const shift = (from: number, to: number, min: number, max: number) => (from < min ? min - from : to > max ? max - to : 0);
  const dx = shift(box.left, box.right, view.left, view.right);
  const dy = shift(box.top, box.bottom, view.top, view.bottom);
  return { left: box.left + dx, right: box.right + dx, top: box.top + dy, bottom: box.bottom + dy };
}

/**
 * Dónde cae: centrada y por encima, o por debajo si arriba no cabe. Con `over`,
 * encima mismo: es el campo que tapa la cifra que se está escribiendo.
 */
export function placeBubble(
  anchor: Box,
  size: { w: number; h: number },
  view: { w: number; h: number },
  where: 'around' | 'over' = 'around',
): { x: number; y: number } {
  const x = (anchor.left + anchor.right - size.w) / 2;
  const above = anchor.top - GAP - size.h;
  const y = where === 'over' ? (anchor.top + anchor.bottom - size.h) / 2 : above >= EDGE ? above : anchor.bottom + GAP;
  const fit = (v: number, room: number) => Math.max(EDGE, Math.min(v, room - EDGE));
  return { x: Math.round(fit(x, view.w - size.w)), y: Math.round(fit(y, view.h - size.h)) };
}
