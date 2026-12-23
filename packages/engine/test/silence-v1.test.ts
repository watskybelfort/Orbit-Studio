/**
 * «Callar ya»: Stop, y el tope de voces.
 *
 * Stop soltaba las voces, y soltar no es callar: la batería no hace caso al final de la nota, un pad seguía con su cola
 * entera, y ahora un sample puede sonar entero. Medido en la v3.24, tras Stop un crash seguía 1084 ms y un bombo 289.
 */

import { describe, expect, it } from 'vitest';
import type { KernelCore } from '../src/kernel-core';
import type { ToKernel } from '../src/protocol';
import { countAllocations } from './count-allocations';
import { compiled, corner, lastsUntil, note, peak, play, sample808, SR, voiceCount, type Part } from './voice-rig';

const STOP = 0.3;
const stop: [number, ToKernel][] = [[STOP, { type: 'stop' }]];
const samples = { grave: sample808(65, 4) };

/** Uno de cada clase de voz, en lo que más tarda en callarse. */
const PARTS: Record<string, Part> = {
  crash: { kind: 'drums', notes: [note(0, 4, 49)] },
  bombo: { kind: 'drums', notes: [note(0.4, 4, 36)] },
  'sample con cola larga': { kind: 'sampler', sampleId: 'grave', params: { release: 2 }, notes: [note(0, 4)] },
  'sample en bucle': { kind: 'sampler', sampleId: 'grave', params: { release: 2, loop: 1 }, notes: [note(0, 4)] },
  'Orbit Sub': { kind: 'sub808', notes: [note(0, 4, 36)] },
  synth: { kind: 'synth', params: { sustain: 1, release: 2 }, notes: [note(0, 4)] },
  supersaw: { kind: 'supersaw', params: { sustain: 1, release: 2 }, notes: [note(0, 4), note(0, 4, 64), note(0, 4, 67)] },
  fm: { kind: 'fm', params: { release: 2 }, notes: [note(0, 4)] },
  voz: { kind: 'vox', params: { release: 2 }, notes: [note(0, 4)] },
  prisma: { kind: 'prisma', params: { sustain: 1, release: 2 }, notes: [note(0, 4)] },
};

describe('silence-v1: Stop calla lo que suena', () => {
  it.each(Object.entries(PARTS))('%s: callado en menos de 10 ms, sin chasquido', (_, part) => {
    let voices = -1;
    const y = play(compiled([part]), 1, { samples, at: stop, each: (core) => (voices = voiceCount(core)) });
    const loud = peak(y, STOP - 0.05, STOP);
    expect(loud, 'no estaba sonando al parar').toBeGreaterThan(0.005);
    expect(lastsUntil(y, STOP, loud * 1e-3)).toBeLessThan(0.01);
    expect(voices).toBe(0);
    // Irse en 5 ms dobla la onda como mucho lo que un fundido suave de su altura, más lo que ya llevaba el sonido.
    const smooth = (6 * loud) / (0.005 * SR) ** 2 + (3 * loud * 2 * Math.PI * 65) / (0.005 * SR * SR);
    expect(corner(y, STOP, STOP + 0.02)).toBeLessThan(corner(y, STOP - 0.05, STOP) * 1.2 + smooth * 3);
  });

  it('una audición también se calla, y la cola de la reverb no', () => {
    const dry = compiled([{ kind: 'synth', params: { sustain: 1 }, notes: [note(100, 1)] }]);
    const press: [number, ToKernel] = [0, { type: 'previewNote', channelIndex: 0, key: 60, on: true }];
    const y = play(dry, 1, { at: [press, ...stop] });
    expect(peak(y, 0.2, STOP)).toBeGreaterThan(0.01);
    expect(peak(y, STOP + 0.01)).toBe(0);

    const wet = structuredClone(dry);
    wet.mixer[1]!.slots[0] = { id: 'r', kind: 'reverb', enabled: true, mix: 1, params: { decay: 3 } };
    const tail = play(wet, 1, { at: [press, ...stop] });
    expect(peak(tail, STOP + 0.1, STOP + 0.2)).toBeGreaterThan(1e-3);
  });

  it('volver a tocar enseguida no lo retrasa ni lo calla', () => {
    const c = compiled([PARTS['synth']!]);
    const clean = play(c, 0.2);
    const again = play(c, 0.6, { at: [...stop, [STOP, { type: 'play', fromBeat: 0 }]] });
    const from = Math.ceil((STOP * SR) / 128) * 128;
    // Pasados los 5 ms de la que se va, la nueva es la de siempre, muestra a muestra.
    let worst = 0;
    for (let i = 300; i < clean.length - 128; i++) worst = Math.max(worst, Math.abs(again[from + i]! - clean[i]!));
    expect(worst).toBeLessThan(1e-3);
  });

  it('callarse no aloca', () => {
    const c = compiled(Object.values(PARTS));
    let rec = { typed: 0, collections: 0, views: 0 };
    play(c, 0.5, {
      samples,
      at: stop,
      each: (core, second) => {
        if (second < STOP || second > STOP + 0.01) return;
        const l = new Float32Array(128);
        rec = countAllocations(() => core.process(l, l, 128));
        expect(rec).toEqual({ typed: 0, collections: 0, views: 0 });
      },
    });
  });
});

describe('silence-v1: el tope de voces', () => {
  /** `n` senos, uno cada `every` beats, que nadie suelta. */
  const pile = (n: number, every: number): Part => ({
    kind: 'sampler',
    sampleId: 'grave',
    params: { attack: 0.02, release: 4 },
    notes: Array.from({ length: n }, (_, i) => note(i * every, 8, 36 + (i % 36))),
  });

  it('un pasaje de más de 80 voces no deja escalones: la que sobra se va en 5 ms', () => {
    let most = 0;
    const count = (core: KernelCore): void => void (most = Math.max(most, voiceCount(core)));
    const y = play(compiled([pile(160, 0.01)]), 1, { samples, each: count });
    // Las de antes del tope (la 81 entra a los 0,4 s) contra las de después.
    expect(corner(y, 0.42, 0.8)).toBeLessThan(corner(y, 0.3, 0.4) * 3);
    expect(most).toBeLessThan(90);
  });

  it('200 notas en el mismo instante no pasan de 129 voces', () => {
    let most = 0;
    play(compiled([pile(200, 0)]), 0.1, { samples, each: (core) => (most = Math.max(most, voiceCount(core))) });
    expect(most).toBeLessThanOrEqual(129);
  });
});
