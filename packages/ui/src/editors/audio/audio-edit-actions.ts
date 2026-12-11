/** Transacción de edición destructiva, compartida por procesado y afinación. */
import { newId, tr, type Clip, type Command, type Id, type Project, type SampleRef, type VocalTune } from '@orbit/core';
import { encodeWav, type TunePhase } from '@orbit/engine';
import { create } from 'zustand';
import { sha1Hex } from '../../browser/sound-actions';
import { engine, store } from '../../state/app';
import { notifyBanner } from '../../state/bounce';
import { collectWorkletSamples, noteRecordingWritten, withPinnedSample } from '../../state/sample-gc';
import { useUiStore } from '../../state/ui';
import {
  runTuneWorker,
  TuneCancelledError,
  type RunTuneOptions,
  type TuneWorkerOptions,
  type TuneWorkerResult,
} from '../../state/tune-worker-protocol';

export interface AudioChannels {
  left: Float32Array;
  right: Float32Array;
  rate: number;
  duration: number;
}

/** Lo que devuelve un procesado: el audio nuevo y, si hace falta, más comandos. */
export interface ProcessedAudio {
  left: Float32Array;
  right: Float32Array;
  /**
   * Comandos que van en el MISMO paso de undo que el cambio de sample (p. ej.
   * `setVocalTune` con el id del sample afinado). Recibe el id del sample nuevo.
   */
  followUp?: (newSampleId: Id) => Command[];
}

interface AudioEditRequest {
  clip: Clip;
  sample: SampleRef;
  channels: AudioChannels;
  fileKind: string;
  sampleName: string;
  label: string;
  /**
   * El procesado. Puede ser asíncrono (un worker): mientras corre, cambiar de
   * clip, cerrar el editor o cambiar el proyecto CANCELA (`signal` se aborta) y
   * no se aplica nada.
   */
  process: (signal: AbortSignal) => ProcessedAudio | Promise<ProcessedAudio>;
  onApplied?: () => void;
  /**
   * Origen del paso de historial. Por defecto el del usuario; Claude
   * (`tune_to_song`) pasa `'claude'` para que su cambio se deshaga como suyo.
   */
  origin?: string;
}

/** El controlador de un editor (o de una llamada suelta, como la de Claude). */
export type AudioEditActions = ReturnType<typeof createAudioEditActions>;

export const useAudioEditStore = create<{ recoveryNotice: string | null }>(() => ({ recoveryNotice: null }));

export function dismissAudioEditRecovery(): void {
  useAudioEditStore.setState({ recoveryNotice: null });
}

/** Contenido igual produce nombre igual; el reloj nunca identifica audio. */
function editFileName(kind: string, hash: string): string {
  return `${kind} ${hash}.wav`;
}

