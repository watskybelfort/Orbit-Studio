/**
 * El gesto entero —pulsar, mover, soltar— que comparten perilla, fader y
 * número, con eventos de mentira y sin DOM: qué emite, cuándo abre y cierra el
 * paso de Deshacer y con qué botones arrastra.
 */

import { describe, expect, it } from 'vitest';
import { DragGesture, type DragElement, type DragPointerEvent } from '../src/widgets/drag-gesture';
import { KNOB_TRAVEL } from '../src/widgets/drag-value';

interface Probe {
  gesture: DragGesture;
  /** Lo que emitió, en orden. */
  out: number[];
  /** Pasos de Deshacer abiertos y cerrados. */
  log: string[];
  event: (over?: Partial<DragPointerEvent>) => DragPointerEvent;
  captured: number[];
}

/** Una perilla de 0 a 1 que empieza en 0,5. */
function knob(over: { factory?: boolean; ringed?: boolean; axis?: 'x' } = {}): Probe {
  const out: number[] = [];
  const log: string[] = [];
  const captured: number[] = [];
  let position = 0.5;
  const el: DragElement = {
    setPointerCapture: (id: number) => void captured.push(id),
    focus: () => void log.push('foco'),
    blur: () => void log.push('suelta el foco'),
    matches: (selector) => over.ringed === true && selector === ':focus-visible',
  };
  const gesture = new DragGesture(
    {
      beginGesture: () => void log.push('abre'),
      endGesture: () => void log.push('cierra'),
    },
    () => ({
      rule: () => ({ travel: KNOB_TRAVEL, axis: over.axis }),
      press: () => position,
      move: (next) => {
        position = next;
        out.push(next);
      },
      factory: over.factory === false ? undefined : () => void log.push('fábrica'),
      end: () => void log.push('fin'),
    }),
  );
  return {
    gesture,
    out,
    log,
    captured,
    event: (e = {}) => ({
      button: 0,
      pointerId: 1,
      pointerType: 'mouse',
      clientX: 100,
      clientY: 100,
      movementX: 0,
      movementY: 0,
      shiftKey: false,
      ctrlKey: false,
      altKey: false,
      currentTarget: el,
      preventDefault: () => undefined,
      ...e,
    }),
  };
}

describe('un arrastre', () => {
  it('quita el anillo que dejó el teclado: con el foco ya puesto, volver a darlo no basta', () => {
    const k = knob({ ringed: true });
    k.gesture.onPointerDown(k.event());
    expect(k.log).toEqual(['suelta el foco', 'foco', 'abre']);
  });

  it('captura el puntero, abre un paso de Deshacer y lo cierra una sola vez', () => {
    const k = knob();
    k.gesture.onPointerDown(k.event());
    k.gesture.onPointerMove(k.event({ clientY: 80 }));
    k.gesture.onPointerMove(k.event({ clientY: 60 }));
    k.gesture.onPointerUp(k.event({ clientY: 60 }));
    // El navegador suelta la captura después: no puede cerrarlo dos veces.
    k.gesture.onLostPointerCapture(k.event({ clientY: 60 }));
    expect(k.captured).toEqual([1]);
    expect(k.log).toEqual(['foco', 'abre', 'cierra', 'fin']);
    expect(k.out.map((v) => Math.round(v * 1000) / 1000)).toEqual([0.6, 0.7]);
  });

  it('pulsar y soltar sin mover no cambia nada', () => {
    const k = knob();
    k.gesture.onPointerDown(k.event());
    k.gesture.onPointerUp(k.event());
    expect(k.out).toEqual([]);
  });

  it('Mayús y Ctrl afinan sin saltos en mitad del gesto', () => {
    const k = knob();
    k.gesture.onPointerDown(k.event());
    k.gesture.onPointerMove(k.event({ clientY: 80 }));
    k.gesture.onPointerMove(k.event({ clientY: 79, shiftKey: true }));
    k.gesture.onPointerMove(k.event({ clientY: 78, ctrlKey: true }));
    k.gesture.onPointerMove(k.event({ clientY: 77 }));
    const steps = k.out.map((v, i) => v - (k.out[i - 1] ?? 0.5));
    expect(steps[0]).toBeCloseTo(0.1, 9);
    expect(steps[1]).toBeCloseTo(1 / 1200, 9);
    expect(steps[2]).toBeCloseTo(1 / 1200, 9);
    expect(steps[3]).toBeCloseTo(1 / 200, 9);
  });

  it('si el sistema se lleva el puntero, el gesto se cierra y no queda pegado', () => {
    const k = knob();
    k.gesture.onPointerDown(k.event());
    k.gesture.onPointerCancel(k.event());
    k.gesture.onPointerMove(k.event({ clientY: 0 }));
    expect(k.log).toEqual(['foco', 'abre', 'cierra', 'fin']);
    expect(k.out).toEqual([]);
  });

  it('un segundo dedo no mueve lo que ya lleva el primero', () => {
    const k = knob();
    k.gesture.onPointerDown(k.event({ pointerType: 'touch', pointerId: 1 }));
    k.gesture.onPointerMove(k.event({ pointerType: 'touch', pointerId: 2, clientY: 0 }));
    k.gesture.onPointerUp(k.event({ pointerType: 'touch', pointerId: 2 }));
    expect(k.out).toEqual([]);
    expect(k.gesture.active).toBe(true);
  });

  it('desmontar el control a mitad cierra el paso de Deshacer', () => {
    const k = knob();
    k.gesture.onPointerDown(k.event());
    k.gesture.dispose();
    expect(k.log).toEqual(['foco', 'abre', 'cierra']);
    expect(k.gesture.active).toBe(false);
  });
});

