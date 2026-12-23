/** La gráfica del EQ (PLG-12): la curva es la que suena, y un nodo se lleva como se espera. */

import { describe, expect, it } from 'vitest';
import { defaultEffectParams, effectSpecs } from '@orbit/core';
import { createEffect } from '../../engine/src/dsp/effects';
import { eqStages, stagesDb } from '../src/editors/mixer/eq-response';
import { bandKeys, bandOn, bandText, eqBands } from '../src/plugin-window/curves/eq-bands';
import { FREQ_AXIS, fromUnit, toUnit } from '../src/plugin-window/plot/axes';
import { beginNodeDrag, moveNode, nudge, type NodeSides } from '../src/plugin-window/plot/node-drag';

const SR = 48000;
const specs = effectSpecs('eq');

/** La respuesta de verdad: un impulso por el efecto, y cuánto queda en cada frecuencia. */
function measured(params: Record<string, number>, freqs: readonly number[]): number[] {
  const fx = createEffect('eq', SR);
  fx.setParams(params);
  const n = 1 << 15;
  const l = new Float32Array(n);
  l[0] = 1;
  const r = l.slice();
  for (let at = 0; at < n; at += 128) fx.process(l.subarray(at, at + 128), r.subarray(at, at + 128), 128, null, null);
  return freqs.map((f) => {
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      const w = (2 * Math.PI * f * i) / SR;
      re += l[i]! * Math.cos(w);
      im -= l[i]! * Math.sin(w);
    }
    return 20 * Math.log10(Math.hypot(re, im));
  });
}

const FREQS = [30, 60, 120, 250, 500, 1000, 2000, 4000, 8000, 12000, 16000, 19000];

describe('la curva del EQ es la del motor, a ±0,1 dB', () => {
  const cases: Record<string, Record<string, number>> = {
    'de fábrica': {},
    'un proyecto de antes': { hpFreq: 90, lowGain: -2.5, midGain: 1.5, highGain: 2.5 },
    'fuera de las perillas': { midFreq: 160, midGain: -6, highFreq: 14500, highGain: 8, lpFreq: 900 },
    extremos: { lowGain: 18, lowFreq: 600, midGain: -18, midQ: 8, highGain: -18, highFreq: 1500 },
    'las bandas nuevas': { mid2Freq: 300, mid2Gain: 9, mid2Q: 4, mid3Freq: 5000, mid3Gain: -7, mid3Q: 0.5, hpFreq: 80, hpSlope: 3, lpFreq: 9000, lpSlope: 2 },
  };
  for (const [name, given] of Object.entries(cases)) {
    // Lo que esta versión del motor no conoce no se le puede medir.
    const params = Object.fromEntries(Object.entries(given).filter(([key]) => specs.some((s) => s.key === key)));
    it(name, () => {
      const full = { ...defaultEffectParams('eq'), ...params };
      const stages = eqStages(full, SR);
      measured(full, FREQS).forEach((db, i) => {
        // Por debajo de −80 dB lo que se mide es el redondeo de los 24 bits.
        if (db > -80) expect(Math.abs(stagesDb(stages, FREQS[i]!, SR) - db), `${FREQS[i]} Hz`).toBeLessThan(0.1);
      });
    });
  }
});

describe('las bandas', () => {
  it('entre todas nombran cada parámetro del EQ, una vez', () => {
    const keys = eqBands(specs).flatMap(bandKeys);
    expect([...keys].sort()).toEqual(specs.map((s) => s.key).sort());
  });

  it('un corte abierto del todo y una campana a cero están apagados', () => {
    const [hp, low] = eqBands(specs);
    const params = defaultEffectParams('eq');
    expect([bandOn(hp!, params), bandOn(low!, params)]).toEqual([false, false]);
    expect(bandOn(hp!, { ...params, hpFreq: 80 })).toBe(true);
    expect(bandText(hp!, params, specs)).toBe('Apagado');
  });

  it('dicen su nota: 440 Hz es un La', () => {
    const mid = eqBands(specs).find((b) => b.id === 'mid')!;
    expect(bandText(mid, { midFreq: 440, midGain: -3, midQ: 1.1 }, specs)).toMatch(/^440\sHz \(La5\) · −3,0\sdB · Q 1,1/);
  });
});

describe('arrastrar un nodo', () => {
  const size = { w: 600, h: 200 };
  const sides: NodeSides = {
    x: { key: 'f', axis: FREQ_AXIS, spec: { min: 200, max: 8000, default: 1000 } },
    y: { key: 'g', axis: { min: -12, max: 12 }, spec: { min: -18, max: 18, default: 0 }, neutral: 0 },
  };
  const from = (f: number, g: number) => beginNodeDrag(sides, (key) => (key === 'f' ? f : g));
  const plain = { dx: 0, dy: 0, fine: false, alt: false };

  it('va pegado al puntero en los dos ejes', () => {
    const { values } = moveNode(from(1000, 0), sides, size, { ...plain, dx: 60, dy: -50 });
    expect(values['f']).toBeCloseTo(1000 * 1000 ** 0.1, -1);
    expect(values['g']).toBe(6);
  });

  it('con Mayús, seis veces menos, y sin imán', () => {
    const { values } = moveNode(from(1000, 0), sides, size, { ...plain, dy: -12, fine: true });
    expect(values['g']).toBeCloseTo(0.24, 2);
  });

  it('el imán para en 0 dB a menos de 3 px', () => {
    expect(moveNode(from(1000, 6), sides, size, { ...plain, dy: 48 }).values['g']).toBe(0);
    expect(moveNode(from(1000, 6), sides, size, { ...plain, dy: 44 }).values['g']).not.toBe(0);
  });

  it('con Alt solo se mueve el eje que más anda', () => {
    const { values } = moveNode(from(1000, 3), sides, size, { ...plain, dx: 40, dy: -9, alt: true });
    expect(values['g']).toBe(3);
    expect(values['f']).toBeGreaterThan(1000);
  });

  it('un valor fuera del recorrido no salta al cogerlo', () => {
    const { values } = moveNode(from(14500, 3), sides, size, { ...plain, dy: -1 });
    expect(values['f']).toBe(14500);
  });

  it('pasado el tope, volver responde ya', () => {
    const past = moveNode(from(1000, 0), sides, size, { ...plain, dy: -5000 });
    expect(past.values['g']).toBe(18);
    expect(moveNode(past.drag, sides, size, { ...plain, dy: 25 }).values['g']).toBe(15);
  });

  it('las flechas van por la escala que se ve', () => {
    expect(nudge(sides.x!, 1000, 1, false)).toBe(1150);
    expect(nudge(sides.y!, 0, 1, false)).toBe(0.5);
  });

  it('las escalas van y vuelven', () => {
    for (const f of [20, 440, 20000]) expect(fromUnit(FREQ_AXIS, toUnit(FREQ_AXIS, f))).toBeCloseTo(f, 6);
  });
});
