/** Filtro, delay, reverb, recorte, de-esser, bombeo y tiempo (PLG-15): lo que se dibuja es lo que hace el motor. */

import { describe, expect, it } from 'vitest';
import { defaultEffectParams, effectSpecs, type EffectKind } from '@orbit/core';
import { createEffect } from '../../engine/src/dsp/effects';
import { clipOut } from '../src/plugin-window/curves/clip';
import { deessDb } from '../src/plugin-window/curves/deesser';
import { DELAY_BEATS, delayRepeats, nearestDivision } from '../src/plugin-window/curves/delay';
import { curveAt, pumpBeats, pumpGain } from '../src/plugin-window/curves/pump';
import { timeHeard, timeView } from '../src/plugin-window/curves/time';
import { filterDb, filterSweep, resonanceAt, resonanceDb } from '../src/plugin-window/curves/filter';
import { dampForTail, reverbTail, sizeForTail, trebleTail, TREBLE_HZ } from '../src/plugin-window/curves/reverb';
import { nudge, type NodeSide } from '../src/plugin-window/plot/node-drag';

const SR = 48000;

function impulse(kind: EffectKind, params: Record<string, number>, seconds: number, bpm = 120): [Float32Array, Float32Array] {
  const fx = createEffect(kind, SR);
  fx.setTempo?.(bpm);
  fx.setParams({ ...defaultEffectParams(kind), ...params });
  const n = Math.ceil((seconds * SR) / 128) * 128;
  const l = new Float32Array(n);
  l[0] = 1;
  const r = l.slice();
  for (let at = 0; at < n; at += 128) fx.process(l.subarray(at, at + 128), r.subarray(at, at + 128), 128, null, null);
  return [l, r];
}

function levelAt(x: Float32Array, f: number, from = 0, to = x.length): number {
  let re = 0;
  let im = 0;
  for (let i = from; i < to; i++) {
    const w = (2 * Math.PI * f * i) / SR;
    re += x[i]! * Math.cos(w);
    im -= x[i]! * Math.sin(w);
  }
  return 20 * Math.log10(Math.hypot(re, im));
}

describe('el filtro', () => {
  it('su curva es la del motor, a ±0,1 dB', () => {
    for (const [type, cutoff, resonance] of [[0, 1200, 0.4], [1, 300, 0.9], [2, 5000, 0], [0, 16000, 0.2]] as const) {
      const [l] = impulse('autofilter', { type, cutoff, resonance }, 0.7);
      for (const f of [40, 150, 300, 1000, 1200, 2500, 6000, 12000, 18000]) {
        const real = levelAt(l, f);
        if (real > -75) expect(Math.abs(filterDb(type, cutoff, resonance, f, SR) - real), `${type} ${cutoff} ${f} Hz`).toBeLessThan(0.1);
      }
    }
  });

  it('el nodo va en la curva: en el corte, la ganancia es la resonancia', () => {
    for (const type of [0, 1, 2]) expect(filterDb(type, 900, 0.5, 900, SR)).toBeCloseTo(resonanceDb(0.5));
    expect(resonanceAt(resonanceDb(0.3))).toBeCloseTo(0.3);
  });

  it('el recorrido: el LFO a los dos lados y la envolvente hacia arriba', () => {
    expect(filterSweep({ cutoff: 1000, lfoAmount: 0.5, envAmount: 0 })).toEqual([500, 2000]);
    expect(filterSweep({ cutoff: 1000, lfoAmount: 0, envAmount: 1 })).toEqual([1000, 8000]);
  });
});

describe('el delay', () => {
  it('tiene las divisiones del motor', () => {
    const names = effectSpecs('delay').find((s) => s.key === 'time')!.options!;
    expect(DELAY_BEATS).toHaveLength(names.length);
    names.forEach((name, i) => {
      const [, part] = name.replace('.', '').split('/');
      expect(DELAY_BEATS[i]).toBe((4 / Number(part)) * (name.endsWith('.') ? 1.5 : 1));
    });
    expect(nearestDivision(0.8)).toBe(4);
    expect(nearestDivision(9)).toBe(7);
  });

  for (const pingpong of [0, 1]) {
    it(`cada repetición cae donde se dibuja, a su altura y por su lado (${pingpong ? 'de lado a lado' : 'recto'})`, () => {
      const params = { time: 3, feedback: 0.6, pingpong, filter: 12000 };
      const [l, r] = impulse('delay', params, 2.2);
      const sum = (x: Float32Array, at: number): number => x.slice(at - 4, at + 200).reduce((a, b) => a + b, 0);
      const drawn = delayRepeats({ ...params }, 4);
      expect(drawn).toHaveLength(8);
      for (const { beat, left, right } of drawn) {
        const at = Math.round(beat * 0.5 * SR);
        expect(sum(l, at)).toBeCloseTo(left, 2);
        expect(sum(r, at)).toBeCloseTo(right, 2);
      }
    });
  }

  it('en tresillo y en milisegundos también cae donde se dibuja', () => {
    const cases: Record<string, number>[] = [{ time: 3, triplet: 1 }, { unit: 1, ms: 310 }];
    for (const params of cases) {
      const all = { feedback: 0.6, pingpong: 1, filter: 12000, ...params };
      const [l] = impulse('delay', all, 2.2);
      const first = delayRepeats(all, 4)[0]!;
      const at = Math.round(first.beat * 0.5 * SR);
      expect(l.slice(at - 4, at + 200).reduce((a, b) => a + b, 0)).toBeCloseTo(first.left, 2);
      expect(l.slice(0, at - 8).every((v) => Math.abs(v) < 1e-6)).toBe(true);
    }
  });

  it('con las flechas se pasa a la división de al lado, aunque estén lejos', () => {
    const spec = effectSpecs('delay').find((s) => s.key === 'time')!;
    const time: NodeSide = { key: 'time', spec, axis: { min: 0, max: 7, to: (v) => (DELAY_BEATS[v] ?? 9) / 4, from: (t) => nearestDivision(t * 4), step: 1 } };
    expect(nudge(time, 6, 1, false)).toBe(7);
    expect(nudge(time, 7, 1, false)).toBe(7);
    expect(nudge(time, 6, -1, true)).toBe(5);
  });

  it('se acaban donde ya no se oyen', () => {
    expect(delayRepeats({ time: 0, feedback: 0 }, 4)).toHaveLength(1);
    expect(delayRepeats({ time: 0, feedback: 0.5 }, 4).length).toBeLessThan(9);
  });
});

