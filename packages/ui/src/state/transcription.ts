/**
 * Transcribir los audios del proyecto: sample → Whisper (en el main) → letra
 * con el tiempo de cada palabra, guardada en el proyecto por `setTranscript`
 * (un paso de undo, viaja en el .orbit y por la colaboración).
 *
 * La letra se guarda por SAMPLE y en segundos del sample, no por clip: así el
 * teleprompter la recoloca solo cuando el clip se mueve, se recorta o se
 * estira (`prompterLines` de core), y dos clips del mismo audio comparten
 * letra y correcciones.
 */

import { autoLineBreaks, type Id, type Transcript, tr } from '@orbit/core';
import { create } from 'zustand';
import { store } from './app';
import { decodeSampleAt, newAiJobId, toMono } from './ai-audio';
import { cleanIpcError, isModelInstalled, loadAiLocal, useAiLocal } from './ai-local';

const WHISPER_RATE = 16000;

interface TranscriptionJob {
  jobId: string;
  fraction: number;
}

interface TranscriptionState {
  /** Trabajos por sampleId (en cola o corriendo). */
  jobs: Readonly<Record<Id, TranscriptionJob>>;
  errors: Readonly<Record<Id, string>>;
}

export const useTranscription = create<TranscriptionState>(() => ({ jobs: {}, errors: {} }));

let progressHooked = false;
function hookProgress(): void {
  const ai = globalThis.window?.orbit?.ai;
  if (progressHooked || !ai) return;
  progressHooked = true;
  ai.onProgress(({ jobId, fraction }) => {
    const jobs = useTranscription.getState().jobs;
    const entry = Object.entries(jobs).find(([, j]) => j.jobId === jobId);
    if (!entry) return;
    useTranscription.setState({ jobs: { ...jobs, [entry[0]]: { jobId, fraction } } });
  });
}

function setError(sampleId: Id, message: string | null): void {
  useTranscription.setState((s) => {
    const errors = { ...s.errors };
    if (message === null) delete errors[sampleId];
    else errors[sampleId] = message;
    return { errors };
  });
}

function dropJob(sampleId: Id): void {
  useTranscription.setState((s) => {
    const jobs = { ...s.jobs };
    delete jobs[sampleId];
    return { jobs };
  });
}

/**
 * Convierte lo que devuelve Whisper en una letra del proyecto, ya cortada en
 * líneas. Pura, exportada para test.
 */
export function transcriptFromWords(
  sampleId: Id,
  res: { language: string | null; model: string; words: readonly { text: string; start: number; end: number }[] },
): Transcript {
  const base: Transcript = {
    sampleId,
    ...(res.language ? { language: res.language } : {}),
    model: res.model,
    words: res.words
      .filter((w) => w.text.trim().length > 0 && Number.isFinite(w.start) && Number.isFinite(w.end))
      .map((w) => ({ text: w.text.trim().slice(0, 200), start: Math.max(0, w.start), end: Math.max(0, w.start, w.end) })),
  };
  return autoLineBreaks(base);
}

/** Muestras de audio de una pista de playlist que tienen audio (sin repetir). Pura. */
export function audioSamplesOfTrack(project: typeof store.project, trackId: Id): Id[] {
  const seen = new Set<Id>();
  for (const clip of Object.values(project.clips)) {
    if (clip.playlistTrackId !== trackId || clip.kind !== 'audio' || !clip.sampleId) continue;
    if (project.samples[clip.sampleId]) seen.add(clip.sampleId);
  }
  return [...seen];
}

/**
 * Transcribe un sample y guarda la letra. Resuelve true si quedó guardada.
 * Nunca rechaza: el fallo queda en `errors[sampleId]`.
 */
export async function transcribeSample(sampleId: Id): Promise<boolean> {
  const ai = globalThis.window?.orbit?.ai;
  if (!ai) {
    setError(sampleId, tr('Transcribir requiere la app de escritorio.', 'Transcribing requires the desktop app.'));
    return false;
  }
  if (useTranscription.getState().jobs[sampleId]) return false;
  await loadAiLocal();
  const { whisperModel, language } = useAiLocal.getState();
  if (!isModelInstalled(whisperModel)) {
    setError(sampleId, tr('Falta descargar el modelo de transcripción (Ajustes → IA local).', 'The transcription model hasn’t been downloaded (Settings → Local AI).'));
    return false;
  }
  const sample = store.project.samples[sampleId];
  if (!sample) return false;
  hookProgress();
  const projectId = store.project.id;
  const epoch = store.historyEpoch;
  const jobId = newAiJobId('tr');
  setError(sampleId, null);
  useTranscription.setState((s) => ({ jobs: { ...s.jobs, [sampleId]: { jobId, fraction: 0 } } }));
  try {
    const decoded = await decodeSampleAt(sample.path, WHISPER_RATE);
    const pcm = toMono(decoded);
    const res = await ai.transcribe({ jobId, model: whisperModel, language, pcm });
    // Otra sesión o el sample ya no está: la letra no tiene dónde ir.
    if (store.project.id !== projectId || store.historyEpoch !== epoch || !store.project.samples[sampleId]) return false;
    if (res.words.length === 0) {
      setError(sampleId, tr('No se oyó voz en ese audio.', 'No vocals were heard in that audio.'));
      return false;
    }
    const transcript = transcriptFromWords(sampleId, res);
    const label = tr(`Transcribir «${sample.name}»`, `Transcribe “${sample.name}”`);
    store.dispatch({ type: 'setTranscript', sampleId, transcript }, { label });
    return true;
  } catch (err) {
    setError(sampleId, cleanIpcError(err, tr('No se pudo transcribir.', 'Couldn’t transcribe.')));
    return false;
  } finally {
    dropJob(sampleId);
  }
}

/** Transcribe todos los audios de una pista (los que aún no tienen letra, salvo `force`). */
export async function transcribeTrack(trackId: Id, opts: { force?: boolean } = {}): Promise<number> {
  const project = store.project;
  const ids = audioSamplesOfTrack(project, trackId).filter((id) => opts.force || !project.transcripts[id]);
  let done = 0;
  for (const id of ids) if (await transcribeSample(id)) done++;
  return done;
}

export async function cancelTranscription(sampleId: Id): Promise<void> {
  const job = useTranscription.getState().jobs[sampleId];
  if (job) await globalThis.window?.orbit?.ai.cancel(job.jobId);
}
