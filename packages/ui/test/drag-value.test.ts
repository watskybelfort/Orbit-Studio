/**
 * El arrastre de perilla, fader y número, medido: qué valor hay antes y qué
 * valor queda después (IOS-01, IOS-02 = PLG-05, imán de 92 §11.6).
 *
 * Aquí se ejecuta la cuenta de verdad, la misma que llaman los widgets. El test
 * que había leía el texto de `Fader.tsx` y pasaba con el fallo delante: la línea
 * que lo anulaba vivía en el CSS.
 */

import { describe, expect, it } from 'vitest';
import {
  beginDrag,
  dragBy,
  dragPosition,
  faderPress,
  FINE_FACTOR,
  isFactoryClick,
  isFine,
  KNOB_TRAVEL,
  thumbHit,
  type DragRule,
  type DragState,
} from '../src/widgets/drag-value';
import { gainToPos, posToGain } from '../src/widgets/Fader';

/** Un gesto entero: tramos de píxeles hacia arriba, cada uno en fino o no. */
function gesture(start: number, rule: DragRule, moves: [px: number, fine?: boolean][]): { state: DragState; at: number[] } {
  let state = beginDrag(start, rule);
  const at: number[] = [];
  for (const [px, fine = false] of moves) {
    state = dragBy(state, px, fine, rule);
    at.push(dragPosition(state, fine, rule));
  }
  return { state, at };
}

/** Pan de una perilla (-1..1) desde su posición 0..1, y al revés. */
const pan = (position: number): number => position * 2 - 1;
const panRule: DragRule = { travel: KNOB_TRAVEL, magnet: 0.5 };

describe('Mayús a mitad de arrastre (IOS-01)', () => {
  it('60 px, Mayús y 1 px: el pan va de 0,600 a 0,602, no a 0,102', () => {
    const { at } = gesture(0.5, panRule, [[60], [1, true]]);
    expect(pan(at[0]!)).toBeCloseTo(0.6, 3);
    expect(Math.abs(pan(at[1]!) - 0.602)).toBeLessThanOrEqual(0.001);
  });

  it('soltar Mayús tampoco salta: 1 px más vale lo que siempre vale 1 px', () => {
    const { at } = gesture(0.5, panRule, [[60], [1, true], [1]]);
    expect(pan(at[2]!) - pan(at[1]!)).toBeCloseTo(0.01, 5);
  });

  it('da igual en cuántos eventos llegue el mismo recorrido', () => {
    const whole = gesture(0.2, { travel: KNOB_TRAVEL }, [[37]]).at[0]!;
    const pieces = gesture(0.2, { travel: KNOB_TRAVEL }, Array.from({ length: 37 }, () => [1] as [number])).at.at(-1)!;
    expect(pieces).toBeCloseTo(whole, 9);
  });

  it('fino es más lento, no otra escala', () => {
    const coarse = gesture(0.2, { travel: KNOB_TRAVEL }, [[12]]).at[0]! - 0.2;
    const fine = gesture(0.2, { travel: KNOB_TRAVEL }, [[12, true]]).at[0]! - 0.2;
    expect(coarse / fine).toBeCloseTo(FINE_FACTOR, 6);
  });

  it('Ctrl afina igual que Mayús (el gesto de FL)', () => {
    expect(isFine({ shiftKey: true, ctrlKey: false })).toBe(true);
    expect(isFine({ shiftKey: false, ctrlKey: true })).toBe(true);
    expect(isFine({ shiftKey: false, ctrlKey: false })).toBe(false);
  });
});

describe('topes', () => {
  it('pasarse del máximo no deja un tramo muerto al volver', () => {
    const { at } = gesture(0.9, { travel: 100 }, [[50], [-10]]);
    expect(at[0]).toBe(1);
    expect(at[1]).toBeCloseTo(0.9, 9);
  });

  it('con el pulgar pegado al dedo, lo que se pasa hay que desandarlo', () => {
    const { at } = gesture(0.9, { travel: 100, follow: true }, [[50], [-10], [-35]]);
    expect(at[0]).toBe(1);
    expect(at[1]).toBe(1);
    expect(at[2]).toBeCloseTo(0.95, 9);
  });
});