describe('la reverb', () => {
  /** Lo que tarda en bajar 60 dB, medido en la caída de −5 a −35. */
  const measured = (size: number): number => {
    const [l] = impulse('reverb', { size, damp: 0, predelay: 0 }, Math.min(8, reverbTail(size) * 1.2));
    const left = new Float64Array(l.length + 1);
    for (let i = l.length - 1; i >= 0; i--) left[i] = left[i + 1]! + l[i]! * l[i]!;
    const when = (db: number): number => left.findIndex((e) => 10 * Math.log10(e / left[0]!) < db) / SR;
    return 2 * (when(-35) - when(-5));
  };

  it('la cola dura lo que se dibuja, a un 15 %', () => {
    for (const size of [0, 0.3, 0.6, 0.8]) expect(measured(size) / reverbTail(size), `tamaño ${size}`).toBeCloseTo(1, 0.52);
  });

  it('los agudos caen antes cuanto más amortiguación, como en el motor', () => {
    const [l] = impulse('reverb', { size: 0.6, damp: 0.4, predelay: 0 }, 1);
    const band = (at: number): number => {
      let power = 0;
      for (let f = TREBLE_HZ - 600; f <= TREBLE_HZ + 600; f += 40) power += 10 ** (levelAt(l, f, at, at + 4096) / 10);
      return 10 * Math.log10(power);
    };
    const drop = band(4000) - band(4000 + 0.15 * SR);
    expect(drop / ((60 * 0.15) / trebleTail(0.6, 0.4, SR))).toBeGreaterThan(0.8);
    expect(drop / ((60 * 0.15) / trebleTail(0.6, 0.4, SR))).toBeLessThan(1.25);
  });

  it('soltar un nodo deja la cola ahí', () => {
    expect(reverbTail(sizeForTail(2.5))).toBeCloseTo(2.5);
    expect(trebleTail(0.6, dampForTail(0.6, 0.4, SR), SR)).toBeCloseTo(0.4, 2);
    expect(dampForTail(0.6, 99, SR)).toBeCloseTo(0);
  });
});

describe('el recorte', () => {
  it('su curva es la del motor, a ±0,1 dB', () => {
    const cases: Record<string, number>[] = [{}, { push: 9, ceiling: -3, knee: 0.8 }, { push: 12, knee: 0, output: -4 }, { push: -6, knee: 1 }];
    for (const given of cases) {
      // A 1x es la curva sola: en las demás calidades hay además filtros.
      const params = { ...defaultEffectParams('clipper'), ...given, quality: 0 };
      for (const level of [-40, -20, -12, -6, -3, 0, 6]) {
        const fx = createEffect('clipper', SR);
        fx.setParams(params);
        const l = new Float32Array(1280).fill(10 ** (level / 20));
        const r = l.slice();
        for (let at = 0; at < l.length; at += 128) fx.process(l.subarray(at, at + 128), r.subarray(at, at + 128), 128, null, null);
        expect(Math.abs(clipOut(params, level) - 20 * Math.log10(l[1279]!)), `${level} dB`).toBeLessThan(0.1);
      }
    }
  });
});

