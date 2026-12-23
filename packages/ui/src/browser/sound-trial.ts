/**
 * Probar sonidos en un canal sin soltar el ratón ni parar el tema (PRO-07): lo
 * que hay detrás de las flechas de la fila, de Mayús+↑/↓ y de soltar encima.
 *
 * Con prisa llegan más deprisa de lo que se leen del disco. Manda la última
 * pulsación, y el siguiente se cuenta desde lo que se pidió, no desde lo que ya
 * entró: tres pulsaciones son tres sonidos más allá aunque solo suene el tercero.
 */

import { create } from 'zustand';
import { patternInUse, type Id } from '@orbit/core';
import type { SoundEntry } from '@orbit/sound-library';
import { stepKey } from '../editors/rack/step-key';
import { previewNote } from '../state/active-notes';
import { ensureAudioReady, store, syncNow } from '../state/app';
import { notifyBanner } from '../state/bounce';
import { useUiStore } from '../state/ui';
import { ensureIndexed, useLibraryIndex } from './library-index';
import { neighbourSound } from './sound-neighbours';
import { collectSessionSamples, runSoundLoadAction, swapChannelSound } from './sound-actions';

/** Lo que se queda a la vista el nombre del sonido que se acaba de poner. */
export const TRIAL_SHOW_MS = 2000;
/** Cuánto suena una prueba con el tema parado. */
const RING_MS = 900;
/** De los sonidos por los que se pasó de largo se suelta la memoria al parar de probar. */
const COLLECT_MS = 3000;

interface SoundTrial {
  channelId: Id | null;
  name: string;
  /** «7/15»: por dónde va de los que se prueban con él. */
  place?: string;
}

/** El canal en el que se está probando y el sonido puesto, para decirlo en su fila. */
export const useSoundTrial = create<SoundTrial>(() => ({ channelId: null, name: '' }));

function announce(channelId: Id, entry: SoundEntry): void {
  const ring = useLibraryIndex.getState().rings.get(entry.id);
  const at = ring?.findIndex((e) => e.id === entry.id) ?? -1;
  useSoundTrial.setState({ channelId, name: entry.name, place: ring && at >= 0 ? `${at + 1}/${ring.length}` : undefined });
  clearTimeout(showTimer);
  showTimer = setTimeout(() => useSoundTrial.setState({ channelId: null, name: '', place: undefined }), TRIAL_SHOW_MS);
}

let turn = 0;
let wanted: { channelId: Id; soundId: Id } | null = null;
let showTimer: ReturnType<typeof setTimeout> | undefined;
let collectTimer: ReturnType<typeof setTimeout> | undefined;
let ringing: { index: number; key: number; timer: ReturnType<typeof setTimeout> } | null = null;

function silence(): void {
  if (!ringing) return;
  clearTimeout(ringing.timer);
  previewNote(ringing.index, ringing.key, false);
  ringing = null;
}

/** Con el tema sonando se oye en su sitio; si no va a sonar solo, se toca una vez. */
function audition(channelId: Id): void {
  const { project } = store;
  const { playing, playMode, activePatternId } = useUiStore.getState();
  const playingPatterns = playMode === 'pattern' ? [patternInUse(project, activePatternId)] : project.patternOrder;
  const notesOf = (patternId: Id | undefined) => (patternId ? project.patterns[patternId]?.notes[channelId] : undefined) ?? [];
  if (playing && playingPatterns.some((id) => notesOf(id).length > 0)) return;
  silence();
  const channel = project.channels[channelId];
  const index = project.channelOrder.indexOf(channelId);
  if (!channel || index < 0) return;
  const key = notesOf(patternInUse(project, activePatternId))[0]?.key ?? stepKey(project, channel);
  syncNow();
  previewNote(index, key, true);
  ringing = { index, key, timer: setTimeout(silence, RING_MS) };
}

/** Pone `entry` en el canal y lo hace oír. */
export async function trySound(channelId: Id, entry: SoundEntry): Promise<void> {
  const mine = ++turn;
  const last = () => mine === turn;
  wanted = { channelId, soundId: entry.id };
  announce(channelId, entry);
  clearTimeout(collectTimer);
  await runSoundLoadAction(async (check) => {
    await ensureAudioReady();
    check();
    await swapChannelSound(channelId, entry, last);
    if (!last()) return;
    ensureIndexed(entry.id);
    audition(channelId);
  }, notifyBanner);
  if (!last()) return;
  wanted = null;
  collectTimer = setTimeout(collectSessionSamples, COLLECT_MS);
}

/** El sonido que tiene, o va a tener, el canal. */
function soundOf(channelId: Id): Id | undefined {
  return wanted?.channelId === channelId ? wanted.soundId : store.project.channels[channelId]?.sampleId;
}

/** El anterior (-1) o el siguiente (1) de los que se prueban con el suyo. False: no tiene con quién. */
export function stepSound(channelId: Id, delta: -1 | 1): boolean {
  const soundId = soundOf(channelId);
  const next = soundId === undefined ? null : neighbourSound(useLibraryIndex.getState().rings, soundId, delta);
  if (!next) return false;
  void trySound(channelId, next);
  return true;
}
