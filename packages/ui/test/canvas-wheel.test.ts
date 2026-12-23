/**
 * La rueda de Playlist y Piano Roll (03-H8): `deltaX` cuenta, el zoom y el
 * desplazamiento escalan con la magnitud del evento, y el zoom anclado no
 * pierde el beat bajo el puntero.
 */

import { describe, expect, it } from 'vitest';
import { wheelIntent, wheelVelocity, zoomAnchored, type WheelLike } from '../src/editors/canvas/wheel';
import { readSource } from './read-source';

const ev = (over: Partial<WheelLike>): WheelLike => ({
  deltaX: 0,
  deltaY: 0,
  deltaMode: 0,
  ctrlKey: false,
  shiftKey: false,
  ...over,
});

describe('wheelIntent', () => {
  it('el deslizamiento horizontal del trackpad desplaza en el tiempo', () => {
    expect(wheelIntent(ev({ deltaX: 30 }))).toEqual({ kind: 'pan', dxPx: 30, dyPx: 0 });
  });

  it('Mayús + rueda simple desplaza en horizontal', () => {
    expect(wheelIntent(ev({ deltaY: 100, shiftKey: true }))).toEqual({ kind: 'pan', dxPx: 100, dyPx: 0 });
  });

  it('un clic de rueda con Ctrl sigue siendo ≈ ×1,15 / ×0,87', () => {
    const inn = wheelIntent(ev({ deltaY: -100, ctrlKey: true }));
    const out = wheelIntent(ev({ deltaY: 100, ctrlKey: true }));
    expect(inn.kind === 'zoom' && inn.factor).toBeCloseTo(1.15, 5);
    expect(out.kind === 'zoom' && out.factor).toBeCloseTo(1 / 1.15, 5);
  });

  it('diez eventos pequeños de trackpad hacen lo mismo que uno grande, no diez saltos', () => {
    const small = wheelIntent(ev({ deltaY: -10, ctrlKey: true }));
    const big = wheelIntent(ev({ deltaY: -100, ctrlKey: true }));
    expect(small.kind === 'zoom' && big.kind === 'zoom').toBe(true);
    if (small.kind === 'zoom' && big.kind === 'zoom') {
      expect(small.factor ** 10).toBeCloseTo(big.factor, 6);
    }
  });

  it('una rueda «libre» enorme no dispara el zoom de golpe', () => {
    const r = wheelIntent(ev({ deltaY: -5000, ctrlKey: true }));
    expect(r.kind === 'zoom' && r.factor).toBeLessThanOrEqual(1.6);
  });

  it('las líneas y páginas se pasan a píxeles', () => {
    expect(wheelIntent(ev({ deltaY: 3, deltaMode: 1 }))).toEqual({ kind: 'pan', dxPx: 0, dyPx: 48 });
  });
});

describe('zoomAnchored', () => {
  it('el beat bajo el puntero no se mueve', () => {
    const before = { zoom: 24, scrollX: 4 };
    const px = 240;
    const beat = px / before.zoom + before.scrollX;
    const after = zoomAnchored(before.zoom, before.scrollX, px, 1.5, 6, 120);
    expect(px / after.zoom + after.scrollX).toBeCloseTo(beat, 9);
  });

  it('respeta los topes y nunca deja el scroll en negativo', () => {
    expect(zoomAnchored(110, 0, 500, 2, 6, 120)).toEqual({ zoom: 120, scrollX: expect.any(Number) });
    expect(zoomAnchored(24, 0, 0, 0.5, 6, 120).scrollX).toBe(0);
  });

  it('dos eventos encadenados sobre el estado de ahora acumulan los dos', () => {
    const a = zoomAnchored(24, 0, 100, 1.15, 6, 120);
    const b = zoomAnchored(a.zoom, a.scrollX, 100, 1.15, 6, 120);
    expect(b.zoom).toBeCloseTo(24 * 1.15 * 1.15, 9);
  });
});

describe('Alt+rueda: la fuerza de una nota', () => {
  it('un clic hacia arriba sube 5 puntos y hacia abajo los baja, en píxeles o en líneas', () => {
    expect(wheelVelocity({ deltaY: -100, deltaMode: 0 })).toBeCloseTo(0.05, 12);
    expect(wheelVelocity({ deltaY: 100, deltaMode: 0 })).toBeCloseTo(-0.05, 12);
    expect(wheelVelocity({ deltaY: -3, deltaMode: 1 })).toBeCloseTo(0.024, 12);
  });

  it('un trackpad, que manda muchos pequeños, suma lo mismo', () => {
    let sum = 0;
    for (let i = 0; i < 25; i++) sum += wheelVelocity({ deltaY: -4, deltaMode: 0 });
    expect(sum).toBeCloseTo(0.05, 12);
  });
});

describe('los dos editores usan el módulo y un ref de AHORA', () => {
  for (const file of ['editors/playlist/Playlist.tsx', 'editors/pianoroll/PianoRoll.tsx']) {
    it(file, () => {
      const src = readSource(file);
      expect(src).toContain('wheelIntent(e)');
      expect(src).toContain('zoomAnchored(v.zoom, v.scrollX');
      expect(src).toMatch(/wheelView\.current = (next|\{ \.\.\.v, \.\.\.next \});/);
    });
  }
});
