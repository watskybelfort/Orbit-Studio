/**
 * La escucha del Navegador a tempo y en tono (PRO-06): lo que se oye es lo que cae.
 *
 * Se compara contra el MISMO loop puesto como clip en el proyecto, que es la
 * única referencia que importa: si la escucha y el clip difieren, el Navegador
 * promete un sonido y suelta otro.
 */

import { describe, expect, it } from 'vitest';
import { applyCommand, createEmptyProject } from '@orbit/core';
import { compileProject } from '../src/compile';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';
import type { CompiledProject, PreviewFit } from '../src/protocol';
import { serveStretchRequests } from '../src/render/stretch-plan';

const SR = 48000;
const SRC_SR = 44100;
const LOOP_BPM = 90;
const TEMPO = 140;
/** Un compás a 140, en muestras de salida. */
const BAR = (240 / TEMPO) * SR;

/** Cuatro compases a 90: un golpe por negra y un acorde debajo. */
function loop90(bars = 4): Float32Array {
  const beat = (60 / LOOP_BPM) * SRC_SR;
  const out = new Float32Array(Math.round(bars * 4 * beat));
  for (let i = 0; i < out.length; i++) {
    const t = i / SRC_SR;
    const hit = (i % beat) / SRC_SR;
    out[i] = 0.08 * Math.sin(2 * Math.PI * 220 * t) + 0.5 * Math.exp(-hit * 18) * Math.sin(2 * Math.PI * 70 * hit);
  }
  return out;
}

function song(clip: { start: number; length: number; pitch: number } | null, seconds: number): CompiledProject {
  const p = createEmptyProject('Escucha');
  p.tempo = TEMPO;
  if (clip) {
    const playlistTrackId = Object.values(p.playlistTracks).find((t) => t.arrangementId === p.activeArrangementId)!.id;
    applyCommand(p, { type: 'registerSample', sample: { id: 's', name: 's', path: 'qa:s', hash: 's', duration: seconds } });
    applyCommand(p, {
      type: 'addClips',
      clips: [{
        id: 'c', kind: 'audio', playlistTrackId, start: clip.start, length: clip.length, muted: false,
        sampleId: 's', audioStretch: true, audioPitch: clip.pitch,
      }],
    });
  }
  return compileProject(p, { mode: 'song' });
}

function coreWith(project: CompiledProject, source: Float32Array): KernelCore {
  const core = new KernelCore(SR);
  core.handleMessage({ type: 'loadSample', sampleId: 's', left: source, right: source.slice(), sampleRate: SRC_SR });
  core.handleMessage({ type: 'snapshot', project });
  serveStretchRequests(core, (id) => core.stretchSource(id));
  return core;
}

function render(core: KernelCore, samples: number): Float32Array {
  const blocks = Math.ceil(samples / MAX_BLOCK);
  const out = new Float32Array(blocks * MAX_BLOCK);
  const l = new Float32Array(MAX_BLOCK);
  const r = new Float32Array(MAX_BLOCK);
  for (let b = 0; b < blocks; b++) {
    core.process(l, r, MAX_BLOCK);
    out.set(l, b * MAX_BLOCK);
  }
  return out;
}

const peak = (x: Float32Array, from = 0, to = x.length): number => {
  let max = 0;
  for (let i = Math.max(0, Math.floor(from)); i < Math.min(x.length, to); i++) max = Math.max(max, Math.abs(x[i]!));
  return max;
};
const firstSound = (x: Float32Array, from = 0): number => {
  for (let i = from; i < x.length; i++) if (Math.abs(x[i]!) > 1e-4) return i;
  return -1;
};
const biggestStep = (x: Float32Array, from: number, to: number): number => {
  let max = 0;
  for (let i = Math.floor(from) + 1; i < to; i++) max = Math.max(max, Math.abs(x[i]! - x[i - 1]!));
  return max;
};

const FIT: PreviewFit = { ratio: TEMPO / LOOP_BPM, pitch: 0, from: 0, period: (4 * 240) / TEMPO, atBar: true };

