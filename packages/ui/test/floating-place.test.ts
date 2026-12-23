import { describe, expect, it } from 'vitest';
import { clampToView, clearOf, dragPosition, hangsBelow } from '../src/widgets/floating-place';

const view = { w: 1280, h: 720 };

describe('clampToView', () => {
  it('deja la caja donde se pidió si cabe', () => {
    expect(clampToView({ x: 100, y: 100 }, { w: 300, h: 200 }, view)).toEqual({ x: 100, y: 100 });
  });

  it('el panel del Autotune abierto desde un slot bajo SUBE hasta caber entero', () => {
    // Slot a 600 px de alto, panel de 520: antes quedaba de 600 a 1120 (cortado).
    expect(clampToView({ x: 400, y: 600 }, { w: 560, h: 520 }, view)).toEqual({ x: 400, y: 196 });
  });

  it('una caja más alta que la ventana se pega arriba: la barra nunca se corta', () => {
    expect(clampToView({ x: 10, y: 500 }, { w: 300, h: 900 }, view).y).toBe(4);
  });

  it('por la izquierda y la derecha tampoco se sale', () => {
    expect(clampToView({ x: -320, y: 10 }, { w: 300, h: 100 }, view).x).toBe(4);
    expect(clampToView({ x: 1200, y: 10 }, { w: 300, h: 100 }, view).x).toBe(1280 - 300 - 4);
  });
});

describe('dragPosition', () => {
  it('la barra nunca sale por arriba ni por abajo', () => {
    expect(dragPosition({ x: 100, y: -50 }, { w: 500, h: 500 }, view).y).toBe(4);
    expect(dragPosition({ x: 100, y: 5000 }, { w: 500, h: 500 }, view).y).toBe(720 - 32);
  });

  it('a los lados deja siempre un trozo visible para volver a cogerlo', () => {
    expect(dragPosition({ x: -2000, y: 10 }, { w: 500, h: 500 }, view).x).toBe(96 - 500);
    expect(dragPosition({ x: 5000, y: 10 }, { w: 500, h: 500 }, view).x).toBe(1280 - 96);
  });
});

describe('clearOf: el panel no tapa el botón que lo abre', () => {
  const box = { w: 402, h: 676 };
  const button = { left: 900, right: 980, top: 300, bottom: 322 };

  it('si lo taparía, se aparta a su izquierda sin moverse de alto', () => {
    expect(clearOf({ x: 700, y: 40 }, box, view, button)).toEqual({ x: 900 - 8 - 402, y: 40 });
  });

  it('si a la izquierda no cabe, a su derecha', () => {
    const near = { left: 200, right: 280, top: 300, bottom: 322 };
    expect(clearOf({ x: 100, y: 40 }, box, view, near)).toEqual({ x: 288, y: 40 });
  });

  it('si no lo tapa, si no hay botón o si no cabe a ningún lado, se queda donde estaba', () => {
    expect(clearOf({ x: 100, y: 40 }, box, view, button)).toEqual({ x: 100, y: 40 });
    expect(clearOf({ x: 700, y: 40 }, box, view, null)).toEqual({ x: 700, y: 40 });
    expect(clearOf({ x: 100, y: 40 }, { w: 1200, h: 676 }, view, button)).toEqual({ x: 100, y: 40 });
  });
});

describe('hangsBelow: ¿piden un desplegable, o el punto del puntero?', () => {
  const button = { left: 400, bottom: 322 };

  it('la esquina de abajo a la izquierda del botón, con los dos a cuatro píxeles que le suma cada sitio', () => {
    for (const gap of [0, 2, 4]) expect(hangsBelow(button, { x: 400, y: 322 + gap })).toBe(true);
  });

  it('un clic derecho dentro del botón, o un menú que se abre a su lado, no lo es', () => {
    expect(hangsBelow(button, { x: 430, y: 310 })).toBe(false);
    expect(hangsBelow(button, { x: 402, y: 310 })).toBe(false);
    expect(hangsBelow(button, { x: 80, y: 324 })).toBe(false);
  });
});
