import { describe, expect, it } from 'vitest';
import { clampToView, dragPosition, dropdownPosition, submenuPosition } from '../src/widgets/floating-place';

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

describe('submenuPosition', () => {
  it('a la derecha si cabe; a la izquierda si no', () => {
    expect(submenuPosition({ left: 100, right: 340, top: 50 }, { w: 200, h: 100 }, view)).toEqual({ x: 340, y: 50 });
    expect(submenuPosition({ left: 1000, right: 1240, top: 50 }, { w: 200, h: 100 }, view)).toEqual({ x: 800, y: 50 });
  });

  it('sube si se saldría por abajo', () => {
    expect(submenuPosition({ left: 100, right: 340, top: 650 }, { w: 200, h: 300 }, view).y).toBe(720 - 300 - 4);
  });
});

describe('dropdownPosition', () => {
  const button = { left: 1200, right: 1270, top: 680, bottom: 700 };
  it('cerca de la esquina inferior derecha se alinea a la derecha y se abre hacia arriba', () => {
    expect(dropdownPosition(button, { w: 240, h: 300 }, view)).toEqual({ x: 1270 - 240, y: 680 - 4 - 300 });
  });
  it('con sitio, debajo y alineado a la izquierda del botón', () => {
    expect(dropdownPosition({ left: 10, right: 80, top: 30, bottom: 50 }, { w: 240, h: 300 }, view)).toEqual({ x: 10, y: 54 });
  });
});
