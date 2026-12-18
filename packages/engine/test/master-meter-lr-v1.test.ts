/**
 * El medidor del master pinta L y R por separado: el kernel emite el pico de
 * cada lado en `MeterFrame.masterPeaks` (`peaks[0]` es el mayor de los dos y
 * no basta para un medidor estéreo). Sin alocar en el worklet (`reuse`).
 */

import { describe, expect, it } from 'vitest';
import { createEmptyProject } from '@orbit/core';
import { compileProject } from '../src/compile';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';

const SR = 48000;

function coreWithClip(left: number, right: number): KernelCore {
  const p = createEmptyProject('lr');
  const c = compileProject(p, { mode: 'pattern', patternId: p.patternOrder[0]! });
  c.lengthBeats = 8;
  c.audioClips = [{ start: 0, length: 8, sampleId: 's', offset: 0, gain: 1, mixerTrack: 1, stretch: false }];
  const n = SR * 2;
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = Math.sin((2 * Math.PI * 100 * i) / SR);
    l[i] = left * s;
    r[i] = right * s;
  }
  const k = new KernelCore(SR);
  k.handleMessage({ type: 'loadSample', sampleId: 's', left: l, right: r, sampleRate: SR });
  k.handleMessage({ type: 'snapshot', project: c });
  k.handleMessage({ type: 'play', fromBeat: 0 });
  return k;
}

function run(k: KernelCore, blocks: number): void {
  const l = new Float32Array(MAX_BLOCK);
  const r = new Float32Array(MAX_BLOCK);
  for (let b = 0; b < blocks; b++) k.process(l, r, MAX_BLOCK);
}

describe('master-meter-lr-v1', () => {
  it('un audio solo por la izquierda marca L y deja R a cero', () => {
    const k = coreWithClip(0.5, 0);
    run(k, 100);
    const f = k.meterFrame();
    expect(f.masterPeaks).toBeDefined();
    expect(f.masterPeaks![0]).toBeGreaterThan(0.3);
    expect(f.masterPeaks![1]).toBe(0);
    // El pico por pista del master sigue siendo el mayor de los dos lados.
    expect(f.peaks[0]).toBeCloseTo(f.masterPeaks![0]!, 5);
    k.dispose();
  });

  it('cada lado mide lo suyo', () => {
    const k = coreWithClip(0.2, 0.6);
    run(k, 100);
    const [l, r] = k.meterFrame().masterPeaks!;
    expect(r! / l!).toBeCloseTo(3, 1);
    k.dispose();
  });

  it('con `reuse` (el worklet) es el mismo array en cada cuadro: no aloca', () => {
    const k = coreWithClip(0.5, 0.5);
    run(k, 16);
    const a = k.meterFrame(0, true).masterPeaks;
    run(k, 16);
    const b = k.meterFrame(0, true).masterPeaks;
    expect(a).toBe(b);
    k.dispose();
  });
});
