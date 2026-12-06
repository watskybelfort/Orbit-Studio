/**
 * Worker de IA: corre Whisper y Demucs fuera del hilo del main.
 *
 * Una inferencia de Demucs son segundos de CPU seguidos; en el hilo del main
 * congelarían el IPC de toda la app (guardar, la colaboración, el puente de
 * Claude). En un `worker_thread` el main sigue respondiendo y onnxruntime
 * reparte el trabajo en sus propios hilos nativos.
 *
 * Los trabajos van de uno en uno (los encola el main): dos separaciones a la
 * vez solo se pelearían por los mismos núcleos y por la memoria.
 */

import { parentPort } from 'node:worker_threads';
import { separate, transcribe } from './inference';
import type { AiWorkerInbound, AiWorkerOutbound } from './ai-protocol';

const port = parentPort;
if (!port) throw new Error('ai-worker se carga como worker_thread');

const controllers = new Map<string, AbortController>();

function post(msg: AiWorkerOutbound, transfer: ArrayBuffer[] = []): void {
  port!.postMessage(msg, transfer);
}

port.on('message', (msg: AiWorkerInbound) => {
  if (msg.kind === 'cancel') {
    controllers.get(msg.jobId)?.abort();
    return;
  }
  const ctrl = new AbortController();
  controllers.set(msg.jobId, ctrl);
  // Progreso a como mucho ~1 % por mensaje: no inundar el IPC.
  let lastSent = -1;
  const onProgress = (fraction: number) => {
    const step = Math.floor(fraction * 100);
    if (step === lastSent) return;
    lastSent = step;
    post({ kind: 'progress', jobId: msg.jobId, fraction });
  };
  void (async () => {
    try {
      if (msg.kind === 'transcribe') {
        const res = await transcribe(msg.modelRoot, msg.model, msg.pcm, {
          language: msg.language,
          onProgress,
          signal: ctrl.signal,
        });
        post({ kind: 'transcribed', jobId: msg.jobId, ...res });
      } else {
        const stems = await separate(msg.modelRoot, msg.left, msg.right, { onProgress, signal: ctrl.signal });
        const transfer = Object.values(stems).flatMap(([l, r]) => [l.buffer as ArrayBuffer, r.buffer as ArrayBuffer]);
        post({ kind: 'separated', jobId: msg.jobId, stems }, transfer);
      }
    } catch (err) {
      post({ kind: 'failed', jobId: msg.jobId, error: err instanceof Error ? err.message : String(err) });
    } finally {
      controllers.delete(msg.jobId);
    }
  })();
});
