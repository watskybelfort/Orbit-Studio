/** Las gráficas de la dinámica y los medidores de la ventana (PLG-13, PLG-14, PLG-27). */

import { describe, expect, it } from 'vitest';
import { createProjectFromTemplate, defaultEffectParams, effectSpecs } from '@orbit/core';
import { createEffect } from '../../engine/src/dsp/effects';
import { compMakeup, compOut, ratioFor } from '../src/plugin-window/curves/dynamics';
import { Ballistics } from '../src/plugin-window/levels';
import { beginNodeDrag, moveNode, type NodeSides } from '../src/plugin-window/plot/node-drag';
import { History } from '../src/plugin-window/plot/history';
import { sidechainSources } from '../src/plugin-window/sidechain-sources';
import { slotsToWatch } from '../src/plugin-window/slot-watch';
import type { FxWindows } from '../src/plugin-window/window-store';

const SR = 48000;

/** Un nivel fijo por el compresor de verdad, hasta que se asienta. */
function settledOut(params: Record<string, number>, level: number): number {
  const fx = createEffect('compressor', SR);
  fx.setParams(params);
  const l = new Float32Array(128);
  const r = new Float32Array(128);
  for (let i = 0; i < 750; i++) {
    l.fill(10 ** (level / 20));
    r.set(l);
    fx.process(l, r, 128, null, null);
  }
  return 20 * Math.log10(l[127]!);
}

describe('la curva del compresor es la del motor, a ±0,1 dB', () => {
  const known = new Set(effectSpecs('compressor').map((s) => s.key));
  const cases: Record<string, Record<string, number>> = {
    'de fábrica': {},
    'sin codo': { threshold: -30, ratio: 8, knee: 0, makeup: 6 },
    'codo ancho': { threshold: -24, ratio: 3, knee: 24 },
    'sin comprimir': { ratio: 1 },
    'compensación automática': { threshold: -20, ratio: 4, autoGain: 1 },
  };
  for (const [name, given] of Object.entries(cases)) {
    it(name, () => {
      const params = { ...defaultEffectParams('compressor'), ...Object.fromEntries(Object.entries(given).filter(([k]) => known.has(k))) };
      for (const level of [-50, -36, -30, -24, -20, -18, -15, -12, -6, 0]) {
        expect(Math.abs(compOut(params, level) - settledOut(params, level)), `${level} dB`).toBeLessThan(0.1);
      }
    });
  }

  it('el nodo del ratio deja la curva donde se suelta', () => {
    for (const autoGain of [0, 1]) {
      const params = { threshold: -30, ratio: 4, knee: 6, makeup: 5, autoGain };
      expect(ratioFor(params, compOut(params, 0))).toBeCloseTo(4);
      expect(ratioFor(params, -60)).toBe(Infinity);
    }
    expect(ratioFor({ threshold: 0, ratio: 3 }, -10)).toBe(3);
    expect(compMakeup({ threshold: -20, ratio: 4, autoGain: 1 })).toBeCloseTo(10.5);
  });

  it('una escala que va al revés se arrastra, y para en sus topes', () => {
    const spec = { min: 0, max: 24, default: 0 };
    const sides: NodeSides = { y: { key: 'gain', spec, axis: { min: 0, max: 1, to: (v) => 1 - v / 30, from: (t) => (1 - t) * 30 } } };
    const drag = beginNodeDrag(sides, () => 0);
    const move = { dx: 0, fine: false, alt: false };
    expect(moveNode(drag, sides, { w: 100, h: 300 }, { ...move, dy: 60 }).values).toEqual({ gain: 6 });
    expect(moveNode(drag, sides, { w: 100, h: 300 }, { ...move, dy: 900 }).values).toEqual({ gain: 24 });
    expect(moveNode(drag, sides, { w: 100, h: 300 }, { ...move, dy: -50 }).values).toEqual({ gain: 0 });
  });
});

describe('los últimos cuatro segundos', () => {
  it('guarda lo último, y un pico de un bloque no se pierde entre dos columnas', () => {
    const h = new History(SR);
    expect(h.size).toBe(1500);
    const point = new Float32Array([0.1, 0.1, 1, 0]);
    for (let i = 0; i < 2000; i++) h.push(point, 1);
    h.push(new Float32Array([0.9, 0.5, 0.25, 0]), 1);
    for (let i = 0; i < 3; i++) h.push(point, 1);
    expect(h.at(3, 0, 0)).toBeCloseTo(0.9);
    expect(h.extreme(0, 6, 0, 0, false)).toBeCloseTo(0.9);
    expect(h.extreme(0, 6, 2, 1, true)).toBeCloseTo(0.25);
    expect(h.at(h.room, 0, 0)).toBe(0);
    expect(h.at(-1, 2, 1)).toBe(1);
  });
});

describe('los medidores', () => {
  it('suben en el acto, bajan a su ritmo, y el pico espera un segundo', () => {
    const m = new Ballistics(-60);
    m.push(-6, 1000);
    expect([m.level, m.held, m.max]).toEqual([-6, -6, -6]);
    m.push(-60, 1100);
    expect(m.level).toBeCloseTo(-8.4);
    expect(m.held).toBe(-6);
    m.push(-40, 2200);
    expect([m.held, m.max]).toEqual([-40, -6]);
    m.reset();
    expect(m.max).toBe(-60);
  });

  it('el motor mira las cuatro de más al frente, y el audio, de la primera que lo pide', () => {
    const open = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id })) as unknown as FxWindows;
    const all = open.map(({ id }) => ({ id, tap: 0 as const }));
    expect(slotsToWatch(open, all).map((w) => w.slotId)).toEqual(['f', 'e', 'd', 'c']);
    const eqs = [{ id: 'a', tap: 1 as const }, { id: 'b', tap: 0 as const }, { id: 'b', tap: 1 as const }, { id: 'e', tap: 0 as const }];
    expect(slotsToWatch(open, eqs)).toEqual([{ slotId: 'e', tap: 0 }, { slotId: 'b', tap: 1 }, { slotId: 'a', tap: 0 }]);
    expect(slotsToWatch(open, [{ id: 'cerrada', tap: 1 }])).toEqual([]);
  });
});

describe('quién manda en el sidechain (PLG-27)', () => {
  it('solo las pistas con algo, sin la propia, y el bombo arriba', () => {
    const p = createProjectFromTemplate('trap');
    const [first, second] = p.channelOrder.map((id) => p.channels[id]!);
    for (const id of p.channelOrder) p.channels[id]!.mixerTrack = 5;
    first!.name = 'Hats';
    first!.mixerTrack = 2;
    second!.name = 'Mi Kick 2';
    second!.mixerTrack = 7;
    const list = sidechainSources(p, 5, undefined);
    expect(list[0]).toMatchObject({ track: 7, kick: true });
    expect(list.map((s) => s.track)).toContain(2);
    expect(list.map((s) => s.track)).not.toContain(5);
    expect(list.map((s) => s.track)).not.toContain(0);
    expect(list.length).toBeLessThan(p.mixer.length / 2);
    expect(sidechainSources(p, 5, 20).map((s) => s.track)).toContain(20);
  });
});
