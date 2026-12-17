/**
 * Lienzos de los editores (Playlist, Piano Roll, espectros del Mixer): el tamaño del búfer (dpr fraccionario) y la caché de
 * tokens del tema, que sustituye al `getComputedStyle` de cada dibujo.
 */
import { describe, expect, it } from 'vitest';
import { backingSize, fitCanvas, identityOf, isBackingStale, TokenCache, type SizableCanvas } from '../src/editors/canvas/canvas-paint';

describe('backingSize: el búfer en píxeles de dispositivo', () => {
  it('a dpr entero, css × dpr y escala dpr', () => {
    expect(backingSize(800, 600, 2)).toEqual({ width: 1600, height: 1200, scaleX: 2, scaleY: 2 });
  });

  it('a dpr 1,25 con un ancho impar redondea (no trunca) y la escala es la del búfer real', () => {
    const s = backingSize(801, 333, 1.25);
    expect(s.width).toBe(1001); // 1001,25 → 1001
    expect(s.height).toBe(416); // 416,25 → 416
    expect(s.scaleX).toBeCloseTo(1001 / 801, 12);
    expect(s.scaleY).toBeCloseTo(416 / 333, 12);
    // Lo que fallaba antes: el búfer truncado nunca era igual a `w * dpr`.
    expect(s.width === 801 * 1.25).toBe(false);
  });

  it('sin tamaño o con un dpr basura no rompe', () => {
    expect(backingSize(0, 0, 2)).toEqual({ width: 0, height: 0, scaleX: 2, scaleY: 2 });
    expect(backingSize(100, 50, Number.NaN)).toEqual({ width: 100, height: 50, scaleX: 1, scaleY: 1 });
    expect(backingSize(100, 50, 0).width).toBe(100);
  });
});

describe('fitCanvas: solo reasigna el búfer si cambia', () => {
  /** Un lienzo de mentira que cuenta cuántas veces se reasigna (= se borra). */
  function fakeCanvas(): SizableCanvas & { resets: number } {
    let width = 300;
    let height = 150;
    const c = {
      resets: 0,
      style: { width: '', height: '' },
      get width() {
        return width;
      },
      set width(v: number) {
        c.resets++;
        width = Math.trunc(v);
      },
      get height() {
        return height;
      },
      set height(v: number) {
        c.resets++;
        height = Math.trunc(v);
      },
    };
    return c;
  }

  it('a dpr 1,25 el segundo dibujo no vuelve a reasignar (antes, en CADA dibujo)', () => {
    const c = fakeCanvas();
    fitCanvas(c, 801, 333, 1.25);
    expect(c.resets).toBe(2);
    expect(c.style).toEqual({ width: '801px', height: '333px' });
    for (let i = 0; i < 10; i++) fitCanvas(c, 801, 333, 1.25);
    expect(c.resets).toBe(2);
  });

  it('un cambio de tamaño o de dpr sí reasigna', () => {
    const c = fakeCanvas();
    fitCanvas(c, 400, 200, 1);
    const before = c.resets;
    fitCanvas(c, 400, 200, 2);
    expect(c.resets).toBeGreaterThan(before);
    expect(c.width).toBe(800);
  });
});

describe('TokenCache: los colores se leen una vez por tema', () => {
  const doc = {};

  it('mil dibujos del mismo tema son una lectura por token', () => {
    const t = new TokenCache();
    let calls = 0;
    const read = (name: string) => {
      calls++;
      return ` ${name}-valor `;
    };
    for (let i = 0; i < 1000; i++) {
      t.sync(3, doc);
      expect(t.get('--pl-row', read)).toBe('--pl-row-valor');
      t.get('--accent', read);
    }
    expect(calls).toBe(2);
  });

  it('un cambio de tema (o de documento: ventana desacoplada) vuelve a leer', () => {
    const t = new TokenCache();
    let value = 'oscuro';
    const read = () => value;
    t.sync(1, doc);
    expect(t.get('--pl-row', read)).toBe('oscuro');
    value = 'claro';
    t.sync(1, doc);
    expect(t.get('--pl-row', read)).toBe('oscuro');
    t.sync(2, doc);
    expect(t.get('--pl-row', read)).toBe('claro');
    value = 'acrilico';
    t.sync(2, {});
    expect(t.get('--pl-row', read)).toBe('acrilico');
  });

  it('una lectura vacía (hoja de estilos sin cargar) no se queda guardada', () => {
    const t = new TokenCache();
    let value = '';
    t.sync(1, doc);
    expect(t.get('--pl-row', () => value)).toBe('');
    value = '#17191d';
    expect(t.get('--pl-row', () => value)).toBe('#17191d');
    value = 'otro';
    expect(t.get('--pl-row', () => value)).toBe('#17191d');
  });
});

describe('identityOf', () => {
  it('estable por objeto, distinta entre objetos', () => {
    const a = {};
    const b = {};
    expect(identityOf(a)).toBe(identityOf(a));
    expect(identityOf(a)).not.toBe(identityOf(b));
  });
});

describe('isBackingStale: el bucle de reproducción nota un cambio de dpr', () => {
  it('casa con su tamaño → no; otra pantalla (otro dpr) o redimensionado → sí', () => {
    const c = { width: 1001, height: 416 };
    expect(isBackingStale(c, 801, 333, 1.25)).toBe(false);
    expect(isBackingStale(c, 801, 333, 1.5)).toBe(true);
    expect(isBackingStale(c, 802, 333, 1.25)).toBe(true);
  });
});
