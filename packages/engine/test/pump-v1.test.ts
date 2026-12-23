/** Orbit Bombeo (DSP-02) y «Agacharse con el kick» (PRO-09): baja lo mismo suene el bombo fuerte o flojo, y a su hora. */

import {
  applyCommand, createChannel, createEmptyProject, createPattern, defaultEffectParams, duckCommand, kickChannel, type EffectSlot, type Project,
} from '@orbit/core';
import { describe, expect, it } from 'vitest';
import { compileProject } from '../src/compile';
import { renderChannelStems, renderProject } from '../src/render/offline';
import { firstGap, makeFx, rms, runFx, sine, SR, toDb } from './fx-rig';

const BPM = 120;
const BEAT = (60 / BPM) * SR;
const note = (id: string, start: number, duration: number, key: number, velocity: number) => ({ id, start, duration, key, velocity, pan: 0, slide: false });

/** Un 808 de cuatro beats en la pista 2, y un bombo en la 1 en los beats 1 y 3. */
function beat(velocity: number, setup: (p: Project) => void = () => {}): Project {
  const p = createEmptyProject();
  p.tempo = BPM;
  const bombo = { ...createChannel('drums', 0, 'Bombo'), id: 'bombo', mixerTrack: 1 };
  const bajo = { ...createChannel('sub808', 1, '808'), id: 'bajo', mixerTrack: 2 };
  bajo.params = { ...bajo.params, decay: 6, glide: 0 };
  p.channels = { bombo, bajo };
  p.channelOrder = ['bombo', 'bajo'];
  const pat = { ...createPattern(1, 'P'), id: 'pat', length: 4 };
  pat.notes = { bombo: [note('a', 1, 0.2, 36, velocity), note('b', 3, 0.2, 36, velocity)], bajo: [note('c', 0, 4, 33, 0.9)] };
  p.patterns = { pat };
  p.patternOrder = ['pat'];
  setup(p);
  return p;
}
const play = (p: Project) => compileProject(p, { mode: 'pattern', patternId: 'pat' });
/** Lo que se oye del 808 solo, con el bombo mandando. */
function bass(p: Project): Float32Array {
  const compiled = play(p);
  compiled.channels.find((c) => c.id === 'bombo')!.volume = 0;
  return renderProject(compiled, { sampleRate: SR, tailSeconds: 0.2 }).left;
}
/** Cuánto baja, en dB, de `a` a `b` segundos detrás del beat 1. */
const drop = (wet: Float32Array, dry: Float32Array, a: number, b: number): number =>
  toDb(rms(wet, BEAT + a * SR, BEAT + b * SR) / rms(dry, BEAT + a * SR, BEAT + b * SR));
const duck = (p: Project): void => { applyCommand(p, duckCommand(p, { chain: 'insert', trackIndex: 2 }, 'bombo')!); };

describe('agacharse con el kick', () => {
  it.each([1, 0.5, 0.15])('el 808 baja 6 dB ±1 en el golpe con el bombo a %s, y vuelve', (velocity) => {
    const dry = bass(beat(velocity));
    const wet = bass(beat(velocity, duck));
    const hit = drop(wet, dry, 0.025, 0.06);
    expect(hit).toBeLessThan(-5);
    expect(hit).toBeGreaterThan(-7);
    expect(Math.abs(drop(wet, dry, 0.32, 0.45))).toBeLessThan(0.1);
    // Antes del bombo no pasa nada.
    expect(firstGap(wet.subarray(0, BEAT - 200), dry.subarray(0, BEAT - 200), 1e-6)).toBe(-1);
  });

  it('un gesto y un Deshacer, y repetirlo no pone otro', () => {
    const p = beat(1);
    const before = structuredClone(p.mixer[2]);
    const at = { chain: 'insert', trackIndex: 2 } as const;
    expect(kickChannel(p)?.id).toBe('bombo');
    const inverse = applyCommand(p, duckCommand(p, at, 'bombo')!);
    expect(p.mixer[2]!.slots[0]).toMatchObject({ kind: 'pump', midiSource: 'bombo', params: { trigger: 1, amount: 0.6 } });
    applyCommand(p, duckCommand(p, at, 'bajo')!);
    expect(p.mixer[2]!.slots.filter(Boolean)).toHaveLength(1);
    expect(p.mixer[2]!.slots[0]!.midiSource).toBe('bajo');
    applyCommand(p, duckCommand(p, at, 'bombo')!);
    applyCommand(p, inverse);
    expect(p.mixer[2]).toEqual(before);
    expect(duckCommand(p, { chain: 'channel', channelId: 'bombo' }, 'bombo')).toBeNull();
    expect(duckCommand(p, at, 'nadie')).toBeNull();
  });

  it('detrás de un limitador baja a la misma hora', () => {
    const limiter: EffectSlot = { id: 'lim', kind: 'limiter', enabled: true, mix: 1, params: { ...defaultEffectParams('limiter'), ceiling: 0 } };
    const at = (setup: (p: Project) => void): number => {
      const dry = bass(beat(1, (p) => { setup(p); }));
      const wet = bass(beat(1, (p) => { setup(p); duck(p); }));
      return firstGap(wet, dry, 0.02);
    };
    const plain = at(() => {});
    const late = at((p) => { p.mixer[2]!.slots[0] = structuredClone(limiter); });
    expect(Math.abs(late - plain)).toBeLessThan(0.002 * SR);
  });

  it('el stem del 808 sale agachado, aunque el bombo no suene en él', () => {
    const stem = (p: Project): Float32Array => {
      const compiled = play(p);
      const index = compiled.channels.findIndex((c) => c.id === 'bajo');
      return renderChannelStems(compiled, [index], { sampleRate: SR, tailSeconds: 0.2 }).results.get(index)!.left;
    };
    expect(drop(stem(beat(1, duck)), stem(beat(1)), 0.025, 0.06)).toBeCloseTo(-6, 0);
  });
});

