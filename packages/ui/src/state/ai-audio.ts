/**
 * Audio para la IA local: los bytes de un sample decodificados a la frecuencia
 * que pide cada modelo (16 kHz mono para Whisper, 44.1 kHz estéreo para
 * Demucs).
 *
 * `decodeAudioData` en un OfflineAudioContext remuestrea al `sampleRate` del
 * contexto con el remuestreador del navegador (sinc con ventana), así que no
 * hace falta uno propio: basta con un contexto por frecuencia.
 */

import { readSampleBytes } from '../browser/sample-io';
import { tr } from '@orbit/core';

const contexts = new Map<number, OfflineAudioContext>();

function contextAt(rate: number): OfflineAudioContext {
  let ctx = contexts.get(rate);
  if (!ctx) {
    const Ctor = globalThis.OfflineAudioContext;
    if (typeof Ctor !== 'function') throw new Error(tr('Este entorno no puede decodificar audio.', 'This environment can’t decode audio.'));
    ctx = new Ctor(1, 1, rate);
    contexts.set(rate, ctx);
  }
  return ctx;
}

/** Lee y decodifica un sample del proyecto a `rate`. */
export async function decodeSampleAt(path: string, rate: number): Promise<AudioBuffer> {
  const bytes = await readSampleBytes(path);
  if (!bytes) throw new Error(tr('No se pudo leer el audio del sample.', 'Couldn’t read the sample’s audio.'));
  const decoded = await contextAt(rate).decodeAudioData(bytes);
  if (decoded.length === 0) throw new Error(tr('El audio está vacío.', 'The audio is empty.'));
  return decoded;
}

/** Baja a mono (media de canales) en un buffer nuevo. */
export function toMono(buffer: AudioBuffer): Float32Array {
  const out = new Float32Array(buffer.length);
  const n = buffer.numberOfChannels;
  for (let c = 0; c < n; c++) {
    const ch = buffer.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i]! += ch[i]! / n;
  }
  return out;
}

/** L y R como buffers propios (un mono se duplica). */
export function toStereo(buffer: AudioBuffer): [Float32Array, Float32Array] {
  const left = new Float32Array(buffer.getChannelData(0));
  const right = new Float32Array(buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : buffer.getChannelData(0));
  return [left, right];
}

let jobCounter = 0;
/** Id de trabajo de IA (lo que acepta el main: [A-Za-z0-9_-]). */
export function newAiJobId(prefix: string): string {
  jobCounter++;
  return `${prefix}-${Date.now().toString(36)}-${jobCounter}`;
}
