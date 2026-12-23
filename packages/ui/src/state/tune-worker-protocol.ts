/**
 * Contrato entre el hilo de UI y el worker de «Afinar al tema», y el cliente que
 * lo lanza.
 *
 * La afinación corría SÍNCRONA en el renderer (`audio-edit-actions.ts`,
 * `input.process()`): el detector viejo era O(frames × lags × ventana), del orden
 * de 10^10 operaciones para una toma de 3 minutos, y la ventana se congelaba.
 * Ahora el análisis (voz, armonía, notas) y la síntesis van en
 * `tune-worker.ts`, con progreso por fases y cancelación por `terminate()`.
 *
 * Lo de aquí es puro salvo `runTuneWorker`, que recibe el constructor del
 * worker por parámetro para poder probarse en node con uno de mentira.
 */

import { formatPercent, tr, type Project, type ProjectKey, type VocalTune, type VocalTuneStyle } from '@orbit/core';
import type { TunePhase, TuneSynth, TuneToSongResult } from '@orbit/engine';

/** Opciones serializables de `tuneToSong` (sin callbacks ni la afinación previa). */
export interface TuneWorkerOptions {
  style?: VocalTuneStyle;
  retuneMs?: number;
  humanize?: number;
  keepVariation?: number;
  strength?: number;
  formantPreserve?: boolean;
  key?: ProjectKey | null;
  onsets?: number[];
  synth?: TuneSynth;
  /** Afinación anterior del clip (sus notas bloqueadas o en bypass mandan). */
  previous?: VocalTune | null;
}

export type TuneWorkerRequest =
  | {
      kind: 'tune';
      /** Instantánea del proyecto (se clona al enviarla: el worker no ve cambios). */
      project: Project;
      clipId: string;
      /** PCM del sample ORIGINAL del clip (`tuneSourceSampleId`). */
      left: Float32Array;
      right: Float32Array;
      sampleRate: number;
      options: TuneWorkerOptions;
      /** Beat sin voz, para la armonía cuando el proyecto no tiene MIDI. */
      beat?: { mono: Float32Array; sampleRate: number; firstBeatSec?: number };
    }
  | {
      kind: 'render';
      /** Re-sintetizar desde un `VocalTune` editado (la vista de notas). */
      tune: VocalTune;
      left: Float32Array;
      right: Float32Array;
      sampleRate: number;
    };

/** Lo que vuelve del worker: el resultado de `tuneToSong` sin la curva de f0. */
export type TuneWorkerResult = Omit<TuneToSongResult, 'track'>;

export type TuneWorkerResponse =
  | { kind: 'progress'; phase: TunePhase; fraction: number }
  | { kind: 'tuned'; result: TuneWorkerResult }
  | { kind: 'rendered'; left: Float32Array; right: Float32Array; synth: 'psola' | 'pvoc' }
  | { kind: 'failed'; error: string };

const PHASES: readonly TunePhase[] = ['voz', 'armonia', 'notas', 'sintesis'];

/** Peso de cada fase en la barra (la síntesis y la voz son las caras). */
const PHASE_WEIGHT: Record<TunePhase, number> = { voz: 0.35, armonia: 0.1, notas: 0.05, sintesis: 0.5 };

const PHASE_LABEL: Record<TunePhase, string> = {
  voz: tr('Analizando la voz', 'Analyzing the vocal'),
  armonia: tr('Leyendo la armonía del tema', 'Reading the song’s harmony'),
  notas: tr('Eligiendo las notas', 'Choosing the notes'),
  sintesis: tr('Afinando', 'Tuning'),
};

/** Fracción total 0..1 a partir de la fase y su avance. */
export function tuneProgressFraction(phase: TunePhase, fraction: number): number {
  let before = 0;
  for (const p of PHASES) {
    if (p === phase) break;
    before += PHASE_WEIGHT[p];
  }
  const f = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  return Math.min(1, before + PHASE_WEIGHT[phase] * f);
}

