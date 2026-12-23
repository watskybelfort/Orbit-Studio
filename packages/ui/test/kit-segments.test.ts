/**
 * Un control segmentado con el teclado: las flechas dan la vuelta, se saltan lo
 * apagado, y Tab entra siempre en algún sitio.
 */
import { describe, expect, it } from 'vitest';
import { nextSegment, tabStop } from '../src/kit/segments';

const ALL = [true, true, true, true];

describe('flechas en un segmentado', () => {
  it('pasan a la de al lado y dan la vuelta', () => {
    expect(nextSegment('ArrowRight', 0, ALL)).toBe(1);
    expect(nextSegment('ArrowRight', 3, ALL)).toBe(0);
    expect(nextSegment('ArrowLeft', 2, ALL)).toBe(1);
    expect(nextSegment('ArrowLeft', 0, ALL)).toBe(3);
  });

  it('abajo y arriba hacen lo mismo que derecha e izquierda, como en un grupo de radio', () => {
    expect(nextSegment('ArrowDown', 1, ALL)).toBe(nextSegment('ArrowRight', 1, ALL));
    expect(nextSegment('ArrowUp', 1, ALL)).toBe(nextSegment('ArrowLeft', 1, ALL));
  });

  it('se saltan las apagadas, también al dar la vuelta', () => {
    const some = [false, true, false, true];
    expect(nextSegment('ArrowRight', 1, some)).toBe(3);
    expect(nextSegment('ArrowRight', 3, some)).toBe(1);
    expect(nextSegment('ArrowLeft', 1, some)).toBe(3);
    expect(nextSegment('Home', 3, some)).toBe(1);
    expect(nextSegment('End', 1, some)).toBe(3);
  });

  it('lo que no es suyo pasa de largo', () => {
    for (const key of ['a', 'Enter', ' ', 'Tab', 'Escape', 'PageDown']) expect(nextSegment(key, 0, ALL)).toBeNull();
    expect(nextSegment('ArrowRight', 0, [false, false])).toBeNull();
  });
});

describe('por dónde entra Tab', () => {
  it('por la elegida', () => {
    expect(tabStop(2, ALL)).toBe(2);
  });

  it('por la primera que se pueda, si no hay elegida o está apagada', () => {
    expect(tabStop(-1, ALL)).toBe(0);
    expect(tabStop(0, [false, true, true])).toBe(1);
  });
});
