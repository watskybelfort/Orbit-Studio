/**
 * Lo que hacen la perilla y el fader, sin dibujarlos: teclas, rueda, valor de
 * fábrica, escribir el número, copiar y pegar, y qué enseña su burbuja.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatDb, formatPan, formatUnit, setLocale } from '@orbit/core';
import { BubbleController } from '../src/kit/bubble';
import { DragGesture, type DragPointerEvent } from '../src/widgets/drag-gesture';
import { fromPosition, toPosition } from '../src/widgets/knob-scale';
import { KNOB_STEPS } from '../src/widgets/slider-keys';
import { ValueControl, type ValueControlSpec, type ValueKeyEvent } from '../src/widgets/value-control';

const NBSP = '\u00a0';
const MINUS = '\u2212';

interface Rig {
  control: ValueControl;
  bubble: BubbleController;
  /** El valor del proyecto. */
  value(): number;
  sent: number[];
  log: string[];
  key(key: string, over?: Partial<ValueKeyEvent>): { stopped: boolean };
}

/** Un control montado: lo que manda vuelve como valor, igual que en la app. */
function rig(over: Partial<ValueControlSpec> = {}, view: { nameCut?: boolean } = {}): Rig {
  const sent: number[] = [];
  const log: string[] = [];
  const min = over.min ?? -1;
  const max = over.max ?? 1;
  let spec: ValueControlSpec;
  const bubble = new BubbleController();
  const control = new ValueControl(
    () => spec,
    {
      box: () => ({ left: 0, top: 0, right: 22, bottom: 22 }),
      field: () => null,
      anchor: () => null,
      focus: () => void log.push('foco'),
      nameCut: () => view.nameCut === true,
    },
    {
      history: {
        beginGesture: () => void log.push('abre'),
        endGesture: () => void log.push('cierra'),
      },
      bubble,
      touch: () => void log.push('toca'),
    },
  );
  spec = {
    value: 0,
    min,
    max,
    factory: 0,
    toPosition: (v) => toPosition(v, min, max, 'lin'),
    fromPosition: (t) => fromPosition(t, min, max, 'lin'),
    format: formatPan,
    name: 'Pan',
    shows: { name: false, value: false },
    rule: () => ({ travel: 200 }),
    steps: KNOB_STEPS,
    onChange: (v) => {
      sent.push(v);
      spec = { ...spec, value: v };
      control.sync(v);
    },
    ...over,
  };
  control.sync(spec.value);
  return {
    control,
    bubble,
    value: () => spec.value,
    sent,
    log,
    key: (key, e = {}) => {
      let stopped = false;
      control.onKeyDown({
        key,
        shiftKey: false,
        ctrlKey: false,
        altKey: false,
        metaKey: false,
        preventDefault: () => undefined,
        stopPropagation: () => {
          stopped = true;
        },
        ...e,
      });
      return { stopped };
    },
  };
}

const wheel = (deltaY: number, over = {}) => ({ deltaX: 0, deltaY, shiftKey: false, ctrlKey: false, ...over });

beforeEach(() => {
  vi.useFakeTimers();
  setLocale('es');
});
afterEach(() => vi.useRealTimers());

describe('valor de fábrica con el ratón', () => {
  /** Pulsa y suelta sin mover, como llega del navegador. */
  const click = (r: Rig, over: Partial<DragPointerEvent>) => {
    const el = { focus: () => undefined, setPointerCapture: () => undefined, ownerDocument: null };
    const e = {
      button: 0, altKey: false, shiftKey: false, ctrlKey: false, pointerId: 1, pointerType: 'mouse',
      clientY: 0, movementX: 0, movementY: 0, currentTarget: el, preventDefault: () => undefined, ...over,
    } as unknown as React.PointerEvent & DragPointerEvent;
    const history = { beginGesture: () => void r.log.push('abre'), endGesture: () => void r.log.push('cierra') };
    const gesture = new DragGesture(history, () => r.control.drag);
    gesture.onPointerDown(e);
    gesture.onPointerUp(e);
  };

  it('Alt+clic y el botón central, en un solo paso de Deshacer', () => {
    for (const how of [{ altKey: true }, { button: 1 }]) {
      const r = rig({ value: 0.4, factory: 0.1 });
      click(r, how);
      expect(r.value(), JSON.stringify(how)).toBe(0.1);
      expect(r.log.filter((l) => l === 'abre' || l === 'cierra')).toEqual(['abre', 'cierra']);
    }
  });

  it('el que no tiene de fábrica se agarra también con Alt', () => {
    const r = rig({ value: 0.4, factory: undefined });
    click(r, { altKey: true });
    expect(r.value()).toBe(0.4);
    expect(r.log.filter((l) => l === 'abre' || l === 'cierra')).toEqual(['abre', 'cierra']);
  });
});

