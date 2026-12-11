/**
 * Las operaciones de afinar, compartidas por el panel del Editor de audio
 * (`TunePanel.tsx`), el menú/paleta y Claude (`state/flow-tune.ts`).
 *
 * Todas pasan por la transacción probada de `audio-edit-actions.ts` (worker →
 * WAV nuevo → `registerSample` + `patchClips` + `setVocalTune` en UN paso de
 * undo) y nada corre en el hilo de UI: el análisis de la voz, la armonía, la
 * síntesis y la corrección simple van en worker.
 */

import {
  projectKeyPitchClasses,
  tr,
  tuneSourceSampleId,
  vocalTuneOf,
  type Id,
  type Project,
  type ProjectKey,
} from '@orbit/core';
import type { HarmonyAnalysis, TunePhase } from '@orbit/engine';
import { store } from '../../state/app';
import type { TuneWorkerResult } from '../../state/tune-worker-protocol';
import {
  renderVocalTuneProcess,
  tuneToSongProcess,
  type AudioChannels,
  type AudioEditActions,
} from './audio-edit-actions';
import { loadSampleChannels } from './audio-pcm';
import { runAudioToolWorker, type CorrectOptions } from './audio-tools-protocol';
import { beatFirstBeatSec, mixToMono, pickBeatClip, tuneWorkerOptions, type TuneSettings } from './tune-panel-model';
import type { PitchCurve } from './vocal-notes-model';

/** El beat en mono, colocado en la rejilla de la canción. */
export interface BeatAudio {
  mono: Float32Array;
  sampleRate: number;
  firstBeatSec: number;
}

/** Lee (sin cachear) el audio que hace de beat para la armonía. `null` si no hay. */
export async function loadBeatAudio(project: Project, voiceClipId: Id): Promise<BeatAudio | null> {
  const clip = pickBeatClip(project, voiceClipId);
  const sample = clip?.sampleId ? project.samples[clip.sampleId] : undefined;
  if (!clip || !sample) return null;
  const firstBeatSec = beatFirstBeatSec(clip, project.tempo, sample.duration);
  if (firstBeatSec === null) return null;
  const ch = await loadSampleChannels(sample, { cache: false });
  if (!ch) return null;
  return { mono: mixToMono(ch.left, ch.right), sampleRate: ch.rate, firstBeatSec };
}

/**
 * Lee la armonía del tema en el worker: el MIDI de los patrones y, si no hay,
 * el audio del beat. Devuelve también el beat leído, para que «Afinar al tema»
 * no lo decodifique otra vez.
 */
export async function analyzeSongHarmony(
  project: Project,
  voiceClipId: Id,
  signal?: AbortSignal,
): Promise<{ harmony: HarmonyAnalysis | null; beat: BeatAudio | null }> {
  const beat = await loadBeatAudio(project, voiceClipId);
  const response = await runAudioToolWorker(
    { kind: 'harmony', project, ...(beat ? { beat } : {}) },
    signal ? { signal } : {},
  );
  return { harmony: response.harmony, beat };
}

/** Curva de tono de unos canales, en el worker (para la vista de notas). */
export async function analyzePitchCurve(channels: AudioChannels, signal?: AbortSignal): Promise<PitchCurve> {
  const response = await runAudioToolWorker(
    { kind: 'curve', left: channels.left, right: channels.right, sampleRate: channels.rate },
    signal ? { signal } : {},
  );
  return response.curve;
}

/** El PCM del ORIGINAL de la afinación del clip (lo que se analiza y re-sintetiza). */
export async function loadTuneSource(project: Project, clipId: Id): Promise<AudioChannels | null> {
  const clip = project.clips[clipId];
  if (!clip) return null;
  const id = tuneSourceSampleId(project, clip);
  const ref = id ? project.samples[id] : undefined;
  return ref ? loadSampleChannels(ref) : null;
}

/** Nombre base para el sample afinado: el del original, sin acumular «· afinado». */
function sourceName(project: Project, clipId: Id): string {
  const clip = project.clips[clipId];
  const id = clip ? tuneSourceSampleId(project, clip) : undefined;
  return (id ? project.samples[id]?.name : undefined) ?? 'voz';
}

export interface TuneRunArgs {
  editActions: AudioEditActions;
  clipId: Id;
  settings: TuneSettings;
  /** La tonalidad propuesta (la del tema o la detectada); la forzada va en `settings`. */
  proposedKey: ProjectKey | null;
  /** El beat ya leído; `undefined` = leerlo ahora. */
  beat?: BeatAudio | null;
  origin?: string;
  onProgress?: (phase: TunePhase, fraction: number) => void;
  onResult?: (result: TuneWorkerResult) => void;
  onApplied?: () => void;
}

export interface TuneRunOutcome {
  applied: boolean;
  /** El análisis del worker (notas, destinos, armonía, error antes/después). */
  result: TuneWorkerResult | null;
  /** Por qué no se lanzó, si no se lanzó. */
  reason?: string;
}

/**
 * «Afinar al tema» sobre un clip: original de la voz + armonía del tema →
 * worker → sample afinado + `VocalTune` en un solo paso de undo. Si el clip ya
 * estaba afinado, parte del ORIGINAL (afinar lo afinado acumula artefactos) y
 * respeta las notas que se editaron a mano.
 */
