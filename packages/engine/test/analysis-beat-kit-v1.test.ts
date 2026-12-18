/**
 * N-06 (crítico externo, ronda 2): un beat de trap a 140 con el 808 en Do,
 * hecho con el kit de «Nuevo beat» (kick, clap, hat, open hat y 808 de la
 * librería de fábrica), se exportó y al importarlo el clip decía
 * «70 · Do#»: la mitad del tempo y un semitono arriba. Esa etiqueta es la que
 * usa «Cuadrar al proyecto».
 *
 * Aquí el beat no es sintético: se renderiza con el MOTOR y los samples REALES
 * del kit, y se pasa por el mismo `analyzeStereo` que la importación. Las dos
 * variantes son las que, antes del arreglo, reproducían el fallo: notas de 808
 * de media negra (Do# menor, afinación medida −49 cents) y bombo con hats en
 * semicorcheas (70 BPM).
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyCommand, createChannel, createEmptyProject, newId, type Note } from '@orbit/core';
import { compileProject } from '../src/compile';
import { renderProject } from '../src/render/offline';
import { analyzeStereo, NOTE_NAMES } from '../src/analysis/index';

const SAMPLE_RATE = 44100;
/** El renderer decodifica a 48 kHz: es la frecuencia que ve el análisis al importar. */
const OUT_RATE = 48000;
const KIT = [
  'drums/trap/kick-01.wav',
  'drums/trap/clap-01.wav',
  'drums/trap/hat-01.wav',
  'drums/trap/openhat-01.wav',
  '808s/808-C-long.wav',
] as const;

/** WAV PCM de 16 bits mono, que es como vienen los samples del pack. */
function readWav(rel: string): Float32Array {
  const bytes = readFileSync(new URL(`../../sound-library/factory/${rel}`, import.meta.url));
  let at = 12;
  while (at + 8 <= bytes.length) {
    const id = bytes.toString('ascii', at, at + 4);
    const size = bytes.readUInt32LE(at + 4);
    if (id === 'data') {
      const out = new Float32Array(size / 2);
      for (let i = 0; i < out.length; i++) out[i] = bytes.readInt16LE(at + 8 + 2 * i) / 32768;
      return out;
    }
    at += 8 + size + (size & 1);
  }
  throw new Error(`sin datos: ${rel}`);
}

const note = (start: number, duration: number): Note => ({
  id: newId(),
  start,
  duration,
  key: 60,
  velocity: 0.8,
  pan: 0,
  slide: false,
});

interface BeatSpec {
  kicks: number[];
  hatStep: number;
  /** Duración de cada nota del 808, en negras. */
  bassLength: number;
  bars: number;
}

/** El beat de 140 con el kit de «Nuevo beat»: clap en el 3, 808 en Do con el bombo. */
function renderBeat(spec: BeatSpec) {
  const project = createEmptyProject();
  project.tempo = 140;
  const patternId = project.patternOrder[0]!;
  const samples = new Map<string, { left: Float32Array; right: Float32Array; rate: number }>();
  const ids = KIT.map((file, index) => {
    const channel = createChannel('sampler', index, file);
    channel.sampleId = file;
    if (file.startsWith('808s/')) channel.volume = 0.9; // gainSuggestion del manifest
    applyCommand(project, { type: 'addChannel', channel });
    const pcm = readWav(file);
    samples.set(file, { left: pcm, right: pcm, rate: SAMPLE_RATE });
    return channel.id;
  });
  const notes: Note[][] = KIT.map(() => []);
  for (let bar = 0; bar < spec.bars; bar++) {
    const t = bar * 4;
    for (const k of spec.kicks) notes[0]!.push(note(t + k, 0.25));
    notes[1]!.push(note(t + 2, 0.25));
    for (let h = 0; h < 4 / spec.hatStep; h++) notes[2]!.push(note(t + h * spec.hatStep, 0.25));
    notes[3]!.push(note(t + 3.5, 0.25));
    for (const b of [0, 1.5, 2.75]) notes[4]!.push(note(t + b, spec.bassLength));
  }
  notes.forEach((list, i) => applyCommand(project, { type: 'addNotes', patternId, channelId: ids[i]!, notes: list }));
  const render = renderProject(compileProject(project, { mode: 'pattern', patternId }), {
    sampleRate: OUT_RATE,
    tailSeconds: 1,
    endBeat: spec.bars * 4,
    samples,
  });
  return analyzeStereo(render.left, render.right, OUT_RATE);
}

// Diez compases del motor con cinco samplers y el análisis completo: ~2 s por
// beat en una máquina normal. 30 s deja margen a la CI de Windows sin tapar
// una regresión de rendimiento de verdad (el p50 de la suite es de 2 ms).
const RENDER_TIMEOUT = 30_000;

describe('N-06: el beat del kit de «Nuevo beat» se etiqueta bien al importarlo', () => {
  it('808 de media negra: Do, no Do#, y sin afinación inventada', { timeout: RENDER_TIMEOUT }, () => {
    const analysis = renderBeat({ kicks: [0, 2.5], hatStep: 0.5, bassLength: 0.5, bars: 10 });
    expect(analysis.key, 'sin tonalidad').not.toBeNull();
    expect(NOTE_NAMES[analysis.key!.root]).toBe('C');
    // El kit está a La 440: el bombo afinado a su aire (Sol#+41) y los picos
    // de la palmada no pueden correr la rejilla de semitonos.
    expect(Math.abs(analysis.key!.tuningCents)).toBeLessThanOrEqual(5);
  });

  it('808 largo con el bombo y los hats de siempre: también Do', { timeout: RENDER_TIMEOUT }, () => {
    const analysis = renderBeat({ kicks: [0, 1.5, 2.75], hatStep: 0.5, bassLength: 1.25, bars: 4 });
    expect(NOTE_NAMES[analysis.key!.root]).toBe('C');
    expect(Math.abs(analysis.key!.tuningCents)).toBeLessThanOrEqual(5);
  });
});