/** Un documento que concede (o niega) el bloqueo del puntero cuando se le dice. */
function lockable(k: Probe) {
  const listeners = new Set<() => void>();
  const doc = {
    pointerLockElement: null as unknown,
    exits: 0,
    exitPointerLock() {
      this.exits++;
      this.pointerLockElement = null;
      for (const l of [...listeners]) l();
    },
    addEventListener: (_: string, l: () => void) => void listeners.add(l),
    removeEventListener: (_: string, l: () => void) => void listeners.delete(l),
    defaultView: { innerWidth: 1600, innerHeight: 900 },
  };
  let settle: { grant: () => void; deny: () => void } | null = null;
  let asked = 0;
  const el = k.event().currentTarget as DragElement;
  Object.assign(el, {
    ownerDocument: doc,
    requestPointerLock: () => {
      asked++;
      return new Promise<void>((resolve, reject) => {
        settle = {
          grant: () => {
            doc.pointerLockElement = el;
            for (const l of [...listeners]) l();
            resolve();
          },
          deny: () => reject(new Error('no')),
        };
      });
    },
  });
  return {
    doc,
    asked: () => asked,
    grant: async () => {
      settle!.grant();
      await Promise.resolve();
    },
    deny: async () => {
      settle!.deny();
      await Promise.resolve();
      await Promise.resolve();
    },
    /** El sistema se lo quita: Esc, otra ventana. */
    lose: () => {
      doc.pointerLockElement = null;
      for (const l of [...listeners]) l();
    },
    listening: () => listeners.size,
  };
}

const rounded = (values: number[]) => values.map((v) => Math.round(v * 1000) / 1000);

