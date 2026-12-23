/**
 * Los efectos que van con el tema (DSP-22): el reloj que el kernel les pone delante, y las notas del canal que oyen.
 *
 * Lo que tiene que cumplir el reloj no es «dónde va el cursor», sino dónde iba el AUDIO que le llega a ese hueco: detrás
 * de un limitador, unas muestras antes. Si no, un bombeo cae tarde en cuanto alguien pone un limitador delante.
 */

import { describe, expect, it } from 'vitest';
import {
  createChannel, createEmptyProject, createPattern, defaultEffectParams, type Channel, type EffectSlot, type Project,
} from '@orbit/core';
import { compileProject } from '../src/compile';
import type { EffectUnit } from '../src/dsp/effects';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';

const SR = 48000;
const SPB = 120 / 60 / SR;

/** Apunta el reloj de cada bloque. `LOG` es del test: el plugin solo guarda números. */
const LOG: number[][] = [];
(globalThis as { __fxClock?: number[][] }).__fxClock = LOG;
const PLUGIN = `
function createEffect() {
  let t = null;
  return { setTransport(x) { t = x; }, process() { globalThis.__fxClock.push(Array.from(t)); } };
}`;

const slot = (kind: EffectSlot['kind'], extra: Partial<EffectSlot> = {}): EffectSlot => ({
  id: `fx-${kind}`, kind, enabled: true, mix: 1, params: kind === 'plugin' ? {} : { ...defaultEffectParams(kind) }, ...extra,
});
const clock = slot('plugin', { pluginId: 'reloj' });

function project(setup: (p: Project, bombo: Channel) => void): Project {
  const p = createEmptyProject();
  p.tempo = 120;
  const ch = createChannel('sub808', 0, 'Bombo');
  ch.id = 'bombo';
  ch.mixerTrack = 1;
  p.channels[ch.id] = ch;
  p.channelOrder = [ch.id];
  const pat = createPattern(1, 'P');
  pat.id = 'pat';
  pat.length = 4;
  pat.notes[ch.id] = [0, 1, 2, 3].map((start) => ({ id: `n${start}`, start, duration: 0.5, key: 36, velocity: 0.9, pan: 0, slide: false }));
  p.patterns = { pat };
  p.patternOrder = ['pat'];
  setup(p, ch);
  return p;
}

function start(p: Project, tweak: (k: KernelCore) => void = () => {}): KernelCore {
  LOG.length = 0;
  const k = new KernelCore(SR);
  k.handleMessage({ type: 'registerPlugin', pluginId: 'reloj', code: PLUGIN });
  const compiled = compileProject(p, { mode: 'pattern', patternId: 'pat' });
  k.handleMessage({ type: 'snapshot', project: compiled });
  tweak(k);
  return k;
}
const run = (k: KernelCore, blocks: number): void => {
  const l = new Float32Array(MAX_BLOCK);
  const r = new Float32Array(MAX_BLOCK);
  for (let b = 0; b < blocks; b++) k.process(l, r, MAX_BLOCK);
};
/** Lo que retrasa el limitador de fábrica. */
const limiterLatency = (k: KernelCore): number =>
  (k as unknown as { effects: Map<string, EffectUnit> }).effects.get('fx-limiter')!.latency!;

