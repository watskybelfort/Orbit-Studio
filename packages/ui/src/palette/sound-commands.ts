/**
 * Cableado de los sonidos de la librería en la paleta (`sound-search.ts` es la
 * parte pura). El manifest de fábrica se pide una vez, al registrar los
 * comandos, y se cachea: los proveedores de la paleta son síncronos.
 */

import { tr } from '@orbit/core';
import { CATEGORY_LABELS, loadManifest, type SoundEntry } from '@orbit/sound-library';
import { isLoopEntry } from '../browser/filters';
import { addSamplerChannel, placeInPlaylist, runSoundLoadAction } from '../browser/sound-actions';
import { windowName } from '../shell/window-catalog';
import { ensureAudioReady, store } from '../state/app';
import { lastLocalUndo, toast, toastGrouped } from '../state/toasts';
import type { PaletteCommand } from './registry';
import { soundPaletteCommands } from './sound-search';

let entries: SoundEntry[] = [];
let loading: Promise<void> | null = null;

/** Pide el manifest de fábrica (una vez; si falla, se reintenta en la siguiente apertura). */
export function preloadPaletteSounds(): void {
  const api = window.orbit;
  if (!api || loading || entries.length > 0) return;
  loading = api.library
    .manifest()
    .then((json) => {
      entries = json ? loadManifest(json).entries : [];
    })
    .catch(() => {
      loading = null;
    });
}

function reportError(message: string): void {
  toast({ text: message, kind: 'error', dedupeKey: 'palette-sound' });
}

/** Un one-shot al rack (con aviso agrupable); un loop, a la Playlist. */
async function loadSound(entry: SoundEntry): Promise<void> {
  if (isLoopEntry(entry)) {
    await runSoundLoadAction(async (check) => {
      await ensureAudioReady();
      check();
      await placeInPlaylist(entry);
    }, reportError);
    return;
  }
  await runSoundLoadAction(async (check) => {
    await ensureAudioReady();
    check();
    await addSamplerChannel(entry);
    check();
    const rack = windowName('channelRack');
    toastGrouped({
      groupKey: 'rack-add',
      text: tr(`«${entry.name}»: añadido al ${rack}.`, `“${entry.name}”: added to the ${rack}.`),
      groupText: (n) => tr(`${n} sonidos añadidos al ${rack}.`, `${n} sounds added to the ${rack}.`),
      undo: lastLocalUndo(store),
    });
  }, reportError);
}

/** El proveedor de la paleta: los sonidos que haya cargados (ninguno hasta que llega el manifest). */
export function soundCommands(): PaletteCommand[] {
  if (entries.length === 0) {
    preloadPaletteSounds();
    return [];
  }
  return soundPaletteCommands(entries, {
    rackName: windowName('channelRack'),
    playlistName: windowName('playlist'),
    categoryLabel: (category) => CATEGORY_LABELS[category] ?? category,
    isLoop: isLoopEntry,
    load: (entry) => void loadSound(entry),
  });
}
