/**
 * Separar un audio del proyecto en stems: voz, melodía, 808/bajo y la batería
 * entera o partida en kick, snare/clap y hi-hats.
 *
 * El recorrido:
 * 1. el sample se decodifica a 44.1 kHz estéreo (lo que espera Demucs);
 * 2. el main lo pasa por HT-Demucs (4 stems) en su worker;
 * 3. un worker del renderer parte la batería y codifica cada stem a WAV;
 * 4. cada WAV va a userData/recordings (esquema `recording:`, como las tomas y
 *    los consolidados: se rehidrata solo al reabrir) y al motor en vivo;
 * 5. TODO entra al proyecto en UN paso de undo (`planStemCommands`): pistas
 *    nuevas debajo de la de origen, clips en el mismo sitio, original muteado.
 */

import { newId, type Id, type SampleRef, tr } from '@orbit/core';
import { create } from 'zustand';
import { sha1Hex } from '../browser/sample-io';
import { engine, store } from './app';
import { decodeSampleAt, newAiJobId, toStereo } from './ai-audio';
import { cleanIpcError, isModelInstalled, loadAiLocal } from './ai-local';
import { collectWorkletSamples, noteRecordingWritten, withPinnedSamples } from './sample-gc';
import {
  DEFAULT_STEM_SELECTION,
  STEM_LABELS,
  planStemCommands,
  stemsToProduce,
  isSilentStem,
  type ProducedStem,
  type StemSelection,
} from './stem-plan';
import type { EncodedStem, StemWorkerRequest, StemWorkerResponse } from './stem-worker-protocol';

const DEMUCS_RATE = 44100;

export type StemPhase = 'idle' | 'decoding' | 'separating' | 'splitting' | 'saving';

/** Peso de cada fase en la barra única de progreso. */
const PHASE_SPAN: Record<Exclude<StemPhase, 'idle'>, [number, number]> = {
  decoding: [0, 0.03],
  separating: [0.03, 0.8],
  splitting: [0.8, 0.95],
  saving: [0.95, 1],
};

interface StemState {
  /** Pista de la que se separa (la ventana se abre con ella). */
  trackId: Id | null;
  /** Sample elegido de esa pista (si tiene varios audios). */
  sampleId: Id | null;
  selection: StemSelection;
  skipSilent: boolean;
  phase: StemPhase;
  fraction: number;
  jobId: string | null;
  error: string | null;
  /** Resumen del último trabajo terminado. */
  notice: string | null;
}

export const useStems = create<StemState>(() => ({
  trackId: null,
  sampleId: null,
  selection: DEFAULT_STEM_SELECTION,
  skipSilent: true,
  phase: 'idle',
  fraction: 0,
  jobId: null,
  error: null,
  notice: null,
}));

/** Prepara la ventana para separar una pista (el sample se elige ahí si hay varios). */
export function prepareStemSource(trackId: Id, sampleId?: Id): void {
  const project = store.project;
  const clips = Object.values(project.clips)
    .filter((c) => c.playlistTrackId === trackId && c.kind === 'audio' && c.sampleId && project.samples[c.sampleId])
    .sort((a, b) => Number(a.muted) - Number(b.muted) || b.length - a.length);
  const chosen = sampleId ?? clips[0]?.sampleId ?? null;
  if (useStems.getState().phase !== 'idle') return;
  useStems.setState({ trackId, sampleId: chosen, error: null, notice: null });
}

export function setStemSelection(patch: Partial<StemSelection>): void {
  useStems.setState((s) => ({ selection: { ...s.selection, ...patch } }));
}

let progressHooked = false;
function hookProgress(): void {
  const ai = globalThis.window?.orbit?.ai;
  if (progressHooked || !ai) return;
  progressHooked = true;
  ai.onProgress(({ jobId, fraction }) => {
    const s = useStems.getState();
    if (s.jobId !== jobId || s.phase !== 'separating') return;
    setPhase('separating', fraction);
  });
}

function setPhase(phase: Exclude<StemPhase, 'idle'>, local: number): void {
  const [a, b] = PHASE_SPAN[phase];
  useStems.setState({ phase, fraction: a + (b - a) * Math.min(1, Math.max(0, local)) });
}

function runStemWorker(req: StemWorkerRequest): Promise<EncodedStem[]> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./stem-worker.ts', import.meta.url), { type: 'module' });
    } catch {
      reject(new Error(tr('No se pudo arrancar el preparador de stems.', 'Couldn’t start the stem preparer.')));
      return;
    }
    worker.onmessage = (e: MessageEvent<StemWorkerResponse>) => {
      const msg = e.data;
      if (msg.kind === 'progress') setPhase('splitting', msg.fraction);
      else {
        worker.terminate();
        if (msg.kind === 'done') resolve(msg.stems);
        else reject(new Error(msg.error));
      }
    };
    worker.onerror = (ev) => {
      worker.terminate();
      reject(new Error(ev.message || tr('El preparador de stems se detuvo.', 'The stem preparer stopped.')));
    };
    worker.postMessage(req);
  });
}

/**
 * Separa el sample elegido de la pista elegida con la selección actual.
 * Resuelve true si los stems entraron al proyecto. Nunca rechaza: el fallo
 * queda en `error`.
 */