describe('el de-esser', () => {
  /** Una nota fija por el efecto, que con todo agudos se queda en su tope. */
  const drop = (params: Record<string, number>, hz: number): number => {
    const fx = createEffect('deesser', SR);
    fx.setParams({ ...defaultEffectParams('deesser'), ...params });
    const n = SR;
    // La nota va muy por debajo de una «s» fija que mantiene la reducción en el tope.
    const l = Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 15000 * i) / SR) + 0.01 * Math.sin((2 * Math.PI * hz * i) / SR));
    const r = l.slice();
    const before = levelAt(l, hz, n / 2);
    for (let at = 0; at < n; at += 128) fx.process(l.subarray(at, Math.min(n, at + 128)), r.subarray(at, Math.min(n, at + 128)), Math.min(128, n - at), null, null);
    return levelAt(l, hz, n / 2) - before;
  };

  it('lo que se dibuja que quita es lo que quita, a ±0,1 dB', () => {
    for (const hz of [500, 2000, 4000, 6000, 10000]) {
      expect(Math.abs(drop({ cut: 12 }, hz) - deessDb(5500, 12, false, hz, SR)), `${hz} Hz`).toBeLessThan(0.1);
      expect(Math.abs(drop({ cut: 6, band: 1 }, hz) - deessDb(5500, 6, true, hz, SR)), `${hz} Hz`).toBeLessThan(0.1);
    }
  });
});

/** Un transporte a 120, en compás de cuatro: lo que el motor le da a cada bloque. */
function rolling(kind: EffectKind, params: Record<string, number>, beats: number, input: (beat: number) => number): Float32Array {
  const fx = createEffect(kind, SR);
  fx.setParams({ ...defaultEffectParams(kind), ...params });
  const perSample = 120 / 60 / SR;
  const transport = new Float64Array([0, perSample, 1, 0, 0, 4]);
  fx.bindTransport?.(transport);
  const l = Float32Array.from({ length: Math.ceil(beats / perSample / 128) * 128 }, (_, i) => input(i * perSample));
  const r = l.slice();
  for (let at = 0; at < l.length; at += 128) {
    transport[0] = at * perSample;
    fx.process(l.subarray(at, at + 128), r.subarray(at, at + 128), 128, null, null);
  }
  return l;
}

describe('el bombeo', () => {
  it('la curva que se dibuja es el volumen que deja el motor', () => {
    const cases: Record<string, number>[] = [{}, { amount: 1, curve: 1, hold: 0.3 }, { amount: 0.4, curve: -1, hold: 0, length: 5 }, { length: 1, curve: 0.5 }];
    for (const given of cases) {
      const params = { ...defaultEffectParams('pump'), ...given, smooth: 0.0005, lead: 0 };
      const out = rolling('pump', params, 8, () => 1);
      const beats = pumpBeats(params, 4);
      for (const phase of [0.2, 0.35, 0.5, 0.75, 0.95]) {
        const at = Math.round((beats * phase + 4) * (SR / 2));
        expect(Math.abs(out[at]! - pumpGain(params, phase)), `${JSON.stringify(given)} a ${phase}`).toBeLessThan(0.01);
      }
    }
  });

  it('el nodo de la curva cae donde se suelta', () => {
    for (const curve of [-1, -0.4, 0, 0.7, 1]) {
      const p = { amount: 0.6, hold: 0.1, curve };
      expect(curveAt(p, pumpGain(p, 0.55))).toBeCloseTo(curve, 6);
    }
    expect(curveAt({ amount: 0.6, hold: 0 }, 5)).toBeCloseTo(-1, 6);
    expect(curveAt({ amount: 0, hold: 0 }, 1)).toBeCloseTo(-1, 6);
  });
});

describe('el tiempo', () => {
  it('el momento que se dibuja es el que se oye, en sus ocho modos', () => {
    for (let mode = 0; mode < 8; mode++) {
      const cases: Record<string, number>[] = [{ span: 3 }, { span: 1, chunk: 6 }, { span: 2, chunk: 4, when: 2, brake: 2 }];
      for (const given of cases) {
        const params: Record<string, number> = { ...defaultEffectParams('timefx'), ...given, mode, smooth: 0.001 };
        const view = timeView(params, 4);
        // La entrada es su propio pulso: lo que sale dice qué momento se oye. El segundo grupo, ya con pasado.
        const cycle = params['when'] ? 8 : 4;
        const out = rolling('timefx', params, 3 * cycle, (beat) => beat);
        for (let beat = view.from + 0.03; beat < view.to; beat += 0.0613) {
          const now = timeHeard(params, view, beat);
          const near = [-0.02, 0.02].map((by) => timeHeard(params, view, beat + by));
          // Junto a un salto hay un fundido, y al final de un frenazo el volumen baja.
          if (near.some((n) => n.piece !== now.piece || n.silent !== now.silent)) continue;
          if ((mode === 4 && beat - view.start > 0.9 * view.span) || (mode === 5 && beat - view.start < 0.1 * view.span && beat >= view.start)) continue;
          if ((mode === 4 || mode === 5) && !params['when']) {
            const t = (beat % view.span) / view.span;
            if (t > 0.9 || t < 0.1) continue;
          }
          const heard = out[Math.round((cycle + beat) * (SR / 2))]!;
          expect(Math.abs(heard - (now.silent ? 0 : cycle + now.beat)), `modo ${mode} ${JSON.stringify(given)} a ${beat.toFixed(2)}`).toBeLessThan(0.02);
        }
      }
    }
  });
});
