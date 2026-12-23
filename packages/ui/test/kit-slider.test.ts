/**
 * El deslizador: agarrar el pomo no mueve el valor, la pista lo lleva al punto
 * pulsado, y en los topes el pomo queda dentro.
 */
import { describe, expect, it } from 'vitest';
import { THUMB_WIDTH, sliderFill, sliderPress, sliderTravel } from '../src/kit/slider-track';

const WIDTH = 224; // 200 px de recorrido
const centre = (position: number) => THUMB_WIDTH / 2 + position * sliderTravel(WIDTH);

describe('pulsar un deslizador', () => {
  it('agarrar el pomo por cualquier lado lo deja donde está', () => {
    for (const position of [0, 0.37, 1]) {
      for (const off of [-THUMB_WIDTH / 2, -5, 0, 5, THUMB_WIDTH / 2]) {
        expect(sliderPress(centre(position) + off, position, WIDTH)).toBe(position);
      }
    }
  });

  it('la pista lo lleva ahí: el centro del pomo queda bajo el puntero', () => {
    const to = sliderPress(centre(0.8), 0.2, WIDTH);
    expect(to).toBeCloseTo(0.8, 10);
    expect(centre(to)).toBeCloseTo(centre(0.8), 10);
  });

  it('pulsar los bordes da los topes, sin pasarse', () => {
    expect(sliderPress(0, 0.5, WIDTH)).toBe(0);
    expect(sliderPress(WIDTH, 0.5, WIDTH)).toBe(1);
  });

  it('una pista más estrecha que el pomo no divide entre cero', () => {
    expect(Number.isFinite(sliderPress(3, 0.5, 10))).toBe(true);
  });
});

describe('el tramo pintado', () => {
  it('sin valor neutro nace al principio', () => {
    expect(sliderFill(0.3, null)).toEqual({ from: 0, to: 0.3 });
  });

  it('con él, va hacia el lado que toca, y en el neutro no hay nada', () => {
    expect(sliderFill(0.3, 0.5)).toEqual({ from: 0.3, to: 0.5 });
    expect(sliderFill(0.9, 0.5)).toEqual({ from: 0.5, to: 0.9 });
    expect(sliderFill(0.5, 0.5)).toEqual({ from: 0.5, to: 0.5 });
  });
});
