import { describe, expect, it } from 'vitest';
import { LFO_SHAPES } from '@orbit/core';
import { lfoWave } from '@orbit/engine';
import { MAX_ZOOM, zoomStep, zoomedWidth } from '../src/editors/bar/zoom';
import { WAVE_H, WAVE_W, wavePath, waveSpan } from '../src/editors/lfo/lfo-wave';

describe('el zoom de la barra', () => {
  it('va y vuelve por el 100 %, y no se sale', () => {
    let z = 0.9;
    z = zoomStep(z, 1, 0.4, 1.8);
    expect(z).toBe(1);
    expect(zoomStep(1.1, -1, 0.4, 1.8)).toBe(1);
    for (let i = 0; i < 40; i++) z = zoomStep(z, 1, 1, MAX_ZOOM);
    expect(z).toBe(MAX_ZOOM);
    for (let i = 0; i < 40; i++) z = zoomStep(z, -1, 1, MAX_ZOOM);
    expect(z).toBe(1);
  });

  it('el lienzo tiene un ancho máximo', () => {
    expect(zoomedWidth(1)).toBe('min(100%, 12000px)');
  });
});

describe('la onda de un LFO', () => {
  const points = (d: string) => [...d.matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);

  it.each(LFO_SHAPES.map((name, i) => [name, i] as const))('%s: es la del motor, entera y dentro del dibujo', (_, shape) => {
    const span = waveSpan(shape);
    const all = points(wavePath((c) => lfoWave(shape, c), 0, span));
    expect(all.at(-1)![0]).toBe(WAVE_W);
    for (const [x, y] of all) {
      expect(y).toBeGreaterThanOrEqual(3);
      expect(y).toBeLessThanOrEqual(WAVE_H - 3);
      if (x < WAVE_W) expect(y).toBeCloseTo(WAVE_H / 2 - lfoWave(shape, (x / WAVE_W) * span) * (WAVE_H / 2 - 3), 1);
    }
  });

  it('la cantidad es la altura', () => {
    const height = (amount: number) => Math.min(...points(wavePath((c) => amount * lfoWave(0, c), 0, 1)).map(([, y]) => y));
    expect(height(0.25)).toBeGreaterThan(height(1));
  });
});