export async function runTuneToSong(args: TuneRunArgs): Promise<TuneRunOutcome> {
  const before = store.project;
  if (!before.clips[args.clipId]) return { applied: false, result: null, reason: tr('El clip ya no existe.', 'The clip no longer exists.') };
  const source = await loadTuneSource(before, args.clipId);
  if (!source) return { applied: false, result: null, reason: tr('No se pudo leer el audio de la voz.', 'Could not read the vocal audio.') };
  const beat = args.beat !== undefined ? args.beat : await loadBeatAudio(before, args.clipId);
  // Tras los `await`, el proyecto de AHORA: `run()` rechaza un clip viejo.
  const project = store.project;
  const clip = project.clips[args.clipId];
  const sample = clip?.sampleId ? project.samples[clip.sampleId] : undefined;
  if (!clip || !sample || clip.kind !== 'audio') {
    return { applied: false, result: null, reason: tr('El clip cambió mientras se leía el audio.', 'The clip changed while the audio was being read.') };
  }
  const name = sourceName(project, clip.id);
  let result: TuneWorkerResult | null = null;
  const applied = await args.editActions.run({
    clip,
    sample,
    channels: source,
    fileKind: 'Afinado al tema',
    sampleName: tr(`${name} · afinado`, `${name} · tuned`),
    label: tr(`Afinar al tema «${name}»`, `Tune “${name}” to the song`),
    ...(args.origin ? { origin: args.origin } : {}),
    process: tuneToSongProcess({
      project,
      clip,
      channels: source,
      options: tuneWorkerOptions(args.settings, args.proposedKey, vocalTuneOf(project, clip.id) ?? null),
      ...(beat ? { beat } : {}),
      ...(args.onProgress ? { onProgress: args.onProgress } : {}),
      onResult: (r) => {
        result = r;
        args.onResult?.(r);
      },
    }),
    ...(args.onApplied ? { onApplied: args.onApplied } : {}),
  });
  return { applied, result };
}

/**
 * Re-sintetiza desde las notas editadas (la vista de notas movió un destino o
 * dejó una nota sin corregir). Solo vale si lo que suena es el resultado de esa
 * afinación (`canResynthesize`): si no, re-sintetizar tiraría otra edición.
 */
export async function runResynthesize(args: {
  editActions: AudioEditActions;
  clipId: Id;
  onProgress?: (phase: TunePhase, fraction: number) => void;
  onApplied?: () => void;
}): Promise<boolean> {
  const before = store.project;
  const source = await loadTuneSource(before, args.clipId);
  const project = store.project;
  const clip = project.clips[args.clipId];
  const tune = clip ? vocalTuneOf(project, clip.id) : undefined;
  const sample = clip?.sampleId ? project.samples[clip.sampleId] : undefined;
  if (!source || !clip || !tune || !sample || tune.resultSampleId !== clip.sampleId) return false;
  const name = sourceName(project, clip.id);
  return args.editActions.run({
    clip,
    sample,
    channels: source,
    fileKind: 'Afinado al tema',
    sampleName: tr(`${name} · afinado`, `${name} · tuned`),
    label: tr(`Re-sintetizar la afinación de «${name}»`, `Resynthesize the tuning of “${name}”`),
    process: renderVocalTuneProcess({
      tune,
      channels: source,
      ...(args.onProgress ? { onProgress: args.onProgress } : {}),
    }),
    ...(args.onApplied ? { onApplied: args.onApplied } : {}),
  });
}

/** Escala de la «Corrección simple»: la del tema, cromática o una elegida. */
export type SimpleScale = { kind: 'cromatica' } | { kind: 'clave'; key: ProjectKey };

/**
 * La «Corrección simple» de siempre (cada nota a la más cercana de la escala,
 * con fuerza y transponer), ahora en el worker. Crea un sample nuevo y no toca
 * la afinación del clip.
 */
export async function runSimpleCorrection(args: {
  editActions: AudioEditActions;
  clipId: Id;
  channels: AudioChannels;
  strength: number;
  transpose: number;
  scale: SimpleScale;
  onApplied?: () => void;
}): Promise<boolean> {
  const project = store.project;
  const clip = project.clips[args.clipId];
  const sample = clip?.sampleId ? project.samples[clip.sampleId] : undefined;
  if (!clip || !sample) return false;
  const options: CorrectOptions = {
    strength: args.strength,
    transpose: args.transpose,
    ...(args.scale.kind === 'clave' ? { scale: projectKeyPitchClasses(args.scale.key) } : {}),
  };
  const channels = args.channels;
  return args.editActions.run({
    clip,
    sample,
    channels,
    fileKind: 'Afinado',
    sampleName: tr(`${sample.name} · afinado`, `${sample.name} · tuned`),
    label: tr(`Afinar «${sample.name}»`, `Tune “${sample.name}”`),
    process: async (signal) => {
      const out = await runAudioToolWorker(
        { kind: 'correct', left: channels.left, right: channels.right, sampleRate: channels.rate, options },
        { signal },
      );
      return { left: out.left, right: out.right };
    },
    ...(args.onApplied ? { onApplied: args.onApplied } : {}),
  });
}
