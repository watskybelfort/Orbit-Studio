/**
 * Lo que hace cada efecto vigilado, en el cuadro de medidores (PLG-13): sin esto, un compresor se ajusta a ciegas.
 */

import { applyCommand, createEmptyProject, defaultEffectParams, EFFECT_PARAMS, newId, type EffectKind, type EffectSlot } from '@orbit/core';
import { describe, expect, it } from 'vitest';
import { compileProject } from '../src/compile';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';
import {
  METER_INTERVAL_BLOCKS,
  SLOT_LIVE,
  SLOT_POINTS,
  SLOT_POINT_STRIDE,
  SLOT_TAP,
  type MeterFrame,
  type SlotWatch,
} from '../src/protocol';
import { countAllocations } from './count-allocations';

const SR = 48000;
const db = (x: number) => 20 * Math.log10(x);

const slot = (kind: EffectKind, params: Record<string, number> = {}, over: Partial<EffectSlot> = {}): EffectSlot => ({
  id: newId(),
  kind,
  enabled: true,
  mix: 1,
  params: { ...defaultEffectParams(kind), ...params },
  ...over,
});

/** Un micro que entra en la pista 1, con esos efectos: así lo que llega al primero es exactamente lo que se le da. */
function rig(inserts: EffectSlot[], inputs: EffectSlot[] = []) {
  const project = createEmptyProject('Medidas');
  inserts.forEach((s, slotIndex) => applyCommand(project, { type: 'setEffect', trackIndex: 1, slotIndex, slot: s }));
  inputs.forEach((s, slotIndex) => applyCommand(project, { type: 'setInputEffect', trackIndex: 1, slotIndex, slot: s }));
  const core = new KernelCore(SR);
  const load = () => core.handleMessage({ type: 'snapshot', project: compileProject(project, { mode: 'song' }) });
  load();
  core.handleMessage({ type: 'setLiveInput', listening: true, monitor: true, trackIndex: 1, gain: 1 });
  const l = new Float32Array(MAX_BLOCK);
  const r = new Float32Array(MAX_BLOCK);
  const mic = new Float32Array(MAX_BLOCK);
  let at = 0;
  return {
    core,
    project,
    load,
    watch: (...slots: SlotWatch[]) => core.handleMessage({ type: 'watchSlots', slots }),
    run(blocks: number, wave: (i: number) => number, out?: number[]): void {
      for (let b = 0; b < blocks; b++) {
        for (let i = 0; i < MAX_BLOCK; i++) mic[i] = wave(at++);
        core.process(l, r, MAX_BLOCK, mic);
        if (out) for (let i = 0; i < MAX_BLOCK; i++) out.push(l[i]!);
      }
    },
  };
}

const flat = (level: number) => () => level;
/** El último punto de un hueco: [entrada, salida, ganancia, auxiliar]. */
function last(f: MeterFrame, k = 0): number[] {
  const at = (k * SLOT_POINTS + f.slotPointCount! - 1) * SLOT_POINT_STRIDE;
  return Array.from(f.slotPoints!.subarray(at, at + SLOT_POINT_STRIDE));
}