describe('teclas y rueda', () => {
  it('flechas, RePág, Inicio (de fábrica) y Fin; y la tecla no llega al editor de debajo', () => {
    const r = rig({ factory: 0.2 });
    expect(r.key('ArrowUp').stopped).toBe(true);
    expect(r.value()).toBeCloseTo(0.06, 9);
    r.key('ArrowDown', { shiftKey: true });
    expect(r.value()).toBeCloseTo(0.05, 9);
    r.key('PageUp');
    expect(r.value()).toBeCloseTo(0.25, 9);
    r.key('End');
    expect(r.value()).toBe(1);
    r.key('Home');
    expect(r.value()).toBe(0.2);
  });

  it('una tecla que no es suya sigue su camino', () => {
    const r = rig();
    expect(r.key('q').stopped).toBe(false);
    expect(r.key(' ').stopped).toBe(false);
    expect(r.sent).toEqual([]);
  });

  it('lo que se cuenta va de uno en uno, también con el paso fino', () => {
    const r = rig({ min: -24, max: 24, step: 1, format: (v) => formatUnit(v, 'st', 0, { signed: true }) });
    r.key('ArrowUp', { shiftKey: true });
    expect(r.value()).toBe(1);
    r.control.onWheel(wheel(-100));
    expect(r.value()).toBe(2);
    r.control.onWheel(wheel(100, { shiftKey: true }));
    expect(r.value()).toBe(1);
  });

  it('dos clics de rueda antes de que React repinte son dos pasos', () => {
    const r = rig({ onChange: () => undefined });
    const got: number[] = [];
    const spy = rig({ onChange: (v) => void got.push(v) });
    spy.control.onWheel(wheel(-100));
    spy.control.onWheel(wheel(-100));
    expect(got).toHaveLength(2);
    expect(got[1]).toBeCloseTo(0.12, 9);
    expect(r.sent).toEqual([]);
  });

  it('en el tope no manda nada: sería un Deshacer que no hace nada', () => {
    const r = rig({ value: 1 });
    r.control.onWheel(wheel(-100));
    expect(r.sent).toEqual([]);
  });

  it('cada paso enseña la cifra', () => {
    const r = rig();
    r.control.onWheel(wheel(-100));
    expect(r.bubble.snapshot()).toMatchObject({ phase: 'live', owner: r.control.owner });
    // Solo la cifra: moviéndolo ya se sabe qué se ha cogido.
    expect(r.control.owner.content('live')).toEqual({ name: undefined, text: '6R' });
  });
});

describe('la burbuja', () => {
  it('en reposo dice el nombre y la cifra', () => {
    const r = rig();
    r.control.onPointerEnter({ buttons: 0 });
    vi.advanceTimersByTime(500);
    expect(r.bubble.snapshot().phase).toBe('rest');
    expect(r.control.owner.content('rest')).toEqual({ name: 'Pan', text: 'C' });
    r.control.onPointerLeave();
    expect(r.bubble.snapshot().phase).toBe('closed');
  });

  it('pasar por encima arrastrando otra cosa no la pide', () => {
    const r = rig();
    r.control.onPointerEnter({ buttons: 1 });
    vi.advanceTimersByTime(1000);
    expect(r.bubble.snapshot().phase).toBe('closed');
  });

  it('no repite lo que ya se ve; en reposo dice el nombre original o el que no cabe', () => {
    const both = { shows: { name: true, value: true } };
    expect(rig(both).control.owner.content('rest')).toBeNull();
    expect(rig({ ...both, tip: 'Umbral (Thresh)' }).control.owner.content('rest')).toEqual({ name: 'Umbral (Thresh)', text: undefined });
    expect(rig(both, { nameCut: true }).control.owner.content('rest')).toEqual({ name: 'Pan', text: undefined });
    const named = rig({ shows: { name: true, value: false }, tip: 'Umbral (Thresh)' });
    expect(named.control.owner.content('live')).toEqual({ name: undefined, text: 'C' });
  });

  it('con la cifra debajo, al arrastrar no sale', () => {
    const r = rig({ shows: { name: true, value: true } });
    r.control.drag.press({} as never);
    expect(r.bubble.snapshot().phase).toBe('closed');
  });
});

