/**
 * El snapshot empaquetado (`snapshot-pack.ts`) suena EXACTAMENTE igual que el
 * de objetos y no obliga al hilo de audio a deserializar una nota por objeto.
 */
import { describe, expect, it } from 'vitest';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';
import { EVENT_STRIDE, packEvents, packForKernel } from '../src/snapshot-pack';
import type { CompiledNoteEvent, CompiledProject } from '../src/protocol';

const SR = 48000;

function project(): CompiledProject {
  const events: CompiledNoteEvent[] = [];
  for (let i = 0; i < 64; i++) {
    events.push({
      start: i * 0.25 + (i % 2) * 0.03125,
      duration: 0.2 + (i % 3) * 0.1,
      key: 48 + (i % 12),
      velocity: 0.5 + (i % 5) * 0.1,
      pan: (i % 3) * 0.3 - 0.3,
      slide: i % 7 === 3,
      channelIndex: i % 2,
    });
  }
  const channel = (id: string) => ({
    id, kind: 'synth' as const, params: { cutoff: 4000, release: 0.1 }, volume: 0.7, pan: 0, audible: true, mixerTrack: 0,
  });
  return {
    tempo: 140,
    lengthBeats: 16,
    channels: [channel('a'), channel('b')],
    events,
    audioClips: [],
    automation: [{
      startBeat: 0, step: 0.125, values: Array.from({ length: 129 }, (_, i) => 0.3 + (i % 17) / 30),
      target: { scope: 'channelMix', channelIndex: 0, key: 'volume' },
    }],
    lfos: [],
    mixer: [{
      id: 'master', volume: 1, pan: 0, stereoWidth: 1, eqLow: 0, eqMid: 0, eqHigh: 0,
      audible: true, slots: [], routeTo: null, sends: [],
    }],
    mixerOrder: [0],
  };
}

function render(p: CompiledProject, queued = false): Float32Array {
  const core = new KernelCore(SR);
  if (queued) {
    core.handleMessage({ type: 'queueSnapshot', project: p });
  } else core.handleMessage({ type: 'snapshot', project: p });
  core.handleMessage({ type: 'play', fromBeat: 3.1 });
  const blocks = Math.floor((SR * 4) / MAX_BLOCK);
  const out = new Float32Array(blocks * MAX_BLOCK * 2);
  const l = new Float32Array(MAX_BLOCK);
  const r = new Float32Array(MAX_BLOCK);
  for (let b = 0; b < blocks; b++) {
    core.process(l, r, MAX_BLOCK);
    out.set(l, b * MAX_BLOCK * 2);
    out.set(r, b * MAX_BLOCK * 2 + MAX_BLOCK);
  }
  core.dispose();
  return out;
}

describe('snapshot empaquetado', () => {
  it('suena bit a bit igual que con objetos, directo y en cola', () => {
    const loose = render(project());
    expect(loose.some((v) => Math.abs(v) > 0.01)).toBe(true);
    const sent = () => {
      const { project: p, transfer } = packForKernel(project());
      return structuredClone(p, { transfer: transfer as ArrayBuffer[] });
    };
    expect(Buffer.from(render(sent()).buffer).equals(Buffer.from(loose.buffer))).toBe(true);
    expect(Buffer.from(render(sent(), true).buffer).equals(Buffer.from(render(project(), true).buffer))).toBe(true);
  });

  it('viaja sin objetos por nota y transfiriendo los buffers, sin tocar el original', () => {
    const original = project();
    const { project: p, transfer } = packForKernel(original);
    expect(p.events).toHaveLength(0);
    expect(p.packedEvents).toHaveLength(64 * EVENT_STRIDE);
    expect(p.packedEvents).toEqual(packEvents(original.events));
    expect(transfer).toHaveLength(2); // notas + una curva
    structuredClone(p, { transfer: transfer as ArrayBuffer[] });
    expect(original.events).toHaveLength(64);
    expect(original.automation[0]!.values).toHaveLength(129);
  });
});