describe('valor de fábrica con un clic, como en FL', () => {
  it('Alt y clic, o el botón central; el clic normal arrastra y el derecho abre su menú', () => {
    expect(isFactoryClick({ button: 0, altKey: true })).toBe(true);
    expect(isFactoryClick({ button: 1, altKey: false })).toBe(true);
    expect(isFactoryClick({ button: 0, altKey: false })).toBe(false);
    expect(isFactoryClick({ button: 2, altKey: true })).toBe(false);
  });
});

describe('el fader no salta al agarrarlo (IOS-02 = PLG-05)', () => {
  // Las dos medidas del pulgar: 14 px en Clásico y 16 en Suave.
  for (const thumb of [14, 16]) {
    for (const height of [140, 160]) {
      it(`pulgar de ${thumb} px en un carril de ${height}: pulsar y soltar en cualquier punto deja 0,00 dB`, () => {
        const before = 1; // 0 dB
        const position = gainToPos(before);
        const top = (1 - position) * height - thumb / 2;
        for (let y = top; y <= top + thumb; y += 1) {
          const press = faderPress(y, { position, height, thumb });
          expect(press.grabbed, `a ${y - top} px del borde de arriba`).toBe(true);
          expect(20 * Math.log10(posToGain(press.position))).toBeCloseTo(0, 9);
        }
      });
    }
  }

  it('agarrado por el borde, 10 px hacia arriba son 10 px de carril, ni uno más', () => {
    const rule: DragRule = { travel: 160 };
    const position = gainToPos(0.5);
    const press = faderPress((1 - position) * 160 - 7, { position, height: 160, thumb: 14 });
    const { at } = gesture(press.position, rule, [[10]]);
    expect(at[0]).toBeCloseTo(position + 10 / 160, 9);
  });

  it('en el carril, lejos del pulgar, sí va a donde se pulsa', () => {
    const press = faderPress(20, { position: gainToPos(1), height: 160, thumb: 14 });
    expect(press.grabbed).toBe(false);
    expect(press.position).toBeCloseTo(1 - 20 / 160, 9);
  });

  it('el pulgar se agarra con 4 px de margen, y arriba y abajo del todo también', () => {
    expect(thumbHit(80 - 7 - 4, 0.5, 160, 14)).toBe(true);
    expect(thumbHit(80 - 7 - 5, 0.5, 160, 14)).toBe(false);
    expect(thumbHit(-7, 1, 160, 14)).toBe(true);
    expect(thumbHit(160 + 7, 0, 160, 14)).toBe(true);
  });
});

describe('imán al neutro (92 §11.6)', () => {
  it('a 3 px o menos del centro se queda en el centro; más lejos, no', () => {
    // 20 px a la derecha del centro; vuelve a 4, a 3, a 1 y a −2 px de él.
    const { at } = gesture(0.6, panRule, [[-16], [-1], [-2], [-3], [-2]]);
    expect(pan(at[0]!)).toBeCloseTo(0.04, 9);
    expect(at.slice(1, 4)).toEqual([0.5, 0.5, 0.5]);
    expect(pan(at[4]!)).toBeCloseTo(-0.04, 9);
  });

  it('Mayús lo salta: en fino se puede dejar a 0,3 dB', () => {
    const { at } = gesture(0.6, panRule, [[-20 * FINE_FACTOR + 6, true]]);
    expect(pan(at[0]!)).toBeCloseTo(0.01, 9);
  });

  it('soltar Mayús dentro de su zona no se traga lo que acabas de afinar', () => {
    const { at } = gesture(0.6, panRule, [[-20 * FINE_FACTOR + 6, true], [1]]);
    expect(pan(at[1]!)).toBeCloseTo(0.02, 9);
  });

  it('un valor que ya estaba cerca no se pierde por moverlo un píxel', () => {
    const { at } = gesture(0.505, panRule, [[1]]);
    expect(pan(at[0]!)).toBeCloseTo(0.02, 9);
  });

  it('desde el centro, un temblor de 2 px no lo mueve', () => {
    const { at } = gesture(0.5, panRule, [[2], [-1]]);
    expect(at).toEqual([0.5, 0.5]);
  });

  it('sin neutro no hay imán', () => {
    const { at } = gesture(0.6, { travel: KNOB_TRAVEL }, [[-19]]);
    expect(at[0]).toBeCloseTo(0.505, 9);
  });
});