describe('escucha a tempo y en tono', () => {
  it.each([0, 3, -4])('un loop de 90 suena a 140 igual que el clip que queda al soltarlo (%i st)', (pitch) => {
    const source = loop90();
    const seconds = source.length / SRC_SR;
    const heard = coreWith(song(null, seconds), source);
    heard.handleMessage({ type: 'play', fromBeat: 0 });
    // Se pide a mitad del primer compás: entra en el 1 del segundo.
    const early = render(heard, BAR / 2);
    heard.handleMessage({ type: 'previewSample', sampleId: 's', gain: 1, fit: { ...FIT, pitch, period: 0 } });
    serveStretchRequests(heard, (id) => heard.stretchSource(id));
    const late = render(heard, BAR * 4.8);
    const a = new Float32Array(early.length + late.length);
    a.set(early);
    a.set(late, early.length);

    const dropped = coreWith(song({ start: 4, length: 16, pitch }, seconds), source);
    dropped.handleMessage({ type: 'play', fromBeat: 0 });
    const b = render(dropped, a.length);

    expect(peak(b)).toBeGreaterThan(0.2);
    let diff = 0;
    // Hasta el final del clip: ahí el clip se corta y la escucha acaba con el archivo.
    for (let i = 0; i < Math.min(a.length, b.length, BAR * 4.95); i++) diff = Math.max(diff, Math.abs(a[i]! - b[i]!));
    // -60 dB del pico: el clip lleva su posición en segundos y la escucha en muestras.
    expect(diff).toBeLessThan(peak(b) * 1e-3);
  });

  it('entra justo en el 1, y antes no se oye nada', () => {
    const source = loop90();
    const core = coreWith(song(null, 1), source);
    core.handleMessage({ type: 'play', fromBeat: 1.3 });
    core.handleMessage({ type: 'previewSample', sampleId: 's', gain: 1, fit: FIT });
    const out = render(core, BAR * 1.5);
    const one = ((4 - 1.3) * 60 * SR) / TEMPO;
    expect(firstSound(out)).toBeGreaterThanOrEqual(Math.floor(one));
    expect(firstSound(out) - one).toBeLessThan(0.002 * SR);
  });

  it('con el tema parado suena ya', () => {
    const core = coreWith(song(null, 1), loop90());
    core.handleMessage({ type: 'previewSample', sampleId: 's', gain: 1, fit: FIT });
    expect(firstSound(render(core, 2048))).toBeLessThan(0.002 * SR);
  });

  it('en bucle sigue en el compás, vuelta tras vuelta, sin clic', () => {
    const source = loop90(1);
    const core = coreWith(song(null, 1), source);
    core.handleMessage({ type: 'play', fromBeat: 0 });
    core.handleMessage({ type: 'previewSample', sampleId: 's', gain: 1, fit: { ...FIT, period: 240 / TEMPO } });
    const out = render(core, BAR * 9);
    const inside = biggestStep(out, BAR * 1.2, BAR * 1.9);
    for (let bar = 1; bar < 9; bar++) {
      let diff = 0;
      for (let i = 2000; i < BAR - 2000; i += 7) diff = Math.max(diff, Math.abs(out[Math.round(bar * BAR) + i]! - out[i]!));
      expect(diff, `compás ${bar}`).toBeLessThan(0.02);
      expect(biggestStep(out, bar * BAR - 40, bar * BAR + 40), `vuelta ${bar}`).toBeLessThan(Math.max(0.02, inside * 1.5));
    }
  });

  it('la anacrusa va delante: entra por el 1 del archivo y no por su principio', () => {
    // Un beat de anacrusa marcado a 0,9 y el resto a cero, salvo un pulso en el 1.
    const beat = Math.round((60 / TEMPO) * SRC_SR);
    const source = new Float32Array(beat * 4);
    source.fill(0.9, 0, beat);
    source.fill(0.3, beat, beat * 2);
    const core = coreWith(song(null, 1), source);
    core.handleMessage({
      type: 'previewSample', sampleId: 's', gain: 1,
      fit: { ratio: 1, pitch: 0, from: 60 / TEMPO, period: 240 / TEMPO, atBar: true },
    });
    const out = render(core, BAR * 1.1);
    const at = (beats: number): number => out[Math.round((beats * 60 * SR) / TEMPO)]!;
    expect(at(0.5)).toBeCloseTo(0.3, 2);
    expect(at(1.5)).toBeCloseTo(0, 2);
    expect(at(3.5)).toBeCloseTo(0.9, 2);
    expect(at(4.2)).toBeCloseTo(0.3, 2);
  });

  it('si el cursor salta o se le da a Play, vuelve a esperar al compás', () => {
    const core = coreWith(song(null, 1), loop90());
    core.handleMessage({ type: 'previewSample', sampleId: 's', gain: 1, fit: FIT });
    render(core, BAR * 0.4);
    core.handleMessage({ type: 'play', fromBeat: 2 });
    const out = render(core, BAR);
    expect(peak(out, 0.03 * SR, BAR / 2 - 200)).toBeLessThan(1e-4);
    expect(firstSound(out, Math.round(BAR / 2 - 100)) - BAR / 2).toBeLessThan(0.002 * SR);
  });

  it('callar o cambiar de sonido no hace clic', () => {
    const source = new Float32Array(SRC_SR).fill(0.5);
    const core = coreWith(song(null, 1), source);
    core.handleMessage({ type: 'previewSample', sampleId: 's', gain: 1 });
    render(core, 4096);
    core.handleMessage({ type: 'stopPreviewSample' });
    const out = render(core, 4096);
    expect(out[0]!).toBeCloseTo(0.5, 2);
    expect(biggestStep(out, 0, out.length)).toBeLessThan(0.01);
    expect(peak(out, 2000)).toBeLessThan(1e-4);
  });
});
