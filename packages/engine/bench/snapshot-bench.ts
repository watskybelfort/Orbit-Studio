/**
 * Lo que le cuesta al HILO DE AUDIO recibir un snapshot, en ms: deserializar el
 * mensaje (con objetos por nota y empaquetado, `src/snapshot-pack.ts`) y
 * aplicarlo. Un bloque de 128 muestras a 48 kHz dura 2,67 ms.
 *
 *   npx tsx packages/engine/bench/snapshot-bench.ts
 *
 * `v8.deserialize` es el mismo formato que usa el clonado de `postMessage`; el
 * buffer de notas va aparte porque se transfiere, no se deserializa.
 */
import { deserialize, serialize } from 'node:v8';
import { KernelCore } from '../src/kernel-core';
import { packForKernel } from '../src/snapshot-pack';
import type { CompiledProject } from '../src/protocol';

const CHANNELS = 16;

function project(notes: number): CompiledProject {
  return {
    tempo: 140,
    lengthBeats: 384,
    channels: Array.from({ length: CHANNELS }, (_, i) => ({
      id: `c${i}`, kind: 'synth' as const, params: { cutoff: 4000, release: 0.1, attack: 0.01, decay: 0.2 },
      volume: 0.7, pan: 0, audible: true, mixerTrack: 0,
    })),
    events: Array.from({ length: notes }, (_, i) => ({
      start: (i * 384) / notes, duration: 0.23, key: 48 + (i % 24), velocity: 0.5 + (i % 7) * 0.07,
      pan: 0, slide: false, channelIndex: i % CHANNELS,
    })),
    audioClips: [],
    automation: Array.from({ length: 8 }, (_, i) => ({
      startBeat: 0, step: 0.125, values: Array.from({ length: 1025 }, (_, j) => (j % 91) / 91),
      target: { scope: 'channelMix' as const, channelIndex: i, key: 'volume' as const },
    })),
    lfos: [],
    mixer: [{
      id: 'master', volume: 1, pan: 0, stereoWidth: 1, eqLow: 0, eqMid: 0, eqHigh: 0,
      audible: true, slots: [], routeTo: null, sends: [],
    }],
    mixerOrder: [0],
  };
}

function median(run: () => void, rounds = 41): string {
  const times: number[] = [];
  for (let i = 0; i < rounds; i++) {
    const t0 = performance.now();
    run();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return times[rounds >> 1]!.toFixed(2);
}

for (const notes of [1500, 4500, 12000]) {
  const compiled = project(notes);
  const loose = serialize(compiled);
  const packed = packForKernel(compiled).project;
  const small = serialize({
    ...packed,
    packedEvents: undefined,
    automation: packed.automation.map((a) => ({ ...a, values: undefined })),
  });
  const core = new KernelCore(48000);
  console.log(
    `${notes} notas · objetos ${median(() => deserialize(loose))} ms · empaquetado ${median(() => deserialize(small))} ms · ` +
      `aplicar ${median(() => core.handleMessage({ type: 'snapshot', project: packed }))} ms`,
  );
}
