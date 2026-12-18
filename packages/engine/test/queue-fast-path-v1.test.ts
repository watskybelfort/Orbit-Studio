/**
 * El fader, el pan y el mute van por el camino rápido (`mixerParam`,
 * `channelMix`, `mixerAudible`: sin recompilar). En la vista Live, un cambio
 * de patrón espera en cola (`queueSnapshot`) hasta el cierre del loop, y ese
 * proyecto en cola se compiló ANTES del gesto: al entrar, el fader volvía a su
 * valor viejo y nadie lo corregía, porque la UI ya no manda snapshot por un
 * fader. Ahora el camino rápido se aplica también al proyecto en cola, igual
 * que hacían ya `effectParam`/`effectState`.
 */

import { describe, expect, it } from 'vitest';
import { createEmptyProject } from '@orbit/core';
import { compileProject } from '../src/compile';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';
import type { CompiledProject } from '../src/protocol';

function song(): CompiledProject {
  const p = createEmptyProject('Live');
  p.tempo = 120;
  const c = compileProject(p, { mode: 'song' });
  c.lengthBeats = 4;
  c.channels.push({ id: 'c0', kind: 'synth', params: {}, volume: 0.8, pan: 0, audible: true, mixerTrack: 1 });
  return c;
}

function run(core: KernelCore, blocks: number): void {
  const l = new Float32Array(MAX_BLOCK);
  const r = new Float32Array(MAX_BLOCK);
  for (let i = 0; i < blocks; i++) core.process(l, r, MAX_BLOCK);
}

describe('queue-fast-path-v1: el camino rápido sobrevive a un cambio de patrón en cola', () => {
  it('fader y pan de pista, fader/pan/mute de canal y mute de pista se quedan tras entrar la cola', () => {
    const core = new KernelCore(44100);
    core.handleMessage({ type: 'snapshot', project: song() });
    core.handleMessage({ type: 'setLoop', start: 0, end: 4, enabled: true });
    core.handleMessage({ type: 'play', fromBeat: 0 });
    run(core, 10);
    const queued = song();
    core.handleMessage({ type: 'queueSnapshot', project: queued });
    // Los gestos llegan DESPUÉS de encolar, por el camino rápido.
    core.handleMessage({ type: 'mixerParam', trackIndex: 1, key: 'volume', value: 0.25 });
    core.handleMessage({ type: 'mixerParam', trackIndex: 1, key: 'pan', value: -0.5 });
    core.handleMessage({ type: 'channelMix', channelIndex: 0, volume: 0.3, pan: 0.4, audible: false });
    const aud = queued.mixer.map(() => true);
    aud[2] = false;
    core.handleMessage({ type: 'mixerAudible', audible: aud });
    // Un loop de 4 beats a 120 BPM son 2 s: se cruza el cierre y entra la cola.
    run(core, Math.ceil((2.5 * 44100) / MAX_BLOCK));
    const now = (core as unknown as { project: CompiledProject }).project;
    expect(now).toBe(queued);
    expect(now.mixer[1]!.volume).toBe(0.25);
    expect(now.mixer[1]!.pan).toBe(-0.5);
    expect(now.mixer[2]!.audible).toBe(false);
    expect(now.channels[0]!.volume).toBe(0.3);
    expect(now.channels[0]!.pan).toBe(0.4);
    expect(now.channels[0]!.audible).toBe(false);
    core.dispose();
  });
});