describe('el puntero se queda quieto al arrastrar (92 §11.5)', () => {
  it('se esconde al moverse, no al pulsar, y vuelve al soltar', async () => {
    const k = knob();
    const lock = lockable(k);
    k.gesture.onPointerDown(k.event());
    k.gesture.onPointerMove(k.event({ clientY: 99 }));
    expect(lock.asked()).toBe(0);
    k.gesture.onPointerMove(k.event({ clientY: 90 }));
    expect(lock.asked()).toBe(1);
    await lock.grant();
    // Escondido, `clientY` ya no cambia: cuenta lo que se mueve la mano.
    k.gesture.onPointerMove(k.event({ clientY: 90, movementY: -20 }));
    k.gesture.onPointerMove(k.event({ clientY: 90, movementY: 10 }));
    expect(rounded(k.out)).toEqual([0.505, 0.55, 0.65, 0.6]);
    k.gesture.onPointerUp(k.event({ clientY: 90 }));
    expect(lock.doc.pointerLockElement).toBeNull();
    expect(k.log).toEqual(['foco', 'abre', 'cierra', 'fin']);
    expect(lock.listening()).toBe(0);
  });

  it('un clic sin mover no lo pide', () => {
    const k = knob();
    const lock = lockable(k);
    k.gesture.onPointerDown(k.event());
    k.gesture.onPointerUp(k.event());
    expect(lock.asked()).toBe(0);
  });

  it('con el dedo o el lápiz, nunca', () => {
    for (const pointerType of ['touch', 'pen']) {
      const k = knob();
      const lock = lockable(k);
      k.gesture.onPointerDown(k.event({ pointerType }));
      k.gesture.onPointerMove(k.event({ pointerType, clientY: 40 }));
      expect(lock.asked(), pointerType).toBe(0);
      expect(rounded(k.out)).toEqual([0.8]);
    }
  });

  it('mientras se concede se sigue moviendo, y perder la captura entonces no lo corta', async () => {
    const k = knob();
    const lock = lockable(k);
    k.gesture.onPointerDown(k.event());
    k.gesture.onPointerMove(k.event({ clientY: 90 }));
    k.gesture.onPointerMove(k.event({ clientY: 80 }));
    // Chromium suelta la captura al bloquear el puntero.
    k.gesture.onLostPointerCapture(k.event({ clientY: 80 }));
    await lock.grant();
    k.gesture.onPointerMove(k.event({ clientY: 80, movementY: -20 }));
    expect(rounded(k.out)).toEqual([0.55, 0.6, 0.7]);
    expect(k.gesture.active).toBe(true);
  });

  it('si se niega, el arrastre sigue igual con el puntero a la vista', async () => {
    const k = knob();
    const lock = lockable(k);
    k.gesture.onPointerDown(k.event());
    k.gesture.onPointerMove(k.event({ clientY: 90 }));
    await lock.deny();
    k.gesture.onPointerMove(k.event({ clientY: 80, movementY: -10 }));
    k.gesture.onPointerMove(k.event({ clientY: 70, movementY: -10 }));
    expect(rounded(k.out)).toEqual([0.55, 0.6, 0.65]);
    expect(lock.asked()).toBe(1);
    k.gesture.onLostPointerCapture(k.event());
    expect(k.gesture.active).toBe(false);
    // Una negativa es de una vez: el próximo arrastre lo vuelve a pedir.
    k.gesture.onPointerDown(k.event());
    k.gesture.onPointerMove(k.event({ clientY: 90 }));
    expect(lock.asked()).toBe(2);
  });

  it('concedido cuando ya se había soltado: se devuelve en el acto', async () => {
    const k = knob();
    const lock = lockable(k);
    k.gesture.onPointerDown(k.event());
    k.gesture.onPointerMove(k.event({ clientY: 90 }));
    k.gesture.onPointerUp(k.event({ clientY: 90 }));
    await lock.grant();
    expect(lock.doc.pointerLockElement).toBeNull();
    expect(k.log).toEqual(['foco', 'abre', 'cierra', 'fin']);
  });

  it('si el sistema lo suelta a mitad (Esc, otra ventana), el gesto se cierra', async () => {
    const k = knob();
    const lock = lockable(k);
    k.gesture.onPointerDown(k.event());
    k.gesture.onPointerMove(k.event({ clientY: 90 }));
    await lock.grant();
    lock.lose();
    expect(k.gesture.active).toBe(false);
    expect(k.log).toEqual(['foco', 'abre', 'cierra', 'fin']);
  });

  it('el control desaparece a mitad: el puntero vuelve', async () => {
    const k = knob();
    const lock = lockable(k);
    k.gesture.onPointerDown(k.event());
    k.gesture.onPointerMove(k.event({ clientY: 90 }));
    await lock.grant();
    k.gesture.dispose();
    expect(lock.doc.pointerLockElement).toBeNull();
    expect(lock.listening()).toBe(0);
  });

  it('una tableta que se hace pasar por ratón da un salto imposible: se ignora y no se vuelve a pedir', async () => {
    const k = knob();
    const lock = lockable(k);
    k.gesture.onPointerDown(k.event());
    k.gesture.onPointerMove(k.event({ clientY: 90 }));
    await lock.grant();
    k.gesture.onPointerMove(k.event({ clientY: 90, movementY: 430 }));
    expect(lock.doc.pointerLockElement).toBeNull();
    expect(rounded(k.out)).toEqual([0.55, 0.55]);
    // El arrastre sigue con el puntero a la vista, desde donde haya quedado.
    k.gesture.onPointerMove(k.event({ clientY: 300 }));
    k.gesture.onPointerMove(k.event({ clientY: 280 }));
    expect(rounded(k.out).slice(2)).toEqual([0.55, 0.65]);
    k.gesture.onPointerUp(k.event({ clientY: 280 }));
    k.gesture.onPointerDown(k.event());
    k.gesture.onPointerMove(k.event({ clientY: 60 }));
    expect(lock.asked()).toBe(1);
  });
});

