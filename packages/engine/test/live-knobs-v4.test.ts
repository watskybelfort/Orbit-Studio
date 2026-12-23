/** Una perilla, una curva o un LFO de un instrumento llega a la nota que ya suena (V24-05). */

import { describe, expect, it } from 'vitest';
import {
  createChannel, createEmptyProject, findParamSpec, INSTRUMENT_PARAMS, instrumentSpecs, newId,
  type InstrumentKind, type Note, type Project,
} from '@orbit/core';
import { compileProject } from '../src/compile';
import { KernelCore } from '../src/kernel-core';

const SR = 48000;
const BLOCK = 128;

/** Un canal con una nota de ocho tiempos. `change` lo deja como haga falta antes de compilar. */
function held(kind: InstrumentKind, params: Record<string, number> = {}, change?: (p: Project, channelId: string) => void): Project {
  const project = createEmptyProject('En vivo');
  const channel = createChannel(kind, 0, kind);
  Object.assign(channel.params, { sustain: 1, attack: 0.001 }, params);
  if (kind === 'sub808') channel.params['decay'] = 8;
  if (kind === 'fm') channel.params['indexDecay'] = INSTRUMENT_PARAMS.fm.find((s) => s.key === 'indexDecay')!.max;
  project.channels[channel.id] = channel;
  project.channelOrder.push(channel.id);
  const pattern = Object.values(project.patterns)[0]!;
  pattern.length = 8;
  pattern.notes[channel.id] = [{ id: newId(), start: 0, duration: 8, key: 48, velocity: 1, pan: 0, slide: false } as Note];
  // Sin nada en el máster: lo que se mide es la voz.
  for (const track of project.mixer) track.slots = track.slots.map(() => null);
  change?.(project, channel.id);
  return project;
}

function play(project: Project, blocks: number, at?: (core: KernelCore, block: number) => void): Float32Array {
  const core = new KernelCore(SR);
  const pattern = Object.keys(project.patterns)[0]!;
  core.handleMessage({ type: 'snapshot', project: compileProject(project, { mode: 'pattern', patternId: pattern }) });
  core.handleMessage({ type: 'setLoop', start: 0, end: 8, enabled: true });
  core.handleMessage({ type: 'play', fromBeat: 0 });
  const out = new Float32Array(blocks * BLOCK);
  const r = new Float32Array(BLOCK);
  for (let b = 0; b < blocks; b++) {
    at?.(core, b);
    core.process(out.subarray(b * BLOCK, (b + 1) * BLOCK), r, BLOCK);
  }
  core.dispose();
  return out;
}

const LIVE: Partial<Record<InstrumentKind, string[]>> = {
  synth: ['cutoff', 'resonance', 'envAmount'],
  supersaw: ['cutoff', 'blend', 'detune'],
  fm: ['index', 'ratio'],
  sub808: ['drive', 'tone'],
  vox: ['breath', 'vibrato', 'vowel'],
  nova: ['filter', 'drive', 'macro1'],
  prisma: ['cutoff', 'resonance', 'filterEnv', 'level', 'wave', 'drive', 'bass', 'treble', 'lfoAmount', 'lfoRate', 'modAmount'],
};
const cases = Object.entries(LIVE).flatMap(([kind, keys]) => keys.map((key) => [kind as InstrumentKind, key] as const));

/** El mayor salto de la onda de una muestra a la siguiente. */
const jump = (x: Float32Array, from: number, to: number): number => {
  let worst = 0;
  for (let i = from; i < to; i++) worst = Math.max(worst, Math.abs(x[i]! - x[i - 1]!));
  return worst;
};

describe('una perilla con la nota sonando', () => {
  it.each(cases)('%s · %s se oye ya, y ni un bit antes', (kind, key) => {
    const spec = findParamSpec(instrumentSpecs(kind), key)!;
    const project = held(kind, kind === 'prisma' ? { modSustain: 1, lfoAmount: key === 'lfoRate' ? 0.6 : 0 } : {});
    const now = Object.values(project.channels)[0]!.params[key]!;
    const far = now - spec.min > spec.max - now ? spec.min : spec.max;
    const plain = play(project, 300);
    const moved = play(project, 300, (core, b) => {
      if (b === 150) core.handleMessage({ type: 'channelParam', channelIndex: 0, key, value: far });
    });
    const at = 150 * BLOCK;
    expect(moved.subarray(0, at)).toEqual(plain.subarray(0, at));
    let diff = 0;
    let level = 0;
    for (let i = at + 2400; i < plain.length; i++) {
      diff += (moved[i]! - plain[i]!) ** 2;
      level += plain[i]! ** 2;
    }
    expect(Math.sqrt(diff / level)).toBeGreaterThan(0.002);
  });

  it.each([['prisma', 'level', 0], ['prisma', 'drive', 1], ['nova', 'drive', 1], ['sub808', 'drive', 1], ['synth', 'cutoff', 200]] as const)(
    '%s · %s de un golpe a %f no da un clic', (kind, key, value) => {
      const project = held(kind, { drive: 0, wave: 0 });
      const x = play(project, 300, (core, b) => {
        if (b === 150) core.handleMessage({ type: 'channelParam', channelIndex: 0, key, value });
      });
      const at = 150 * BLOCK;
      const usual = Math.max(jump(x, at - 9600, at), jump(x, at + 4800, at + 14400));
      const peak = x.subarray(at - 9600, at).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      // Un corte a pelo salta como la onda entera; una rampa de 5 ms, menos de un 1 % por muestra.
      expect(jump(x, at, at + 960)).toBeLessThan(usual * 1.1 + peak * 0.01);
    });

  it('una perilla que no se mueve no cambia nada, llegue sola o con el proyecto entero', () => {
    for (const kind of Object.keys(LIVE) as InstrumentKind[]) {
      const project = held(kind);
      const plain = play(project, 200);
      const pattern = Object.keys(project.patterns)[0]!;
      const again = play(project, 200, (core, b) => {
        if (b === 60) core.handleMessage({ type: 'channelParam', channelIndex: 0, key: LIVE[kind]![0]!, value: Object.values(project.channels)[0]!.params[LIVE[kind]![0]!]! });
        if (b === 100) core.handleMessage({ type: 'snapshot', project: compileProject(project, { mode: 'pattern', patternId: pattern }) });
      });
      expect(again, kind).toEqual(plain);
    }
  });
});

describe('una curva y un LFO sobre el corte', () => {
  const bright = (x: Float32Array, second: number): number => {
    let hi = 0;
    let all = 0;
    for (let i = second * SR; i < (second + 0.2) * SR; i++) {
      hi += (x[Math.floor(i)]! - x[Math.floor(i) - 1]!) ** 2;
      all += x[Math.floor(i)]! ** 2;
    }
    return Math.sqrt(hi / all);
  };

  it('un LFO abre y cierra una nota larga', () => {
    const project = held('synth', { envAmount: 0, cutoff: 1200 }, (p, channelId) => {
      p.lfos = {
        l: { id: 'l', target: { kind: 'channel', channelId, param: 'cutoff' }, shape: 'sine', rateBeats: 4, amount: 0.6, phase: 0, enabled: true },
      };
    });
    const x = play(project, 1400);
    const seen = [0.3, 0.8, 1.3, 1.8, 2.3, 2.8].map((s) => bright(x, s));
    expect(Math.max(...seen)).toBeGreaterThan(2 * Math.min(...seen));
  });
});