/** «Analizando la voz… 40 %»: el texto de la barra de progreso. */
export function tuneProgressLabel(phase: TunePhase, fraction: number): string {
  return `${PHASE_LABEL[phase]}… ${formatPercent(tuneProgressFraction(phase, fraction))}`;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** ¿Es un mensaje del worker con la forma que espera el cliente? */
export function isTuneWorkerResponse(v: unknown): v is TuneWorkerResponse {
  if (!isObject(v)) return false;
  switch (v.kind) {
    case 'progress':
      return (PHASES as readonly unknown[]).includes(v.phase) && typeof v.fraction === 'number';
    case 'tuned':
      return isObject(v.result) && v.result.left instanceof Float32Array && v.result.right instanceof Float32Array;
    case 'rendered':
      return v.left instanceof Float32Array && v.right instanceof Float32Array;
    case 'failed':
      return typeof v.error === 'string';
    default:
      return false;
  }
}

/** La afinación se canceló (cambió el clip, se cerró el editor): no es un error. */
export class TuneCancelledError extends Error {
  constructor() {
    super(tr('Afinación cancelada', 'Tuning cancelled'));
    this.name = 'TuneCancelledError';
  }
}

/** Lo mínimo de `Worker` que usa el cliente (para poder inyectar uno falso). */
export interface TuneWorkerLike {
  onmessage: ((e: MessageEvent<unknown>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  postMessage(message: TuneWorkerRequest, transfer: Transferable[]): void;
  terminate(): void;
}

export interface RunTuneOptions {
  onProgress?: (phase: TunePhase, fraction: number) => void;
  signal?: AbortSignal;
  /** Fábrica del worker; por defecto el de `tune-worker.ts`. */
  createWorker?: () => TuneWorkerLike;
}

function defaultWorker(): TuneWorkerLike {
  return new Worker(new URL('./tune-worker.ts', import.meta.url), { type: 'module' }) as unknown as TuneWorkerLike;
}

/** Copia los buffers que viajan (el editor sigue pintando los suyos) y lista los transferibles. */
function prepare(req: TuneWorkerRequest): { msg: TuneWorkerRequest; transfer: Transferable[] } {
  const left = req.left.slice();
  const right = req.right === req.left ? left : req.right.slice();
  const transfer: Transferable[] = [left.buffer];
  if (right !== left) transfer.push(right.buffer);
  if (req.kind === 'tune') {
    const beat = req.beat ? { ...req.beat, mono: req.beat.mono.slice() } : undefined;
    if (beat) transfer.push(beat.mono.buffer);
    return { msg: { ...req, left, right, ...(beat ? { beat } : {}) }, transfer };
  }
  return { msg: { ...req, left, right }, transfer };
}

/**
 * Lanza un worker por trabajo (terminarlo libera su copia del PCM) y resuelve
 * con su respuesta final. `signal` lo cancela: `terminate()` y
 * `TuneCancelledError`.
 */
export function runTuneWorker(
  req: TuneWorkerRequest,
  opts: RunTuneOptions = {},
): Promise<Extract<TuneWorkerResponse, { kind: 'tuned' } | { kind: 'rendered' }>> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new TuneCancelledError());
      return;
    }
    let worker: TuneWorkerLike;
    try {
      worker = (opts.createWorker ?? defaultWorker)();
    } catch (error) {
      reject(error instanceof Error ? error : new Error(tr('No se pudo arrancar el afinador.', 'Couldn’t start the tuner.')));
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
      if (!isTuneWorkerResponse(data)) {
        finish(() => reject(new Error(tr('El afinador respondió algo que no se entiende.', 'The tuner sent back something unreadable.'))));
        return;
      }
      if (data.kind === 'progress') {
        if (!done) opts.onProgress?.(data.phase, data.fraction);
        return;
      }
      if (data.kind === 'failed') finish(() => reject(new Error(data.error)));
      else finish(() => resolve(data));
    };
    worker.onerror = (event) => {
      finish(() => reject(new Error(event.message || tr('El afinador se detuvo.', 'The tuner stopped.'))));
    };
    try {
      const { msg, transfer } = prepare(req);
      worker.postMessage(msg, transfer);
    } catch (error) {
      finish(() => reject(error instanceof Error ? error : new Error(tr('No se pudo enviar el audio al afinador.', 'Couldn’t send the audio to the tuner.'))));
    }
  });
}