describe('de lado: el deslizador', () => {
  it('a la derecha sube y a la izquierda baja; el alto no cuenta', () => {
    const k = knob({ axis: 'x' });
    k.gesture.onPointerDown(k.event());
    k.gesture.onPointerMove(k.event({ clientX: 120, clientY: 300 }));
    k.gesture.onPointerMove(k.event({ clientX: 80, clientY: 10 }));
    expect(rounded(k.out)).toEqual([0.6, 0.4]);
  });

  it('con Mayús va fino, sin salto al pulsarla', () => {
    const k = knob({ axis: 'x' });
    k.gesture.onPointerDown(k.event());
    k.gesture.onPointerMove(k.event({ clientX: 120 }));
    k.gesture.onPointerMove(k.event({ clientX: 132, shiftKey: true }));
    expect(rounded(k.out)).toEqual([0.6, 0.61]);
  });

  it('el puntero se queda a la vista: el pomo va debajo de él', () => {
    const k = knob({ axis: 'x' });
    const lock = lockable(k);
    k.gesture.onPointerDown(k.event());
    k.gesture.onPointerMove(k.event({ clientX: 160 }));
    expect(lock.asked()).toBe(0);
  });
});

describe('con qué botón', () => {
  it('el derecho es del menú: no arrastra ni abre gesto (03-H14)', () => {
    const k = knob();
    k.gesture.onPointerDown(k.event({ button: 2 }));
    k.gesture.onPointerMove(k.event({ clientY: 20 }));
    expect(k.out).toEqual([]);
    expect(k.log).toEqual([]);
  });

  it('Alt y clic, y el botón central, vuelven al valor de fábrica sin arrastrar', () => {
    for (const how of [{ altKey: true }, { button: 1 }]) {
      const k = knob();
      k.gesture.onPointerDown(k.event(how));
      k.gesture.onPointerMove(k.event({ ...how, clientY: 20 }));
      expect(k.log).toEqual(['fábrica']);
      expect(k.out).toEqual([]);
    }
  });

  it('sin valor de fábrica, Alt y clic arrastra como siempre y el central no hace nada', () => {
    const alt = knob({ factory: false });
    alt.gesture.onPointerDown(alt.event({ altKey: true }));
    alt.gesture.onPointerMove(alt.event({ altKey: true, clientY: 80 }));
    expect(alt.out).toHaveLength(1);
    const middle = knob({ factory: false });
    middle.gesture.onPointerDown(middle.event({ button: 1 }));
    expect(middle.gesture.active).toBe(false);
  });
});
