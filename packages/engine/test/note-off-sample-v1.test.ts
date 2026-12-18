/**
 * 02-H7 (auditoría 2026-12-17): el note-off iba a granularidad de BLOQUE. El
 * kernel soltaba la voz en la muestra 0 del bloque en que caía su final, así
 * que cada nota se acortaba entre 0 y 127 muestras (hasta un 5 % de un hat de
 * 1/32 a 140 BPM) y el recorte cambiaba nota a nota según dónde cayera el
 * bloque. El note-on sí era exacto.
 *
 * La prueba: la MISMA nota, desplazada unas muestras, tiene que sonar igual
 * pero desplazada. Con el fin por bloque, la release empezaba en otro sitio.
 */

import { describe, expect, it } from 'vitest';
import { applyCommand, createChannel, createEmptyProject, newId } from '@orbit/core';
import { compileProject } from '../src/compile';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';

const SR = 48000;
/** 120 BPM a 48 kHz: 24 000 muestras por beat. */
const SPB = 24000;

function render(startSamples: number, durSamples: number, loop = false): Float32Array {
  const project = createEmptyProject('off');
  project.tempo = 120;
  const ch = createChannel('synth', 0, 'Lead');
  ch.mixerTrack = 1;
  Object.assign(ch.params, { attack: 0.001, decay: 0.05, sustain: 0.8, release: 0.02 });
  applyCommand(project, { type: 'addChannel', channel: ch });
  const pid = project.patternOrder[0]!;
  applyCommand(project, {
    type: 'addNotes',
    patternId: pid,
    channelId: ch.id,
    notes: [{ id: newId(), start: startSamples / SPB, duration: durSamples / SPB, key: 69, velocity: 1, pan: 0, slide: false }],
  });
  const c = compileProject(project, { mode: 'pattern', patternId: pid });
  const k = new KernelCore(SR);
  k.handleMessage({ type: 'snapshot', project: c });
  k.handleMessage({ type: 'setLoop', start: 0, end: loop ? (startSamples + durSamples + 600) / SPB : 4, enabled: true });
  k.handleMessage({ type: 'play', fromBeat: 0 });
  const blocks = 60;
  const out = new Float32Array(blocks * MAX_BLOCK);
  const l = new Float32Array(MAX_BLOCK);
  const r = new Float32Array(MAX_BLOCK);
  for (let b = 0; b < blocks; b++) {
    k.process(l, r, MAX_BLOCK);
    out.set(l, b * MAX_BLOCK);
  }
  k.dispose();
  return out;
}

function maxShiftDiff(a: Float32Array, b: Float32Array, shift: number, upTo: number): number {
  let d = 0;
  for (let i = 0; i < upTo; i++) d = Math.max(d, Math.abs(a[i]! - b[i + shift]!));
  return d;
}

describe('note-off-sample-v1: el fin de nota cae en su muestra, no en la 0 del bloque', () => {
  it('la misma nota desplazada 37 muestras suena igual, desplazada', () => {
    const a = render(256, 2400 + 50);
    const b = render(256 + 37, 2400 + 50);
    // Con el fin por bloque: una nota soltada 37 muestras antes que la otra
    // respecto a su arranque, un error del orden de la amplitud.
    expect(maxShiftDiff(a, b, 37, 4000)).toBeLessThan(1e-5);
  });

  it('una nota que nace y muere dentro del mismo bloque ya no suena entera en release', () => {
    // 40 muestras de nota dentro de un bloque (130–170): antes se soltaba en
    // la muestra 0 de ESE bloque, o sea antes de nacer. La otra (230–270)
    // cruza el borde y se soltaba 26 muestras después de nacer.
    const a = render(130, 40);
    const b = render(130 + 100, 40);
    expect(maxShiftDiff(a, b, 100, 1500)).toBeLessThan(1e-5);
  });

  it('en el cierre del loop, la nota que acaba antes se suelta en su muestra', () => {
    // El loop cierra 600 muestras después del final de la nota, dentro del
    // mismo bloque que el final en uno de los dos casos.
    const a = render(256, 1000, true);
    const b = render(256 + 21, 1000, true);
    expect(maxShiftDiff(a, b, 21, 1500)).toBeLessThan(1e-5);
  });
});
