/**
 * Un control de un valor continuo —perilla o fader—, menos el dibujo: arrastrar,
 * rueda, teclas, valor de fábrica, escribir el número, copiar y pegar, y qué
 * enseña su burbuja. Está aquí para que los dos respondan igual, y sin React ni
 * DOM para poder probarlo (`test/value-control.test.ts`).
 *
 * - Arrastre: `drag-gesture.ts`. Rueda y flechas: un paso; Mayús o Ctrl, fino.
 * - Alt y clic, botón central, doble clic e Inicio: valor de fábrica.
 * - Intro o F2 abren el campo para teclear; empezar a teclear también, pero solo
 *   si se llegó con el teclado: tras usar el ratón, las cifras son notas del
 *   piano del teclado (`state/live-input.ts`).
 */

import type { ParamRef } from '@orbit/core';
import type { BubbleController, BubbleOwner } from '../kit/bubble';
import type { Box } from '../kit/overlay/aim';
import type { DragHandlers, DragPointerEvent, GestureHistory } from './drag-gesture';
import { isFine, type DragRule } from './drag-value';
import { snapValue, stepValue } from './knob-scale';
import { sliderKeyAction, wheelSteps, type SliderSteps } from './slider-keys';
import { copyValue, pastedValue } from './value-clipboard';
import { parseValue, type ValueScale } from './value-parse';

/** Lo que hay que saber de un control, tal como está en este momento. */
export interface ValueControlSpec extends ValueScale {
  /** Valor de fábrica, si tiene. */
  factory?: number;
  /** Cómo se llama. */
  name: string;
  /** El nombre original, si el que se ve es otro: lo dice el globo. */
  tip?: string;
  /** Qué se ve ya junto al control: la burbuja no lo repite. */
  shows: { name: boolean; value: boolean };
  /** Recorrido del arrastre. */
  rule(): DragRule;
  /** Valor que atrae al pasar por él: 0 dB, el centro, el 100 %. */
  magnet?: number;
  /** Al pulsar, dónde queda. Sin esto, donde estaba (el carril del fader sí lo mueve). */
  press?(e: React.PointerEvent, position: number): number;
  steps: SliderSteps;
  onChange(value: number): void;
  /** Al soltar, o tras cada paso suelto. */
  onCommit?: () => void;
  /** Destino automatizable: avisa del «último parámetro tocado». */
  paramRef?: ParamRef;
}

/** Dónde está en la pantalla. */
export interface ValueControlView {
  box(): Box;
  /** La cifra a la vista, para abrir el campo encima; `null` si no hay. */
  field(): Box | null;
  anchor(): Element | null;
  focus(): void;
  /** ¿El nombre no cabe y sale con puntos suspensivos? */
  nameCut(): boolean;
}

export interface ValueControlDeps {
  history: GestureHistory;
  bubble: BubbleController;
  touch(ref: ParamRef): void;
}

export interface ValueKeyEvent {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

export class ValueControl {
  readonly owner: BubbleOwner;
  private readonly grip: DragHandlers<React.PointerEvent & DragPointerEvent>;
  /**
   * Último valor conocido. Mandar el que ya hay dejaría un Deshacer que no hace
   * nada, y dos clics de rueda pueden llegar antes de que React repinte.
   */
  private known = 0;
  private byKeyboard = false;

  constructor(
    private readonly spec: () => ValueControlSpec,
    view: ValueControlView,
    private readonly deps: ValueControlDeps,
  ) {
    const { bubble } = deps;
    this.owner = {
      box: view.box,
      field: view.field,
      anchor: view.anchor,
      focus: view.focus,
      quiet: () => this.spec().shows.value,
      full: () => {
        const s = this.spec();
        return { name: s.tip ?? s.name, text: s.format(this.known) };
      },
      content: (phase) => {
        const s = this.spec();
        const text = s.shows.value ? undefined : s.format(this.known);
        // Moviéndolo ya se sabe qué se ha cogido: solo la cifra.
        const name = phase === 'live' ? undefined : (s.tip ?? (s.shows.name && !view.nameCut() ? undefined : s.name));
        return name || text ? { name, text } : null;
      },
      commit: (typed) => {
        const value = parseValue(typed, this.scale());
        if (value === null) return false;
        this.once(value);
        return true;
      },
    };
    this.grip = {
      rule: () => {
        const s = this.spec();
        return s.magnet === undefined ? s.rule() : { ...s.rule(), magnet: s.toPosition(s.magnet) };
      },
      press: (e) => {
        this.byKeyboard = false;
        bubble.press(this.owner);
        const s = this.spec();
        const at = s.toPosition(this.known);
        const pressed = s.press?.(e, at) ?? at;
        if (pressed !== at) this.emit(s.fromPosition(pressed));
        return pressed;
      },
      move: (position) => {
        const s = this.spec();
        // En el imán, su valor exacto: la ida y vuelta por la curva daba 0,9999999
        // por 1, y soltar en 0 dB dejaba un Deshacer que no cambiaba nada.
        const held = s.magnet !== undefined && position === s.toPosition(s.magnet);
        this.emit(held ? s.magnet! : s.fromPosition(position));
      },
      end: () => {
        bubble.release(this.owner);
        this.spec().onCommit?.();
      },
    };
  }