describe('medidas por efecto (`watchSlots`)', () => {
  it('sin vigilar nada, el cuadro no lleva nada', () => {
    const { core, run } = rig([slot('compressor')]);
    run(16, flat(0.5));
    expect(Object.keys(core.meterFrame()).filter((k) => k.startsWith('slot'))).toEqual([]);
    core.dispose();
  });

  it('compresor: 10 dB por encima, 4:1 y sin codo bajan 7,5 dB; y dice qué entra, qué sale y qué oye', () => {
    const comp = slot('compressor', { threshold: -20, ratio: 4, knee: 0, makeup: 6 });
    const { core, run, watch } = rig([comp]);
    watch({ slotId: comp.id, tap: 0 });
    run(400, flat(10 ** (-10 / 20)));
    const f = core.meterFrame();
    expect(f.slotIds).toEqual([comp.id]);
    expect(f.slotPointCount).toBe(SLOT_POINTS);
    const [peakIn, peakOut, gain, heard] = last(f);
    expect(db(peakIn!)).toBeCloseTo(-10, 2);
    expect(db(gain!)).toBeCloseTo(-7.5, 1); // la ganancia de salida no cuenta como reducción
    expect(db(peakOut!)).toBeCloseTo(-10 - 7.5 + 6, 1);
    expect(db(heard!)).toBeCloseTo(-10, 1);
    core.dispose();
  });

  it('limitador y puerta también; un EQ no baja nada', () => {
    const lim = slot('limiter', { gain: 6, ceiling: -1 });
    const gate = slot('gate', { threshold: -30 });
    const eq = slot('eq');
    const { core, run, watch } = rig([eq, gate, lim]);
    watch({ slotId: lim.id, tap: 0 }, { slotId: gate.id, tap: 0 }, { slotId: eq.id, tap: 0 });
    run(400, flat(0.8));
    let f = core.meterFrame();
    expect(db(last(f, 0)[2]!)).toBeCloseTo(-1 - 6 - db(0.8), 1);
    expect(db(last(f, 0)[3]!)).toBeCloseTo(db(0.8) + 6, 1);
    expect(last(f, 1)[2]).toBeCloseTo(1, 3);
    expect(last(f, 2)[2]).toBe(1);
    run(600, flat(0.01)); // por debajo del umbral: la puerta cierra
    f = core.meterFrame();
    expect(last(f, 1)[2]).toBeLessThan(0.01);
    expect(last(f, 1)[0]).toBeCloseTo(0.01, 3);
    core.dispose();
  });

  it('apagado se sigue viendo: sale lo que entra y no baja nada', () => {
    const comp = slot('compressor', { threshold: -40 }, { enabled: false });
    const { core, run, watch } = rig([comp]);
    watch({ slotId: comp.id, tap: 0 });
    run(32, flat(0.5));
    expect(last(core.meterFrame())).toEqual([0.5, 0.5, 1, 0]);
    core.dispose();
  });

  it('un efecto de entrada, encendido y apagado', () => {
    const on = slot('compressor', { threshold: -30, knee: 0 });
    const off = slot('compressor', {}, { enabled: false });
    for (const [fx, reduces] of [[on, true], [off, false]] as const) {
      const { core, run, watch } = rig([], [fx]);
      watch({ slotId: fx.id, tap: 0 });
      run(200, flat(0.5));
      const [peakIn, , gain] = last(core.meterFrame());
      expect(peakIn).toBeCloseTo(0.5, 3);
      if (reduces) expect(gain).toBeLessThan(0.5);
      else expect(gain).toBe(1);
      core.dispose();
    }
  });

  it('el audio de antes y de después, ordenado; o la salida en estéreo', () => {
    const wide = slot('stereo', { gain: 0.5 });
    const { core, run, watch } = rig([wide]);
    const wave = (i: number) => (i % 4096) / 8192;
    watch({ slotId: wide.id, tap: 1 });
    run(64, wave);
    const end = 64 * MAX_BLOCK;
    let f = core.meterFrame();
    for (const i of [0, 700, SLOT_TAP - 1]) {
      expect(f.slotTapA![i]).toBeCloseTo(wave(end - SLOT_TAP + i), 5);
      expect(f.slotTapB![i]).toBeCloseTo(wave(end - SLOT_TAP + i) / 2, 5);
    }
    watch({ slotId: wide.id, tap: 2 });
    run(64, wave);
    f = core.meterFrame();
    expect(f.slotTapA![SLOT_TAP - 1]).toBeCloseTo(wave(2 * end - 1) / 2, 5);
    expect(f.slotTapB).toEqual(f.slotTapA); // un micro mono sale igual por los dos lados
    core.dispose();
  });

  it('los valores vivos llevan la curva encima, en el orden de las perillas', () => {
    const filter = slot('autofilter', { cutoff: 500 });
    const { core, project, load, run, watch } = rig([filter]);
    applyCommand(project, {
      type: 'addLfos',
      lfos: [{ id: newId(), shape: 'square', rateBeats: 16, amount: 0.5, phase: 0, enabled: true, target: { kind: 'effect', trackIndex: 1, slotIndex: 0, slotId: filter.id, param: 'cutoff' } }],
    });
    load();
    watch({ slotId: filter.id, tap: 0 });
    core.handleMessage({ type: 'play', fromBeat: 0 });
    run(64, flat(0.2));
    const f = core.meterFrame();
    const at = EFFECT_PARAMS.autofilter.findIndex((s) => s.key === 'cutoff');
    expect(f.slotLive![at]).toBeGreaterThan(600);
    expect(f.slotLive![at + 1]).toBeCloseTo(0.4, 5);
    expect(f.slotLive![EFFECT_PARAMS.autofilter.length]).toBeNaN();
    expect(f.slotLive!.length).toBe(4 * SLOT_LIVE);
    expect(last(f)[3]).toBeGreaterThan(600); // el corte real
    core.dispose();
  });

  it('quitar el efecto que se mira no rompe nada, y volver a ponerlo lo recupera', () => {
    const comp = slot('compressor');
    const { core, project, load, run, watch } = rig([comp]);
    watch({ slotId: comp.id, tap: 1 });
    run(32, flat(0.5));
    applyCommand(project, { type: 'setEffect', trackIndex: 1, slotIndex: 0, slot: null });
    load();
    run(32, flat(0.5));
    let f = core.meterFrame();
    expect(f.slotIds).toEqual(['']);
    expect(f.slotTapA).toBeUndefined();
    applyCommand(project, { type: 'setEffect', trackIndex: 1, slotIndex: 0, slot: comp });
    load();
    run(32, flat(0.5));
    f = core.meterFrame();
    expect(f.slotIds).toEqual([comp.id]);
    expect(last(f)[0]).toBeCloseTo(0.5, 3);
    core.dispose();
  });

  it('mirar no cambia ni una muestra', () => {
    const chain = () => [slot('compressor', { threshold: -30 }), slot('limiter', { gain: 12 }), slot('autofilter', { lfoAmount: 0.5 }), slot('gate')];
    const wave = (i: number) => 0.6 * Math.sin(i / 9) * Math.sin(i / 4000);
    const heard: number[][] = [[], []];
    for (const watching of [0, 1]) {
      const fx = chain();
      const { core, run, watch } = rig(fx);
      if (watching) watch(...fx.map((s, k): SlotWatch => ({ slotId: s.id, tap: k === 0 ? 1 : 0 })));
      run(300, wave, heard[watching]);
      core.dispose();
    }
    expect(heard[1]).toEqual(heard[0]);
  });

  it('cuatro a la vez y con audio, sin reservar nada', () => {
    const fx = [slot('compressor'), slot('limiter'), slot('autofilter'), slot('gate')];
    const { core, run, watch } = rig(fx);
    watch(...fx.map((s, k): SlotWatch => ({ slotId: s.id, tap: k === 0 ? 2 : 0 })));
    const wave = (i: number) => 0.6 * Math.sin(i / 9);
    const frame = () => {
      run(METER_INTERVAL_BLOCKS, wave);
      return core.meterFrame(0, true);
    };
    frame();
    expect(frame().slotTapB).toHaveLength(SLOT_TAP);
    expect(countAllocations(() => { for (let k = 0; k < 24; k++) frame(); })).toEqual({ typed: 0, collections: 0, views: 0 });
    core.dispose();
  });
});
