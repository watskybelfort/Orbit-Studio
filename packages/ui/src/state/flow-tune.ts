/**
 * «Afinar al tema» como acción del flujo: el menú Audio, la paleta y Claude.
 *
 * - `openTuneToSong(clipId)` abre el Editor de audio en ese clip con el panel de
 *   afinar al frente (lo lee `AudioEditor.tsx` por `useTuneFlowStore`).
 * - `registerTuneFlow()` da vida a la entrada 'audio.afinar-al-tema' del menú y
 *   de la paleta: actúa sobre el clip de audio abierto en el editor o, si no
 *   hay, sobre el último de la pista Voz (`tuneTargetClip`).
 * - `tuneClipToSong(clipId, opciones)` afina sin abrir nada: es lo que llama la
 *   tool `tune_to_song` de Claude a través de su host. Usa la MISMA operación
 *   que el botón del panel (`runTuneToSong`), con origen 'claude'.
 */

import type { ProjectKey, VocalTuneStyle } from '@orbit/core';
import { create } from 'zustand';
import { createAudioEditActions } from '../editors/audio/audio-edit-actions';
import {
  defaultTuneSettings,
  harmonySummary,
  proposeKey,
  shortKeyLabel,
  tuneTargetClip,
} from '../editors/audio/tune-panel-model';
import { analyzeSongHarmony, runTuneToSong } from '../editors/audio/tune-run';
import { registerFlowAction } from '../shell/menu-model';
import { store } from './app';
import { toast } from './toasts';
import { useUiStore } from './ui';

/** Petición de «abre el panel de afinar» para el Editor de audio. */
export const useTuneFlowStore = create<{ request: { clipId: string; nonce: number } | null }>(() => ({
  request: null,
}));

/** Abre el Editor de audio en `clipId` con el panel de «Afinar al tema» al frente. */
export function openTuneToSong(clipId: string): void {
  useUiStore.setState({ audioClipId: clipId });
  useUiStore.getState().openWindow('audioEditor');
  useTuneFlowStore.setState((s) => ({ request: { clipId, nonce: (s.request?.nonce ?? 0) + 1 } }));
}

let unregister: (() => void) | null = null;

/** Registra 'audio.afinar-al-tema' en el menú Audio y la paleta. Idempotente. */
export function registerTuneFlow(): void {
  unregister?.();
  const target = () => tuneTargetClip(store.project, useUiStore.getState().audioClipId);
  unregister = registerFlowAction('audio.afinar-al-tema', {
    run() {
      const clipId = target();
      if (clipId) openTuneToSong(clipId);
      else {
        toast({
          text: 'No hay voz que afinar: graba una toma en la pista Voz o abre un clip de audio.',
          kind: 'info',
        });
      }
    },
    disabled: () => target() === null,
  });
}

/** Lo que Claude puede pedir (`tune_to_song`). */
export interface TuneClipRequest {
  style?: VocalTuneStyle;
  retuneMs?: number;
  humanize?: number;
  keepVariation?: number;
  strength?: number;
  /** Tonalidad forzada; ausente = la del tema o la detectada. */
  key?: ProjectKey | null;
}

/** Lo que vuelve: para que Claude lo cuente sin adivinar. */
export interface TuneClipReport {
  /** «Re menor · acordes Rem–Sib–Fa–Do por compás». */
  summary: string;
  keyLabel: string;
  notes: { start: number; end: number; detectedCents: number; targetKey: number; bypass: boolean }[];
  meanErrorBeforeCents: number;
  meanErrorAfterCents: number;
  synth: 'psola' | 'pvoc';
}

/**
 * Afina un clip sin abrir el editor (Claude). Lanza con un mensaje claro si no
 * se pudo; si se aplicó, es UN paso de undo con el `origin` pedido.
 */
export async function tuneClipToSong(
  clipId: string,
  request: TuneClipRequest = {},
  opts: { origin?: string } = {},
): Promise<TuneClipReport> {
  const project = store.project;
  const clip = project.clips[clipId];
  if (!clip || clip.kind !== 'audio' || !clip.sampleId) throw new Error(`«${clipId}» no es un clip de audio.`);
  const { harmony, beat } = await analyzeSongHarmony(project, clipId);
  const proposal = proposeKey(store.project, harmony);
  const base = defaultTuneSettings(request.style ?? 'natural');
  const settings = {
    ...base,
    ...(request.retuneMs !== undefined ? { retuneMs: request.retuneMs } : {}),
    ...(request.humanize !== undefined ? { humanize: request.humanize } : {}),
    ...(request.strength !== undefined ? { strength: request.strength } : {}),
    ...(request.keepVariation !== undefined ? { keepVariation: request.keepVariation } : {}),
    forcedKey: request.key ?? null,
  };
  // Un controlador propio: no se cruza con el del editor abierto.
  const editActions = createAudioEditActions(() => undefined);
  const outcome = await runTuneToSong({
    editActions,
    clipId,
    settings,
    proposedKey: proposal.key,
    beat,
    ...(opts.origin ? { origin: opts.origin } : {}),
  });
  const result = outcome.result;
  if (!outcome.applied || !result) {
    throw new Error(outcome.reason ?? 'No se aplicó la afinación (el proyecto cambió o se canceló).');
  }
  return {
    summary: harmonySummary(result.key, result.harmony, store.project.timeSig),
    keyLabel: result.key ? shortKeyLabel(result.key) : 'cromático (sin tonalidad clara)',
    notes: result.tune.notes.map((n) => ({
      start: n.start,
      end: n.end,
      detectedCents: n.detectedCents,
      targetKey: n.targetKey,
      bypass: n.bypass === true,
    })),
    meanErrorBeforeCents: result.stats.meanErrorBeforeCents,
    meanErrorAfterCents: result.stats.meanErrorAfterCents,
    synth: result.synth,
  };
}

/**
 * El host de afinación para la tool `tune_to_song` de Claude (el `TuneHost` de
 * `claude-bridge/src/executor.ts`): se pasa como último argumento de
 * `new ToolExecutor(…)` en `state/claude.ts`.
 */
export const claudeTuneHost = {
  tuneVoice: (clipId: string, request: TuneClipRequest, opts: { origin: string }): Promise<TuneClipReport> =>
    tuneClipToSong(clipId, request, opts),
};
