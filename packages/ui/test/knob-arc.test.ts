/** El dibujo de la perilla: de dónde nace el arco y qué medida le toca (DIS-11, IOS-04). */
import { describe, expect, it } from 'vitest';
import { dialGeometry, dialSize, knobSpan, neutralValue } from '../src/widgets/knob-arc';

describe('el valor neutro', () => {
  it('si va a los dos lados del cero, es el cero', () => {
    expect(neutralValue(-1, 1)).toBe(0);
    expect(neutralValue(-18, 6)).toBe(0);
  });

  it('lo que solo crece no lo tiene: el arco nace en el mínimo', () => {
    expect(neutralValue(0, 1)).toBeUndefined();
    expect(neutralValue(20, 20000)).toBeUndefined();
    // Un tope en cero no es un centro.
    expect(neutralValue(-60, 0)).toBeUndefined();
  });

  it('se puede decir: la anchura vale 100 % en medio', () => {
    expect(neutralValue(0, 2, 1)).toBe(1);
    expect(neutralValue(0.25, 4, 1)).toBe(1);
  });

  it('fuera del recorrido no pinta nada', () => {
    expect(neutralValue(0, 1, 5)).toBeUndefined();
  });
});

describe('el arco', () => {
  it('va del neutro al valor, hacia el lado que sea, siempre en orden', () => {
    expect(knobSpan(0.75, 0.5)).toEqual({ from: 0, to: 67.5 });
    expect(knobSpan(0.25, 0.5)).toEqual({ from: -67.5, to: 0 });
  });

  it('sin neutro nace en el mínimo', () => {
    expect(knobSpan(1, undefined)).toEqual({ from: -135, to: 135 });
    expect(knobSpan(0.5, undefined)).toEqual({ from: -135, to: 0 });
  });

  it('en el neutro no hay arco: un proyecto nuevo no enseña ninguno en los paneos', () => {
    expect(knobSpan(0.5, 0.5)).toBeNull();
    expect(knobSpan(0, undefined)).toBeNull();
    // Medio grado es un punto suelto, no un arco (C-24).
    expect(knobSpan(0.5005, 0.5)).toBeNull();
  });
});

describe('las medidas', () => {
  it('cada tamaño pedido cae en 22, 28, 36, 44 u 88', () => {
    expect([18, 20, 22, 24].map(dialSize)).toEqual([22, 22, 22, 22]);
    expect([26, 28].map(dialSize)).toEqual([28, 28]);
    expect([30, 34, 36].map(dialSize)).toEqual([36, 36, 36]);
    expect([40, 44].map(dialSize)).toEqual([44, 44]);
    expect([60, 88].map(dialSize)).toEqual([88, 88]);
  });

  it('la pista cabe entera y no toca el cuerpo', () => {
    for (const size of [22, 28, 36, 44, 88]) {
      const g = dialGeometry(size);
      expect(g.arc + g.stroke / 2).toBeLessThanOrEqual(size / 2);
      expect(g.arc - g.stroke / 2 - g.body).toBeGreaterThanOrEqual(1);
      expect(g.needleTo).toBeLessThan(g.body);
      expect(g.needleFrom).toBeLessThan(g.needleTo);
    }
  });
});