export async function runStemSeparation(): Promise<boolean> {
  const state = useStems.getState();
  const { trackId, sampleId, selection, skipSilent } = state;
  if (state.phase !== 'idle' || !trackId || !sampleId) return false;
  const ai = globalThis.window?.orbit?.ai;
  const orbit = globalThis.window?.orbit;
  if (!ai || !orbit) {
    useStems.setState({ error: tr('Separar stems requiere la app de escritorio.', 'Splitting stems requires the desktop app.') });
    return false;
  }
  const kinds = stemsToProduce(selection);
  if (kinds.length === 0) {
    useStems.setState({ error: tr('Elige al menos un stem.', 'Pick at least one stem.') });
    return false;
  }
  await loadAiLocal();
  if (!isModelInstalled('htdemucs')) {
    useStems.setState({ error: tr('Falta descargar el modelo de separación (Ajustes → IA local).', 'The separation model hasn’t been downloaded (Settings → Local AI).') });
    return false;
  }
  const sample = store.project.samples[sampleId];
  if (!sample) return false;

  hookProgress();
  const projectId = store.project.id;
  const epoch = store.historyEpoch;
  const sameSession = () => store.project.id === projectId && store.historyEpoch === epoch;
  const jobId = newAiJobId('st');
  useStems.setState({ jobId, error: null, notice: null });
  setPhase('decoding', 0);
  const loaded: Id[] = [];
  let inserted = false;
  try {
    const decoded = await decodeSampleAt(sample.path, DEMUCS_RATE);
    const [left, right] = toStereo(decoded);
    setPhase('separating', 0);
    const stems = await ai.separate({ jobId, left, right });
    if (useStems.getState().jobId !== jobId) return false; // cancelado
    setPhase('splitting', 0);
    const encoded = await runStemWorker({ stems, sampleRate: DEMUCS_RATE, kinds });
    if (useStems.getState().jobId !== jobId || !sameSession()) return false;

    setPhase('saving', 0);
    const produced: (ProducedStem & { file: string; bytes: number; wav: Uint8Array })[] = [];
    for (const [i, stem] of encoded.entries()) {
      const silent = isSilentStem(stem.peak, stem.rms);
      if (skipSilent && silent) {
        produced.push({ kind: stem.kind, silent, file: '', bytes: 0, wav: stem.wav, sample: { id: newId(), name: '', path: '', hash: '', duration: 0 } });
        continue;
      }
      const buffer = stem.wav.buffer.slice(stem.wav.byteOffset, stem.wav.byteOffset + stem.wav.byteLength) as ArrayBuffer;
      const id = newId();
      const hash = (await sha1Hex(buffer)) ?? id;
      const base = `${sample.name} - ${STEM_LABELS[stem.kind].replace(/[^\p{L}\p{N} _-]/gu, '')}`;
      const file = await orbit.recording.save(`Stem ${base} ${hash}.wav`, stem.wav);
      const ref: SampleRef = { id, name: base, path: `recording:${file}`, hash, duration: stem.frames / DEMUCS_RATE };
      produced.push({ kind: stem.kind, silent, file, bytes: stem.wav.byteLength, wav: stem.wav, sample: ref });
      setPhase('saving', (i + 1) / encoded.length);
    }
    if (!sameSession()) return false;

    const live = produced.filter((p) => p.file);
    return await withPinnedSamples(live.map((p) => p.sample.id), async () => {
      for (const p of live) {
        const buffer = p.wav.buffer.slice(p.wav.byteOffset, p.wav.byteOffset + p.wav.byteLength) as ArrayBuffer;
        await engine.loadSample(p.sample.id, buffer, sameSession);
        loaded.push(p.sample.id);
      }
      if (!sameSession()) return false;
      const plan = planStemCommands(store.project, trackId, sampleId, produced, { skipSilent });
      if (plan.added.length === 0) {
        useStems.setState({ error: tr('Todos los stems salieron vacíos: no se añadió nada.', 'All stems came out empty: nothing was added.') });
        return false;
      }
      store.dispatch({ type: 'batch', label: plan.label, commands: plan.commands }, { label: plan.label });
      inserted = true;
      for (const p of live) noteRecordingWritten({ sampleId: p.sample.id, path: p.sample.path, bytes: p.bytes });
      const skippedText = plan.skipped.length
        ? tr(
            ` · sin ${plan.skipped.map((k) => STEM_LABELS[k]).join(', ')} (vacío${plan.skipped.length > 1 ? 's' : ''})`,
            ` · no ${plan.skipped.map((k) => STEM_LABELS[k]).join(', ')} (empty)`,
          )
        : '';
      useStems.setState({
        notice: tr(
          `${plan.added.length} stem${plan.added.length > 1 ? 's' : ''}: ${plan.added.map((k) => STEM_LABELS[k]).join(', ')}${skippedText}. El original quedó muteado.`,
          `${plan.added.length} stem${plan.added.length > 1 ? 's' : ''}: ${plan.added.map((k) => STEM_LABELS[k]).join(', ')}${skippedText}. The original was muted.`,
        ),
      });
      return true;
    });
  } catch (err) {
    if (useStems.getState().jobId === jobId) useStems.setState({ error: cleanIpcError(err, tr('No se pudo separar.', 'Couldn’t split.')) });
    return false;
  } finally {
    if (loaded.length && !inserted) collectWorkletSamples(engine, store.project);
    if (useStems.getState().jobId === jobId) useStems.setState({ phase: 'idle', fraction: 0, jobId: null });
  }
}

export async function cancelStemSeparation(): Promise<void> {
  const { jobId } = useStems.getState();
  if (!jobId) return;
  useStems.setState({ jobId: null, phase: 'idle', fraction: 0, error: null, notice: tr('Separación cancelada: no se añadió nada.', 'Split cancelled: nothing was added.') });
  await globalThis.window?.orbit?.ai.cancel(jobId);
}