describe('el arrastre', () => {
  it('la enseña al pulsar y la despide al soltar', () => {
    const r = rig();
    expect(r.control.drag.press({} as never)).toBe(0.5);
    expect(r.bubble.snapshot().phase).toBe('live');
    r.control.drag.move(0.75);
    expect(r.value()).toBe(0.5);
    r.control.drag.end!();
    vi.advanceTimersByTime(600);
    expect(r.bubble.snapshot().phase).toBe('closed');
  });

  it('pulsar donde estaba no manda nada; pulsar en otro sitio (el carril del fader), sí', () => {
    const still = rig({ value: 0.3, press: (_e, position) => position });
    still.control.drag.press({} as never);
    expect(still.sent).toEqual([]);
    const track = rig({ value: 0.3, press: () => 1 });
    expect(track.control.drag.press({} as never)).toBe(1);
    expect(track.sent).toEqual([1]);
  });

  it('el imán deja el valor exacto, aunque la curva no lo devuelva al bit', () => {
    // La del fader: 0 dB → posición → 0,9999999999999998.
    const curve = { min: 0, max: 2, toPosition: (v: number) => (v / 2) ** (1 / 1.8), fromPosition: (t: number) => t ** 1.8 * 2 };
    const r = rig({ ...curve, value: 1, magnet: 1 });
    const at = r.control.drag.press({} as never);
    expect(r.control.drag.rule().magnet).toBe(at);
    r.control.drag.move(at);
    expect(r.sent).toEqual([]);
    r.control.drag.move(at + 0.1);
    r.control.drag.move(at);
    expect(r.value()).toBe(1);
  });

  it('lo que va a saltos solo manda al cambiar de uno a otro', () => {
    const r = rig({ min: -2, max: 2, step: 1 });
    r.control.drag.press({} as never);
    for (let p = 0.5; p <= 0.75; p += 0.01) r.control.drag.move(p);
    expect(r.sent).toEqual([1]);
  });

  it('el valor de fábrica también se ve, y es un solo paso de Deshacer', () => {
    const r = rig({ value: 0.4 });
    r.control.toFactory();
    expect(r.value()).toBe(0);
    expect(r.log).toEqual(['abre', 'cierra']);
    expect(r.bubble.snapshot().phase).toBe('live');
  });

  it('avisa del parámetro tocado aunque el valor no cambie', () => {
    const r = rig({ paramRef: { kind: 'mixer', trackIndex: 1, param: 'pan' } });
    r.control.drag.press({} as never);
    r.control.drag.move(0.5);
    expect(r.sent).toEqual([]);
    expect(r.log).toEqual(['toca']);
  });
});

describe('escribir el número', () => {
  it('Intro y F2 abren el campo siempre', () => {
    for (const key of ['Enter', 'F2']) {
      const r = rig();
      expect(r.key(key).stopped).toBe(true);
      expect(r.bubble.snapshot()).toMatchObject({ phase: 'editing', owner: r.control.owner, draft: undefined });
    }
  });

  it('empezar a teclear lo abre solo si se llegó con el teclado: tras el ratón, las cifras son notas del piano', () => {
    const r = rig();
    r.control.onFocus({ visible: false });
    expect(r.key('5').stopped).toBe(false);
    expect(r.bubble.snapshot().phase).toBe('closed');
    r.control.onFocus({ visible: true });
    expect(r.key('5').stopped).toBe(true);
    expect(r.bubble.snapshot()).toMatchObject({ phase: 'editing', draft: '5' });
  });

  it('un atajo con Ctrl no es teclear', () => {
    const r = rig();
    r.control.onFocus({ visible: true });
    expect(r.key('1', { ctrlKey: true }).stopped).toBe(false);
  });

  it('pulsar con el ratón quita esa licencia', () => {
    const r = rig();
    r.control.onFocus({ visible: true });
    r.control.drag.press({} as never);
    r.control.drag.end!();
    expect(r.key('5').stopped).toBe(false);
  });

  it('lo escrito se aplica en un solo paso; lo que no se entiende, no', () => {
    const r = rig({ min: -60, max: 12, format: (v) => formatDb(v), factory: 0 });
    expect(r.control.owner.commit(`-18`)).toBe(true);
    expect(r.value()).toBeCloseTo(-18, 6);
    expect(r.log).toEqual(['abre', 'cierra']);
    expect(r.control.owner.commit('hola')).toBe(false);
    expect(r.value()).toBeCloseTo(-18, 6);
    expect(r.control.owner.full()).toEqual({ name: 'Pan', text: `${MINUS}18,0${NBSP}dB` });
  });

  it('al volver el foco del campo, el globo no salta otra vez', () => {
    const r = rig();
    r.control.owner.focus();
    expect(r.log).toEqual(['foco']);
    const back = rig();
    back.control.onFocus({ visible: true, returning: true });
    vi.advanceTimersByTime(1000);
    expect(back.bubble.snapshot().phase).toBe('closed');
    // Pero la licencia de teclear, sí: se está con el teclado.
    expect(back.key('7').stopped).toBe(true);
  });
});

describe('copiar y pegar un valor', () => {
  it('entre dos iguales, el valor exacto y no el que se lee', () => {
    const from = rig({ value: 1 / 3 });
    const to = rig();
    from.control.copy();
    expect(to.control.canPaste()).toBe(true);
    to.control.paste();
    expect(to.value()).toBe(1 / 3);
  });

  it('a otro que mide lo mismo con otros topes, lo que se lee; a otra unidad, no', () => {
    const db = (min: number, max: number, value = min) => rig({ min, max, value, format: (v) => formatDb(v), factory: undefined });
    const from = db(-60, 0, -18);
    from.control.copy();
    const to = db(-24, 24, 0);
    to.control.paste();
    expect(to.value()).toBeCloseTo(-18, 6);
    const pan = rig();
    expect(pan.control.canPaste()).toBe(false);
    pan.control.paste();
    expect(pan.sent).toEqual([]);
  });
});
