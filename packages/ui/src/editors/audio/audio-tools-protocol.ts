/**
 * Contrato del worker de las herramientas del Editor de audio que NO son
 * «Afinar al tema» (esa tiene el suyo, `state/tune-worker-protocol.ts`):
 *
 * - `harmony`: leer la armonía del tema (MIDI de los patrones o, sin MIDI, el
 *   audio del beat) para proponer la tonalidad y decir los acordes en palabras
 *   ANTES de afinar. El croma de un beat de 3 min es un par de segundos de FFT:
 *   en el hilo de UI congelaba la ventana.
 * - `curve`: la curva de tono de la toma para la vista de notas (al reabrir un
 *   proyecto no está: el `VocalTune` guarda las notas, no los 30 000 frames).
 * - `correct`: la «Corrección simple» (la de antes: cromática o escala, fuerza y
 *   transponer), que corría `correctPitch` SÍNCRONO en el renderer.
 *
 * Puro salvo `runAudioToolWorker`, que recibe la fábrica del worker por
 * parámetro para probarse en node con uno de mentira.
 */

import { tr, type Project } from '@orbit/core';
import type { HarmonyAnalysis } from '@orbit/engine';
import { TuneCancelledError } from '../../state/tune-worker-protocol';
import type { PitchCurve } from './vocal-notes-model';

/** Opciones serializables de `correctPitch` (sin la pista ni la curva). */
export interface CorrectOptions {
  strength: number;
  transpose: number;
  /** Clases de altura permitidas; ausente = cromática. */
  scale?: number[];
}

export type AudioToolRequest =
  | {
      kind: 'harmony';
      /** Instantánea del proyecto (se clona al enviarla). */
      project: Project;
      /** Beat sin voz, para cuando el proyecto no tiene MIDI. */
      beat?: { mono: Float32Array; sampleRate: number; firstBeatSec: number };
    }
  | { kind: 'curve'; left: Float32Array; right: Float32Array; sampleRate: number }
  | { kind: 'correct'; left: Float32Array; right: Float32Array; sampleRate: number; options: CorrectOptions };

export type AudioToolResponse =
  | { kind: 'harmony'; harmony: HarmonyAnalysis | null }
  | { kind: 'curve'; curve: PitchCurve }
  | { kind: 'corrected'; left: Float32Array; right: Float32Array }
  | { kind: 'failed'; error: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** ¿Es una respuesta del worker con la forma que espera el cliente? */
export function isAudioToolResponse(v: unknown): v is AudioToolResponse {
  if (!isObject(v)) return false;
  switch (v.kind) {
    case 'harmony':
      return v.harmony === null || (isObject(v.harmony) && Array.isArray(v.harmony.chords));
    case 'curve':
      return (
        isObject(v.curve) &&
        v.curve.cents instanceof Float32Array &&
        typeof v.curve.hopSec === 'number' &&
        typeof v.curve.offsetSec === 'number'
      );
    case 'corrected':
      return v.left instanceof Float32Array && v.right instanceof Float32Array;
    case 'failed':
      return typeof v.error === 'string';
    default:
      return false;
  }
}

/** Lo mínimo de `Worker` que usa el cliente. */
export interface AudioToolWorkerLike {
  onmessage: ((e: MessageEvent<unknown>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  postMessage(message: AudioToolRequest, transfer: Transferable[]): void;
  terminate(): void;
}

export interface RunAudioToolOptions {
  signal?: AbortSignal;
  createWorker?: () => AudioToolWorkerLike;
}

function defaultWorker(): AudioToolWorkerLike {
  return new Worker(new URL('./audio-tools-worker.ts', import.meta.url), {
    type: 'module',
  }) as unknown as AudioToolWorkerLike;
}

/** Copia lo que viaja (el editor sigue pintando sus buffers) y lista los transferibles. */
function prepare(req: AudioToolRequest): { msg: AudioToolRequest; transfer: Transferable[] } {
  if (req.kind === 'harmony') {
    if (!req.beat) return { msg: req, transfer: [] };
    const mono = req.beat.mono.slice();
    return { msg: { ...req, beat: { ...req.beat, mono } }, transfer: [mono.buffer] };
  }
  const left = req.left.slice();
  const right = req.right === req.left ? left : req.right.slice();
  const transfer: Transferable[] = [left.buffer];
  if (right !== left) transfer.push(right.buffer);
  return { msg: { ...req, left, right }, transfer };
}

type Expected<K extends AudioToolRequest['kind']> = K extends 'harmony'
  ? Extract<AudioToolResponse, { kind: 'harmony' }>
  : K extends 'curve'
    ? Extract<AudioToolResponse, { kind: 'curve' }>
    : Extract<AudioToolResponse, { kind: 'corrected' }>;

const EXPECTED_KIND: Record<AudioToolRequest['kind'], AudioToolResponse['kind']> = {
  harmony: 'harmony',
  curve: 'curve',
  correct: 'corrected',
};

/**
 * Un worker por trabajo (terminarlo libera su copia del audio). `signal` lo
 * cancela con `TuneCancelledError`, la misma que el afinador: quien llama ya
 * sabe que cancelar no es un fallo.
 */
export function runAudioToolWorker<R extends AudioToolRequest>(
  req: R,
  opts: RunAudioToolOptions = {},
): Promise<Expected<R['kind']>> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new TuneCancelledError());
      return;
    }
    let worker: AudioToolWorkerLike;
    try {
      worker = (opts.createWorker ?? defaultWorker)();
    } catch (error) {
      reject(error instanceof Error ? error : new Error(tr('No se pudo arrancar el análisis.', 'Could not start the analysis.')));
      return;
    }
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      opts.signal?.removeEventListener('abort', onAbort);
      worker.terminate();
      fn();
    };
    const onAbort = () => finish(() => reject(new TuneCancelledError()));
    opts.signal?.addEventListener('abort', onAbort);
    worker.onmessage = (event) => {
      const data = event.data;
      if (!isAudioToolResponse(data)) {
        finish(() => reject(new Error(tr('El análisis respondió algo que no se entiende.', 'The analysis replied with something that cannot be understood.'))));
        return;
      }
      if (data.kind === 'failed') {
        finish(() => reject(new Error(data.error)));
        return;
      }
      if (data.kind !== EXPECTED_KIND[req.kind]) {
        finish(() => reject(new Error(tr('El análisis devolvió otra cosa.', 'The analysis returned something else.'))));
        return;
      }
      finish(() => resolve(data as Expected<R['kind']>));
    };
    worker.onerror = (event) => {
      finish(() => reject(new Error(event.message || tr('El análisis se detuvo.', 'The analysis stopped.'))));
    };
    try {
      const { msg, transfer } = prepare(req);
      worker.postMessage(msg, transfer);
    } catch (error) {
      finish(() => reject(error instanceof Error ? error : new Error(tr('No se pudo enviar el audio al análisis.', 'Could not send the audio to the analysis.'))));
    }
  });
}