/** Un controlador por editor: cancelar una ventana no cancela otra instancia. */
export function createAudioEditActions(onBusy: (busy: boolean) => void) {
  let active: { token: symbol; unsubscribe: () => void; abort: AbortController } | null = null;
  const cancel = () => {
    if (!active) return;
    active.abort.abort();
    active.unsubscribe();
    active = null;
    onBusy(false);
  };

  /** Resuelve `true` si el cambio quedó aplicado (un paso de undo), `false` si no. */
  const run = async (input: AudioEditRequest): Promise<boolean> => {
    const api = window.orbit;
    if (!api || active) return false;
    const project = store.project;
    // Un callback de un render anterior no puede editar el sample recién abierto.
    if (project.clips[input.clip.id] !== input.clip || project.samples[input.sample.id] !== input.sample ||
        input.clip.sampleId !== input.sample.id) return false;
    const epoch = store.historyEpoch;
    const version = store.version;
    const request = {
      token: Symbol('audio-edit'),
      unsubscribe: () => undefined as void,
      abort: new AbortController(),
    };
    active = request;
    const off = store.subscribeBeforeReplace(cancel);
    // La selección y el cierre se publican antes del próximo render de React.
    // No esperar a su cleanup permite cancelar incluso en ese mismo microtask.
    const offView = useUiStore.subscribe((next, previous) => {
      if (next.audioClipId !== previous.audioClipId ||
          (!next.windows.audioEditor.open && previous.windows.audioEditor.open)) cancel();
    });
    request.unsubscribe = () => { off(); offView(); request.unsubscribe = () => undefined; };
    const sameSession = () => epoch === store.historyEpoch && project.id === store.project.id;
    const ownsUi = () => active === request && sameSession();
    let file: string | null = null;
    let uploaded = false;
    let inserted = false;
    const reportRecovery = (reason: string) => {
      if (!file) return;
      useAudioEditStore.setState({ recoveryNotice:
        tr(
          `Edición de «${input.sample.name}» en «${project.meta.title}» no aplicada: ${reason}. ` +
            `WAV conservado: «${file}». La ruta de datos está en Ayuda → Acerca de. ` +
            'En esa ruta, abre recordings; puedes arrastrar el WAV al proyecto.',
          `Edit of “${input.sample.name}” in “${project.meta.title}” not applied: ${reason}. ` +
            `WAV kept: “${file}”. The data path is in Help → About. ` +
            'In that path, open recordings; you can drag the WAV into the project.',
        ),
      });
    };
    const canContinue = () => {
      if (ownsUi() && store.version === version) return true;
      const reason = !sameSession() ? tr('cambiaste de proyecto', 'you switched projects') :
        active !== request
          ? tr('cerraste el editor o cambiaste de clip', 'you closed the editor or switched clips')
          : tr('el proyecto cambió; repite la edición', 'the project changed; repeat the edit');
      reportRecovery(reason);
      if (ownsUi()) notifyBanner(tr(`No se aplicó la edición: ${reason}.`, `The edit was not applied: ${reason}.`));
      return false;
    };

    onBusy(true);
    try {
      const processed = await input.process(request.abort.signal);
      // Un procesado en worker tarda: lo que pasó mientras tanto (otro clip,
      // otro proyecto, una edición) invalida el resultado.
      if (!canContinue()) return false;
      const wav = encodeWav(processed.left, processed.right, input.channels.rate, 24);
      const wavBuf = wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength) as ArrayBuffer;
      const newSampleId = newId();
      const hash = (await sha1Hex(wavBuf)) ?? newSampleId;
      if (!canContinue()) return false;
      file = await api.recording.save(editFileName(input.fileKind, hash), wav);
      if (!canContinue()) return false;
      await withPinnedSample(newSampleId, async () => {
        uploaded = true;
        await engine.loadSample(newSampleId, wavBuf, () => ownsUi() && store.version === version);
        if (!canContinue()) return;
        const ref: SampleRef = {
          id: newSampleId, name: input.sampleName, path: `recording:${file}`,
          hash, duration: input.channels.duration,
        };
        store.dispatch({
          type: 'batch', label: input.label, commands: [
            { type: 'registerSample', sample: ref },
            { type: 'patchClips', patches: [{ id: input.clip.id, sampleId: newSampleId }] },
            ...(processed.followUp?.(newSampleId) ?? []),
          ],
        }, { label: input.label, ...(input.origin ? { origin: input.origin } : null) });
        inserted = true;
        // Lo no insertado queda recuperable y fuera del ledger de otra sesión.
        noteRecordingWritten({ sampleId: newSampleId, path: ref.path, bytes: wav.byteLength });
        if (ownsUi()) input.onApplied?.();
      });
    } catch (err) {
      // Cancelar no es un fallo: no hay aviso ni WAV que recuperar.
      if (err instanceof TuneCancelledError) return false;
      const message = err instanceof Error ? err.message : tr('No se pudo editar el audio', 'Could not edit the audio');
      if (!inserted) reportRecovery(message);
      if (ownsUi()) notifyBanner(message);
    } finally {
      request.unsubscribe();
      if (uploaded && !inserted) collectWorkletSamples(engine, store.project);
      if (active === request) { active = null; onBusy(false); }
    }
    return inserted;
  };
  return { run, cancel };
}