  /** Para el gesto de arrastre. Alt+clic y el botón central, solo si hay valor de fábrica. */
  get drag(): DragHandlers<React.PointerEvent & DragPointerEvent> {
    return this.spec().factory === undefined ? this.grip : { ...this.grip, factory: () => this.toFactory() };
  }

  /** El valor del último render. */
  sync(value: number): void {
    if (value === this.known) return;
    this.known = value;
    this.deps.bubble.refresh(this.owner);
  }

  /** Pone un valor. El aviso va DESPUÉS: el proyecto ya tiene el nuevo. */
  emit(value: number): void {
    const s = this.spec();
    const next = snapValue(value, s);
    if (next !== this.known) {
      this.known = next;
      s.onChange(next);
      this.deps.bubble.refresh(this.owner);
    }
    if (s.paramRef) this.deps.touch(s.paramRef);
  }

  toFactory(): void {
    const { factory } = this.spec();
    if (factory === undefined) return;
    this.once(factory);
    this.deps.bubble.nudge(this.owner);
  }

  onWheel(e: { deltaX: number; deltaY: number; shiftKey: boolean; ctrlKey: boolean }): void {
    const dir = wheelSteps(e);
    if (dir === 0) return;
    const { steps } = this.spec();
    this.step(dir * (isFine(e) ? steps.alt : steps.step));
  }

  onKeyDown(e: ValueKeyEvent): void {
    const typing = this.byKeyboard && !e.ctrlKey && !e.metaKey && !e.altKey && /^[\d.,+\-\u2212]$/.test(e.key);
    if (typing || e.key === 'Enter' || e.key === 'F2') {
      take(e);
      this.edit(typing ? e.key : undefined);
      return;
    }
    const action = sliderKeyAction(e.key, isFine(e), this.spec().steps);
    if (!action) return;
    take(e);
    if (action.kind === 'delta') {
      this.step(action.amount);
      return;
    }
    const s = this.spec();
    this.emit(action.kind === 'end' ? s.max : (s.factory ?? s.min));
    s.onCommit?.();
    this.deps.bubble.nudge(this.owner);
  }

  onPointerEnter(e: { buttons: number }): void {
    if (e.buttons === 0) this.deps.bubble.enter(this.owner);
  }

  onPointerLeave(): void {
    this.deps.bubble.leave(this.owner);
  }

  /** `visible`: con el teclado. `returning`: vuelve del campo, recién escrito. */
  onFocus(e: { visible: boolean; returning?: boolean }): void {
    this.byKeyboard = e.visible;
    if (e.visible && !e.returning) this.deps.bubble.enter(this.owner);
  }

  onBlur(): void {
    this.byKeyboard = false;
    this.deps.bubble.leave(this.owner);
  }

  /** Abre el campo, con lo tecleado si se empezó así. */
  edit(draft?: string): void {
    this.deps.bubble.edit(this.owner, draft);
  }

  copy(): void {
    copyValue(this.known, this.spec().format(this.known));
  }

  canPaste(): boolean {
    return pastedValue(this.scale()) !== null;
  }

  paste(): void {
    const value = pastedValue(this.scale());
    if (value === null) return;
    this.once(value);
    this.deps.bubble.nudge(this.owner);
  }

  /** El control desaparece. */
  dispose(): void {
    this.deps.bubble.drop(this.owner);
  }

  private step(amount: number): void {
    const s = this.spec();
    this.emit(stepValue(this.known, amount, s));
    s.onCommit?.();
    this.deps.bubble.nudge(this.owner);
  }

  /** Un cambio suelto: su propio paso de Deshacer, sin fundirse con el arrastre de antes. */
  private once(value: number): void {
    this.deps.history.beginGesture();
    this.emit(value);
    this.deps.history.endGesture();
    this.spec().onCommit?.();
  }

  private scale(): ValueScale {
    return { ...this.spec(), value: this.known };
  }
}

/** La tecla es del control: que no la use también el editor de debajo. */
function take(e: ValueKeyEvent): void {
  e.preventDefault();
  e.stopPropagation();
}