describe('el reloj del tema en un efecto', () => {
  it('dice el beat de la primera muestra, el paso, y si suena', () => {
    const k = start(project((p) => { p.mixer[1]!.slots[0] = clock; }));
    run(k, 2);
    expect(LOG.map((t) => t[2])).toEqual([0, 0]);
    LOG.length = 0;
    k.handleMessage({ type: 'play', fromBeat: 1 });
    run(k, 10);
    LOG.forEach((t, b) => {
      expect(t[0]).toBeCloseTo(1 + b * MAX_BLOCK * SPB, 9);
      expect(t[1]).toBeCloseTo(SPB, 12);
      expect(t[2]).toBe(1);
      expect(t[5]).toBe(4);
    });
    expect(LOG).toHaveLength(10);
  });

  it.each([
    ['en su pista', (p: Project) => { p.mixer[1]!.slots = [slot('limiter'), clock]; }],
    ['en el canal', (_p: Project, ch: Channel) => { ch.fx = [slot('limiter'), clock]; }],
    ['en el Máster, con el limitador en la pista', (p: Project) => { p.mixer[1]!.slots[0] = slot('limiter'); p.mixer[0]!.slots[0] = clock; }],
  ])('detrás de un limitador va lo que el limitador retrasa: %s', (_name, setup) => {
    const k = start(project(setup));
    const lag = limiterLatency(k);
    expect(lag).toBeGreaterThan(0);
    k.handleMessage({ type: 'play', fromBeat: 1 });
    run(k, 3);
    LOG.forEach((t, b) => expect(t[0]).toBeCloseTo(1 + (b * MAX_BLOCK - lag) * SPB, 9));
  });

  it('al dar la vuelta el loop, lo que aún no ha llegado es el final del pase anterior', () => {
    const k = start(project((p) => { p.mixer[1]!.slots = [slot('limiter'), clock]; }), (core) => {
      core.handleMessage({ type: 'setLoop', enabled: true, start: 0, end: 1 });
      core.handleMessage({ type: 'play', fromBeat: 0 });
    });
    const lag = limiterLatency(k);
    run(k, Math.ceil(2.5 / SPB / MAX_BLOCK));
    let turns = 0;
    LOG.forEach((t, b) => {
      expect([t[3], t[4]]).toEqual([0, 1]);
      // En el primer pase no hay nada antes: da igual lo que diga mientras no ha llegado audio.
      if (b * MAX_BLOCK < lag) return;
      const beat = (b * MAX_BLOCK - lag) * SPB;
      const off = (((t[0]! - beat) % 1) + 1) % 1;
      expect(Math.min(off, 1 - off)).toBeLessThan(1e-3); // la vuelta redondea a la muestra
      expect(t[0]).toBeGreaterThanOrEqual(0);
      expect(t[0]).toBeLessThan(1);
      if ((b - 1) * MAX_BLOCK >= lag && t[0]! < LOG[b - 1]![0]!) turns++;
    });
    expect(turns).toBe(2);
  });
});

describe('las notas del canal que dispara un efecto', () => {
  /** Un Autotune en modo MIDI con un `hit` puesto a mano: quien oye notas es cualquier unidad que lo tenga. */
  function listening(setup: (p: Project) => void): { k: KernelCore; hits: number[] } {
    const p = project(setup);
    const k = start(p);
    const hits: number[] = [];
    const frame = k as unknown as { framesDone: number; effects: Map<string, EffectUnit> };
    const unit = frame.effects.get('fx-autotune')!;
    unit.hit = (at) => { hits.push(frame.framesDone - MAX_BLOCK + at); };
    k.handleMessage({ type: 'snapshot', project: compileProject(p, { mode: 'pattern', patternId: 'pat' }) });
    return { k, hits };
  }
  /** El beat de una nota se redondea a la muestra: una arriba o abajo. */
  const near = (hits: number[], want: number[]): void => {
    expect(hits).toHaveLength(want.length);
    hits.forEach((at, i) => expect(Math.abs(at - want[i]!)).toBeLessThanOrEqual(1));
  };
  const tuned = slot('autotune', { midiSource: 'bombo' });

  it('le llegan en su muestra', () => {
    const { k, hits } = listening((p) => { p.mixer[2]!.slots[0] = tuned; });
    k.handleMessage({ type: 'play', fromBeat: 0 });
    run(k, Math.ceil(2.5 / SPB / MAX_BLOCK));
    near(hits, [0, 24000, 48000]);
  });

  it('y tarde lo que llega tarde el audio, aunque caiga en otro bloque', () => {
    const { k, hits } = listening((p) => { p.mixer[2]!.slots = [slot('limiter'), tuned]; });
    const lag = limiterLatency(k);
    k.handleMessage({ type: 'play', fromBeat: 0 });
    run(k, Math.ceil(2.5 / SPB / MAX_BLOCK));
    near(hits, [lag, 24000 + lag, 48000 + lag]);
  });

  it('un canal muteado no dispara, y una nota tocada a mano sí', () => {
    const { k, hits } = listening((p) => { p.mixer[2]!.slots[0] = tuned; p.channels['bombo']!.mute = true; });
    k.handleMessage({ type: 'play', fromBeat: 0 });
    run(k, 400);
    expect(hits).toEqual([]);
    const live = listening((p) => { p.mixer[2]!.slots[0] = tuned; });
    run(live.k, 1);
    live.k.handleMessage({ type: 'previewNote', channelIndex: 0, key: 36, on: true });
    run(live.k, 2);
    expect(live.hits).toEqual([MAX_BLOCK]);
  });
});
