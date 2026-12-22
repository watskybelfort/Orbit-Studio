/**
 * La parte con stores de «que el Autotune se ponga solo» (la decisión, pura y
 * probada, en `auto-tune-model.ts`). Se registra solo en `state/input-monitor.ts`
 * (`setVoiceTuner`), que lo llama al encender «Escucharme» y al empezar a grabar.
 */

import {
  findAutotunePreset,
  newId,
  projectKeyFromDetection,
  tr,
  type Command,
  type Project,
  type ProjectKey,
} from '@orbit/core';
import { harmonyFromNotes } from '@orbit/engine';
import { guessGenre } from '@orbit/claude-bridge';
import { keyStatus, matchKeyCommand } from '../editors/autotune/simple-model';
import { store } from '../state/app';
import { setVoiceTuner, type VoiceTuneRequest } from '../state/input-monitor';
import { presetForGenre } from '../state/record-autotune';
import { lastLocalUndo, toast, toastWithUndo } from '../state/toasts';
import { planVocalSetup } from '../state/vocal';
import {
  AUTO_TUNE_LABEL,
  autoTuneDecision,
  autoTuneMessage,
  seenKey,
  voiceAutotune,
  type AutoTuneDecision,
} from './auto-tune-model';
import { forgetAutotuneSeen, hasSeenAutotune, markAutotuneSeen, useAutoTunePrefs } from './auto-tune-prefs';

/**
 * Confianza mínima para guardar como tonalidad del tema la que dicen las notas.
 * Medido: una progresión de cuatro acordes o un i–iv dan 0,69; una sola nota o
 * dos, 0,33.
 */
const KEY_CONFIDENCE = 0.5;

function keyFromNotes(project: Project): ProjectKey | null {
  const key = harmonyFromNotes(project)?.key;
  if (!key || key.confidence < KEY_CONFIDENCE) return null;
  return projectKeyFromDetection(key.root, key.mode, 'midi', key.confidence);
}

/** El último que se puso solo: qué paso del historial fue y cómo se recordó. */
let lastPut: { projectId: string; entryId: string; key: string } | null = null;

/**
 * Deshacer JUSTO el Autotune es quitarlo. Deshacer otra cosa y pasar por encima
 * no: volver diez pasos atrás no es decir «aquí no lo quiero», y se quedaba
 * marcado para siempre en esa pista. Se distinguen por el orden de lo
 * rehacible: si se deshizo algo antes que él, no era él lo que se quería quitar.
 */
function forgetIfPassedOver(): void {
  if (!lastPut || lastPut.projectId !== store.project.id) return;
  const { entries, present } = store.historyView();
  const undone = entries.slice(present).filter((e) => e.origin === 'local');
  const at = undone.findIndex((e) => e.id === lastPut!.entryId);
  if (at < 0 || at === undone.length - 1) return;
  forgetAutotuneSeen(lastPut.key);
  lastPut = null;
}

export function decideAutoTune(request: VoiceTuneRequest): AutoTuneDecision {
  forgetIfPassedOver();
  const prefs = useAutoTunePrefs.getState();
  return autoTuneDecision(store.project, request.route, {
    enabled: request.explicit === true || prefs.enabled,
    recording: request.recording,
    fixedTrack: request.fixedTrack === true,
    seen: request.explicit ? () => false : hasSeenAutotune,
    presetId: presetForGenre(guessGenre(store.project.tempo)),
    voiceRange: prefs.voiceRange,
    newId,
    vocalSetup: planVocalSetup,
    detectKey: keyFromNotes,
  });
}

/**
 * Pone el Autotune de la voz si toca, en UN paso de deshacer, y avisa con
 * «Deshacer». Devuelve la decisión, para que el panel la explique (y, si no
 * salió comando, para que quien llama despache su `before`).
 */
export function applyAutoTune(request: VoiceTuneRequest): AutoTuneDecision {
  const decision = decideAutoTune(request);
  if (decision.trackIndex !== null && (decision.command || decision.skip === 'present')) {
    markAutotuneSeen(seenKey(store.project, decision.trackIndex));
  }
  if (!decision.command) return decision;
  const presetId = presetForGenre(guessGenre(store.project.tempo));
  const before = request.before ?? [];
  store.dispatch(
    before.length > 0
      ? { type: 'batch', label: AUTO_TUNE_LABEL, commands: [...before, decision.command] }
      : decision.command,
    { label: AUTO_TUNE_LABEL },
  );
  const entry = store.history.at(-1);
  lastPut = entry && decision.trackIndex !== null
    ? { projectId: store.project.id, entryId: entry.id, key: seenKey(store.project, decision.trackIndex) }
    : null;
  toastWithUndo(
    autoTuneMessage(findAutotunePreset(presetId)?.label ?? presetId, store.project.key, decision.detectedKey !== null),
    lastLocalUndo(store),
    'auto-autotune',
  );
  return decision;
}

/**
 * Mientras te escuchas: si la voz lleva un Autotune (lo pusiera quien lo
 * pusiera), se recuerda, para que quitarlo cuente como una decisión.
 */
export function noteVoiceAutotune(trackIndex: number): void {
  forgetIfPassedOver();
  if (voiceAutotune(store.project, trackIndex)) markAutotuneSeen(seenKey(store.project, trackIndex));
}

export const MATCH_KEY_LABEL = tr('Autotune a la tonalidad del tema', 'Autotune to the song key');

/**
 * El tema cambió de tonalidad mientras te escuchas. `setProjectKey` ya se lleva
 * al Autotune que la seguía; aquí se CUENTA, y si iba por libre se ofrece
 * igualarlo en un clic.
 */
export function announceKeyChange(trackIndex: number): void {
  const found = voiceAutotune(store.project, trackIndex);
  if (!found || !found.slot.enabled || !store.project.key) return;
  const status = keyStatus(store.project, found.slot);
  if (status.matches) {
    toast({
      text: tr(`Tu Autotune pasó a ${status.songLabel}, como el tema.`, `Your Autotune moved to ${status.songLabel}, like the song.`),
      dedupeKey: 'autotune-key',
    });
    return;
  }
  toast({
    text: tr(
      `El tema está en ${status.songLabel} y tu Autotune afina a ${status.tuneLabel}.`,
      `The song is in ${status.songLabel} and your Autotune tunes to ${status.tuneLabel}.`,
    ),
    kind: 'warning',
    dedupeKey: 'autotune-key',
    action: {
      label: tr('Igualar', 'Match'),
      run: () => {
        const now = voiceAutotune(store.project, trackIndex);
        const command: Command | null = now ? matchKeyCommand(now, store.project, now.slot) : null;
        if (command) store.dispatch(command, { label: MATCH_KEY_LABEL });
      },
    },
  });
}

setVoiceTuner({ apply: applyAutoTune, note: noteVoiceAutotune, keyChanged: announceKeyChange });