describe('Bombeo suelto', () => {
  const clock = (loop = 0): Float64Array => new Float64Array([0, 1 / BEAT, 1, 0, loop, 4]);
  function run(params: Record<string, number>, x: Float32Array, { t = clock(), side, block = 128 }: { t?: Float64Array; side?: Float32Array; block?: number } = {}): Float32Array {
    const unit = makeFx('pump', params);
    unit.bindTransport!(t);
    return runFx(unit, x, { side, block, before: (at) => { t[0] = t[4]! > 0 ? (at / BEAT) % t[4]! : at / BEAT; } })[0];
  }

  it('con el tempo baja en cada tiempo lo que dice «Cantidad», y parado no toca nada', () => {
    const x = sine(1000, -6, 3 * BEAT);
    const y = run({ amount: 0.5, hold: 0.2 }, x);
    for (const b of [1, 2]) expect(toDb(rms(y, b * BEAT + 960, b * BEAT + 2880) / rms(x, 0, 1920))).toBeCloseTo(-6.02, 1);
    const still = clock();
    still[2] = 0;
    expect(firstGap(run({}, x, { t: still }), x, 1e-6)).toBe(-1);
  });

  it('con el audio de otra pista baja igual a −4 que a −20 dBFS', () => {
    const x = sine(1000, -6, 3 * BEAT);
    for (const db of [-4, -20]) {
      const side = new Float32Array(x.length);
      const thump = sine(60, db, 4800);
      for (let i = 0; i < thump.length; i++) side[BEAT + i] = thump[i]! * Math.exp(-i / 1500);
      const y = run({ trigger: 2, amount: 0.5, hold: 0.2, threshold: -40 }, x, { side });
      expect(toDb(rms(y, BEAT + 1920, BEAT + 3840) / rms(x, 0, 1920)), `${db}`).toBeCloseTo(-6.02, 1);
    }
  });

  it('«Agudos» a 0 baja el grave y deja lo de arriba', () => {
    const level = (hz: number): number => {
      const x = sine(hz, -6, 2 * BEAT);
      return toDb(rms(run({ amount: 0.8, hold: 0.4, highs: 0 }, x), BEAT + 2400, BEAT + 7200) / rms(x, 0, 4800));
    };
    expect(level(50)).toBeLessThan(-12);
    expect(Math.abs(level(3000))).toBeLessThan(0.1);
  });

  it('media mezcla no cancela en el corte', () => {
    const x = sine(150, -6, 2 * BEAT);
    const unit = makeFx('pump', { amount: 0, highs: 0 });
    unit.bindTransport!(clock());
    unit.blend!(0.5);
    const [y] = runFx(unit, x);
    expect(Math.abs(toDb(rms(y, BEAT) / rms(x, BEAT)))).toBeLessThan(0.1);
  });

  it('sin saltos, y casi igual en cualquier bloque', () => {
    const x = sine(100, -6, 3 * BEAT);
    const y = run({ amount: 1 }, x);
    let step = 0;
    for (let i = 1; i < y.length; i++) step = Math.max(step, Math.abs(y[i]! - y[i - 1]!));
    expect(step).toBeLessThan(0.03);
    // El tiempo cae entre dos muestras: puede ser una u otra.
    expect(firstGap(y, run({ amount: 1 }, x, { block: 37 }), 0.01)).toBe(-1);
  });
});
