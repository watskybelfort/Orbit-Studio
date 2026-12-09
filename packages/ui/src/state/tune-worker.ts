/**
 * Worker de «Afinar al tema».
 *
 * Analiza la voz (YIN/pYIN), lee la armonía del proyecto, elige el destino de
 * cada nota y re-sintetiza (PSOLA o vocoder con formantes) FUERA del hilo de UI.
 * Recibe el PCM transferido y una instantánea del proyecto; emite progreso por
 * fases y el resultado con sus buffers transferidos. Un worker por trabajo:
 * terminarlo (al terminar o al cancelar) libera su copia del audio.
 *
 * Contrato en `tune-worker-protocol.ts`.
 */

import { renderVocalTune, tuneToSong } from '@orbit/engine';
import type { TuneWorkerRequest, TuneWorkerResponse } from './tune-worker-protocol';

interface WorkerScope {
  onmessage: ((e: MessageEvent<TuneWorkerRequest>) => void) | null;
  postMessage(message: TuneWorkerResponse, transfer?: Transferable[]): void;
  close(): void;
}

const ctx = self as unknown as WorkerScope;
const post = ctx.postMessage.bind(ctx);

ctx.onmessage = (e) => {
  const req = e.data;
  const onProgress = (phase: Extract<TuneWorkerResponse, { kind: 'progress' }>['phase'], fraction: number) =>
    post({ kind: 'progress', phase, fraction });
  try {
    const audio = { left: req.left, right: req.right, sampleRate: req.sampleRate };
    if (req.kind === 'render') {
      const out = renderVocalTune(req.tune, audio, { onProgress });
      const transfer: Transferable[] = [out.left.buffer];
      if (out.right.buffer !== out.left.buffer) transfer.push(out.right.buffer);
      post({ kind: 'rendered', left: out.left, right: out.right, synth: out.synth }, transfer);
    } else {
      const clip = req.project.clips[req.clipId];
      if (!clip) throw new Error('El clip ya no existe.');
      const { previous, ...options } = req.options;
      const result = tuneToSong(req.project, clip, audio, {
        ...options,
        ...(previous !== undefined ? { previous } : {}),
        ...(req.beat ? { beat: req.beat } : {}),
        onProgress,
      });
      // La curva de f0 no viaja: es grande y la UI no la necesita para aplicar.
      const { track: _track, ...rest } = result;
      const transfer: Transferable[] = [rest.left.buffer];
      if (rest.right.buffer !== rest.left.buffer) transfer.push(rest.right.buffer);
      post({ kind: 'tuned', result: rest }, transfer);
    }
  } catch (error) {
    post({ kind: 'failed', error: error instanceof Error ? error.message : 'El afinador no pudo con la toma.' });
  }
  ctx.close();
};
