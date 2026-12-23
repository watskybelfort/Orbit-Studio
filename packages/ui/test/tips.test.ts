/** Los globos: qué dicen, cuándo salen y dónde caen. */
import { describe, expect, it } from 'vitest';
import { placeTip, saysMore, splitTip, tipWait } from '../src/kit/tips';
import { readSource } from './read-source';

describe('lo que dice', () => {
  it.each([
    ['Reproducir (Espacio)', 'Reproducir', 'Espacio'],
    ['Buscar comandos, editores y acciones (Ctrl+K)', 'Buscar comandos, editores y acciones', 'Ctrl+K'],
    ['Subir una octava (Ctrl+Shift+↑)', 'Subir una octava', 'Ctrl+Shift+↑'],
    ['Silenciar (M)', 'Silenciar', 'M'],
    ['Cerrar (Esc)', 'Cerrar', 'Esc'],
  ])('la tecla va aparte: %s', (title, text, key) => {
    expect(splitTip(title)).toEqual({ text, key });
  });

  it.each(['Silenciar canal (Ctrl+clic: solo)', 'Abrir (Playlist)', 'Escuchar el canal (mantén pulsado)', 'Pista (12)', 'Mezcla (mix)'])('un paréntesis que no es una tecla se queda: %s', (title) => {
    expect(splitTip(title)).toEqual({ text: title });
  });

  it('no repite lo que ya se lee, salvo que esté cortado', () => {
    expect(saysMore('Guardar', ' Guardar ', false)).toBe(false);
    expect(saysMore('Un nombre largo', 'Un nombre largo', true)).toBe(true);
    expect(saysMore('Guardar una copia', 'Guardar', false)).toBe(true);
    expect(saysMore('  ', '', false)).toBe(false);
  });
});

it('espera medio segundo, y al vecino sale en el acto', () => {
  expect(tipWait(Infinity)).toBe(500);
  expect(tipWait(100)).toBe(0);
  expect(tipWait(300)).toBe(500);
});

describe('dónde cae', () => {
  const size = { w: 100, h: 24 };
  const view = { w: 1000, h: 600 };
  const box = (left: number, top: number, w = 30, h = 30) => ({ left, top, right: left + w, bottom: top + h });

  it('debajo del botón y centrado', () => {
    expect(placeTip(box(400, 100), { x: 410, y: 110 }, size, view)).toEqual({ x: 365, y: 136 });
  });
  it('encima si abajo no cabe', () => {
    expect(placeTip(box(400, 565), { x: 410, y: 570 }, size, view).y).toBe(565 - 6 - 24);
  });
  it('sin salirse por los lados', () => {
    expect(placeTip(box(2, 100), { x: 5, y: 110 }, size, view).x).toBe(6);
    expect(placeTip(box(968, 100), { x: 980, y: 110 }, size, view).x).toBe(894);
  });
  it('en una fila de menú, al lado, para no tapar la siguiente', () => {
    expect(placeTip(box(400, 100, 200, 24), { x: 410, y: 110 }, size, view, true)).toEqual({ x: 606, y: 100 });
    expect(placeTip(box(780, 100, 200, 24), { x: 790, y: 110 }, size, view, true)).toEqual({ x: 674, y: 100 });
  });
  it('en algo grande, con el puntero', () => {
    expect(placeTip(box(0, 0, 900, 500), { x: 500, y: 200 }, size, view)).toEqual({ x: 450, y: 218 });
  });
});

describe('las reglas del que los enseña', () => {
  const host = readSource('kit/tip-host.ts');
  it('en Clásico salen los del sistema', () => expect(host).toContain("dataset['style'] === 'classic'"));
  it('el `title` se vacía, no se quita: si no, saldría el de la caja de fuera', () => {
    expect(host).toContain("setAttribute('title', '')");
    expect(host).not.toContain("removeAttribute('title')");
  });
  it('los lleva cada ventana, también las sueltas', () => {
    expect(readSource('kit/overlay/host.ts')).toContain('installTips(view');
    expect(readSource('shell/DetachedWindow.tsx')).toContain('installOverlays(child)');
  });
});
