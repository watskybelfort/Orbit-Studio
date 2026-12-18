/**
 * 02-H4 (auditoría 2026-12-17): al desmutear —o al quitar un solo, que
 * desmutea todas las pistas a la vez— salía la cola de delay/reverb CONGELADA
 * de cuando se muteó, aunque hubieran pasado minutos. Medido antes del
 * arreglo: −7,8 dBFS en los 0,1 s tras desmutear, 10 s después, casi el pico
 * que había al mutear.
 *
 * Ahora la cadena muteada drena con entrada a cero (sin sonar) hasta que su
 * salida calla, así que al volver no queda nada viejo que soltar.
 */

import { describe, expect, it } from 'vitest';
import { applyCommand, createChannel, createEmptyProject, defaultEffectParams, newId } from '@orbit/core';
import { compileProject } from '../src/compile';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';
import type { CompiledEffect, CompiledProject } from '../src/protocol';

const SR = 48000;

function delaySlot(): CompiledEffect {
  return { id: newId(), kind: 'delay', enabled: true, mix: 1, params: { ...defaultEffectParams('delay'), feedback: 0.6 } };
}

/** Un sinte con una nota corta en la pista 1; el delay va en la pista o en el canal. */
function build(where: 'track' | 'channel'): CompiledProject {
  const project = createEmptyProject('m');
  project.tempo = 120;
  const ch = createChannel('synth', 0, 'Lead');
  ch.mixerTrack = 1;
  applyCommand(project, { type: 'addChannel', channel: ch });
  const pid = project.patternOrder[0]!;
  applyCommand(project, {
    type: 'addNotes',
    patternId: pid,
    channelId: ch.id,
    notes: [{ id: newId(), start: 0, duration: 0.25, key: 60, velocity: 0.9, pan: 0, slide: false }],
  });
  const c = compileProject(project, { mode: 'pattern', patternId: pid });
  if (where === 'track') c.mixer[1]!.slots[0] = delaySlot();
  else c.channels[0]!.fx = [delaySlot()];
  return c;
}

function run(where: 'track' | 'channel', mutedSeconds: number): { before: number; after: number } {
  const c = build(where);
  const core = new KernelCore(SR);
  core.handleMessage({ type: 'snapshot', project: c });
  core.handleMessage({ type: 'setLoop', start: 0, end: 64, enabled: true });
  core.handleMessage({ type: 'play', fromBeat: 0 });
  const l = new Float32Array(MAX_BLOCK);
  const r = new Float32Array(MAX_BLOCK);
  const peak = (): number => {
    let p = 0;
    for (let i = 0; i < MAX_BLOCK; i++) p = Math.max(p, Math.abs(l[i]!), Math.abs(r[i]!));
    return p;
  };
  // 0,4 s: la nota ya soltó y el delay está en plena cola.
  let before = 0;
  for (let b = 0; b < 150; b++) {
    core.process(l, r, MAX_BLOCK);
    before = Math.max(before, peak());
  }
  const mute = (on: boolean): void => {
    if (where === 'track') {
      const aud = c.mixer.map(() => true);
      aud[1] = !on;
      core.handleMessage({ type: 'mixerAudible', audible: aud });
    } else {
      core.handleMessage({ type: 'channelMix', channelIndex: 0, volume: c.channels[0]!.volume, pan: 0, audible: !on });
    }
  };
  mute(true);
  for (let b = 0; b < (mutedSeconds * SR) / MAX_BLOCK; b++) core.process(l, r, MAX_BLOCK);
  mute(false);
  let after = 0;
  for (let b = 0; b < 40; b++) {
    core.process(l, r, MAX_BLOCK);
    after = Math.max(after, peak());
  }
  core.dispose();
  return { before, after };
}

describe('mute-tail-v1: desmutear no suelta la cola congelada de cuando se muteó', () => {
  it('pista con delay: 10 s muteada y al volver no sale nada (antes −7,8 dBFS)', () => {
    const { before, after } = run('track', 10);
    expect(before).toBeGreaterThan(0.1);
    // Con la cola corriendo, feedback 0,6 cada 0,375 s → silencio total.
    expect(after).toBeLessThan(1e-4);
  });

  it('canal con insert de delay: igual', () => {
    const { before, after } = run('channel', 10);
    expect(before).toBeGreaterThan(0.1);
    expect(after).toBeLessThan(1e-4);
  });

  it('un mute corto sigue la cola donde va, no la reinicia ni la corta', () => {
    // 0,2 s muteada: la cola de un delay al 0,6 sigue viva y sigue sonando al
    // volver, más baja que antes, igual que en una mesa.
    const { before, after } = run('track', 0.2);
    expect(after).toBeGreaterThan(1e-3);
    expect(after).toBeLessThan(before);
  });
});