/** Lo que necesita «Afinar al tema» para lanzarse desde un editor. */
export interface TuneToSongEditArgs {
  /** Instantánea del proyecto en el momento de pedirlo. */
  project: Project;
  clip: Clip;
  /**
   * PCM del sample ORIGINAL (el de `tuneSourceSampleId(project, clip)`): si el
   * clip ya se afinó, el que suena es el resultado y afinar encima acumula.
   */
  channels: AudioChannels;
  options: TuneWorkerOptions;
  /** Beat sin voz para la armonía cuando el proyecto no tiene MIDI. */
  beat?: { mono: Float32Array; sampleRate: number; firstBeatSec?: number };
  onProgress?: (phase: TunePhase, fraction: number) => void;
  /** El análisis (notas, destinos, tonalidad) para pintarlo, antes de aplicar. */
  onResult?: (result: TuneWorkerResult) => void;
  /** Inyectable para tests. */
  createWorker?: RunTuneOptions['createWorker'];
}

/**
 * El `process` de «Afinar al tema» para `run()`: corre `tuneToSong` en el worker
 * y deja la afinación (`setVocalTune`, con el id del sample afinado) en el mismo
 * paso de undo que el cambio de audio del clip.
 */
export function tuneToSongProcess(args: TuneToSongEditArgs): (signal: AbortSignal) => Promise<ProcessedAudio> {
  return async (signal) => {
    const response = await runTuneWorker(
      {
        kind: 'tune',
        project: args.project,
        clipId: args.clip.id,
        left: args.channels.left,
        right: args.channels.right,
        sampleRate: args.channels.rate,
        options: args.options,
        ...(args.beat ? { beat: args.beat } : {}),
      },
      {
        signal,
        ...(args.onProgress ? { onProgress: args.onProgress } : {}),
        ...(args.createWorker ? { createWorker: args.createWorker } : {}),
      },
    );
    if (response.kind !== 'tuned') throw new Error(tr('El afinador devolvió otra cosa.', 'The tuner returned something else.'));
    const result = response.result;
    args.onResult?.(result);
    return {
      left: result.left,
      right: result.right,
      followUp: (newSampleId) => [
        { type: 'setVocalTune', clipId: args.clip.id, tune: { ...result.tune, resultSampleId: newSampleId } },
      ],
    };
  };
}

/**
 * El `process` de re-sintetizar desde una afinación EDITADA (la vista de notas
 * movió un destino o dejó una nota sin corregir): no vuelve a elegir destinos,
 * las notas del modelo mandan. Deja el `VocalTune` con el sample nuevo en el
 * mismo paso de undo.
 */
export function renderVocalTuneProcess(args: {
  tune: VocalTune;
  /** PCM del sample ORIGINAL (`tune.sourceSampleId`). */
  channels: AudioChannels;
  onProgress?: (phase: TunePhase, fraction: number) => void;
  createWorker?: RunTuneOptions['createWorker'];
}): (signal: AbortSignal) => Promise<ProcessedAudio> {
  return async (signal) => {
    const response = await runTuneWorker(
      { kind: 'render', tune: args.tune, left: args.channels.left, right: args.channels.right, sampleRate: args.channels.rate },
      {
        signal,
        ...(args.onProgress ? { onProgress: args.onProgress } : {}),
        ...(args.createWorker ? { createWorker: args.createWorker } : {}),
      },
    );
    if (response.kind !== 'rendered') throw new Error(tr('El afinador devolvió otra cosa.', 'The tuner returned something else.'));
    return {
      left: response.left,
      right: response.right,
      followUp: (newSampleId) => [
        { type: 'setVocalTune', clipId: args.tune.clipId, tune: { ...args.tune, resultSampleId: newSampleId } },
      ],
    };
  };
}
