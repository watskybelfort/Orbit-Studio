/**
 * Lado main de la IA local: los canales IPC `ai:*`, la carpeta de modelos y el
 * worker que ejecuta la inferencia.
 *
 * El renderer pide; aquí se valida TODO lo que llega (un renderer
 * comprometido no puede pedir un modelo que no está en el catálogo, un idioma
 * inventado ni mandar 2 GB de audio) y se encola: un trabajo de IA cada vez.
 *
 * El worker se crea al primer trabajo y se apaga tras un rato sin uso: un
 * Whisper cargado son ~600 MB de RAM que no tienen por qué quedarse ocupados
 * mientras se produce.
 */

import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { tr } from '@orbit/core';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { AI_MODEL_IDS, AI_MODELS, isAiModelId, modelBytes, type AiModelId } from './model-catalog';
import { createModelStore, type ModelStore } from './model-store';
import { checkJobId, checkPcm, explainAiError, isAiLanguage, MAX_SEPARATE_SAMPLES, MAX_TRANSCRIBE_SAMPLES } from './ai-guards';
import type { AiJobRequest, AiWorkerOutbound } from './ai-protocol';

const IDLE_SHUTDOWN_MS = 5 * 60_000;

interface Pending {
  sender: WebContents;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
}

export function registerAiIpc(opts: { userData: string; workerPath: string }): void {
  const store: ModelStore = createModelStore(join(opts.userData, 'models'));
  const downloads = new Map<AiModelId, AbortController>();

  let worker: Worker | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const pending = new Map<string, Pending>();
  /** Cola: un trabajo cada vez. */
  let chain: Promise<unknown> = Promise.resolve();

  function failAll(error: Error): void {
    for (const p of pending.values()) p.reject(error);
    pending.clear();
  }

  function ensureWorker(): Worker {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (worker) return worker;
    const w = new Worker(opts.workerPath);
    w.on('message', (msg: AiWorkerOutbound) => {
      const job = pending.get(msg.jobId);
      if (!job) return;
      if (msg.kind === 'progress') {
        if (!job.sender.isDestroyed()) job.sender.send('ai:progress', { jobId: msg.jobId, fraction: msg.fraction });
        return;
      }
      pending.delete(msg.jobId);
      if (msg.kind === 'failed') job.reject(new Error(explainAiError(msg.error)));
      else if (msg.kind === 'transcribed') job.resolve({ language: msg.language, model: msg.model, words: msg.words });
      else job.resolve(msg.stems);
      scheduleIdle();
    });
    w.on('error', (err) => {
      failAll(new Error(explainAiError(err instanceof Error ? err.message : String(err))));
      worker = null;
    });
    w.on('exit', (code) => {
      if (pending.size) failAll(new Error(tr(`El motor de IA se detuvo (código ${code})`, `The AI engine stopped (code ${code})`)));
      worker = null;
    });
    worker = w;
    return w;
  }

  function scheduleIdle(): void {
    if (pending.size || idleTimer) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (!pending.size && worker) {
        void worker.terminate();
        worker = null;
      }
    }, IDLE_SHUTDOWN_MS);
  }

  /** Trabajos cancelados mientras esperaban turno en la cola. */
  const cancelled = new Set<string>();

  // Sin transferir buffers al worker: lo que llega por IPC puede ser una vista
  // sobre un buffer compartido (L y R del mismo AudioBuffer), y transferir uno
  // dejaría al otro vacío. La copia es de unos MB y una vez por trabajo.
  function run<T>(event: IpcMainInvokeEvent, req: AiJobRequest, transfer: ArrayBuffer[]): Promise<T> {
    const job = chain.then(
      () =>
        new Promise<T>((resolve, reject) => {
          if (cancelled.delete(req.jobId)) {
            reject(new Error(tr('Cancelado', 'Cancelled')));
            return;
          }
          pending.set(req.jobId, { sender: event.sender, resolve: resolve as (v: unknown) => void, reject });
          ensureWorker().postMessage(req, transfer);
        }),
    );
    chain = job.catch(() => undefined);
    return job;
  }

  async function requireInstalled(id: AiModelId): Promise<void> {
    const s = await store.status(id);
    if (!s.installed) throw new Error(tr(
        `Falta descargar el modelo «${AI_MODELS[id].label}» (Ajustes → IA local).`,
        `The “${AI_MODELS[id].labelEn}” model hasn't been downloaded (Settings → Local AI).`,
      ));
  }

  ipcMain.handle('ai:models', async () => {
    return Promise.all(
      AI_MODEL_IDS.map(async (id) => {
        const spec = AI_MODELS[id];
        const status = await store.status(id);
        return {
          ...status,
          label: tr(spec.label, spec.labelEn),
          purpose: tr(spec.purpose, spec.purposeEn),
          license: spec.license,
          repo: spec.repo,
          bytesTotal: modelBytes(spec),
          downloading: downloads.has(id),
        };
      }),
    );
  });

  ipcMain.handle('ai:download', async (event, id: unknown) => {
    if (!isAiModelId(id)) throw new Error(tr('Modelo desconocido', 'Unknown model'));
    const ctrl = downloads.get(id) ?? new AbortController();
    downloads.set(id, ctrl);
    let lastPct = -1;
    try {
      return await store.download(
        id,
        (p) => {
          const pct = Math.floor((p.bytesDone / p.bytesTotal) * 200); // pasos de 0.5 %
          if (pct === lastPct || event.sender.isDestroyed()) return;
          lastPct = pct;
          event.sender.send('ai:download-progress', p);
        },
        ctrl.signal,
      );
    } finally {
      downloads.delete(id);
    }
  });

  ipcMain.handle('ai:cancelDownload', async (_event, id: unknown) => {
    if (!isAiModelId(id)) throw new Error(tr('Modelo desconocido', 'Unknown model'));
    downloads.get(id)?.abort(new Error(tr('Descarga cancelada', 'Download cancelled')));
    return true;
  });

  ipcMain.handle('ai:remove', async (_event, id: unknown) => {
    if (!isAiModelId(id)) throw new Error(tr('Modelo desconocido', 'Unknown model'));
    return store.remove(id);
  });

  ipcMain.handle('ai:transcribe', async (event, req: unknown) => {
    const r = (req ?? {}) as Record<string, unknown>;
    const jobId = checkJobId(r['jobId']);
    const model = r['model'];
    if (model !== 'whisper-small' && model !== 'whisper-base') throw new Error(tr('Modelo de transcripción desconocido', 'Unknown transcription model'));
    const language = r['language'] === null ? null : isAiLanguage(r['language']) ? r['language'] : null;
    const pcm = checkPcm(r['pcm'], MAX_TRANSCRIBE_SAMPLES, tr('Transcribir', 'Transcribe'));
    await requireInstalled(model);
    return run(event, { kind: 'transcribe', jobId, modelRoot: store.root, model, language, pcm }, []);
  });

  ipcMain.handle('ai:separate', async (event, req: unknown) => {
    const r = (req ?? {}) as Record<string, unknown>;
    const jobId = checkJobId(r['jobId']);
    const left = checkPcm(r['left'], MAX_SEPARATE_SAMPLES, tr('Separar', 'Separate'));
    const right = checkPcm(r['right'], MAX_SEPARATE_SAMPLES, tr('Separar', 'Separate'));
    if (left.length !== right.length) throw new Error(tr('Separar: los dos canales deben medir lo mismo', 'Separate: both channels must be the same length'));
    await requireInstalled('htdemucs');
    return run(event, { kind: 'separate', jobId, modelRoot: store.root, left, right }, []);
  });

  ipcMain.handle('ai:cancel', async (_event, jobId: unknown) => {
    const id = checkJobId(jobId);
    if (pending.has(id)) worker?.postMessage({ kind: 'cancel', jobId: id });
    else cancelled.add(id);
    return true;
  });
}
