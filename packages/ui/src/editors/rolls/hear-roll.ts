/** Cómo suena un redoble mientras se ajusta, con el tema parado. Sonando, ya se oye en su sitio. */

import type { Note } from '@orbit/core';
import { ensureAudioReady, store } from '../../state/app';
import { previewNote } from '../../state/active-notes';
import { useUiStore } from '../../state/ui';

let stop: (() => void) | null = null;

export function hearRoll(channelIndex: number, hits: readonly Note[]): void {
  stop?.();
  if (channelIndex < 0 || hits.length === 0 || useUiStore.getState().playing) return;
  const beatMs = 60_000 / store.project.tempo;
  const from = hits[0]!.start;
  let sounding: number | null = null;
  const off = () => {
    if (sounding !== null) previewNote(channelIndex, sounding, false);
    sounding = null;
  };
  const timers: ReturnType<typeof setTimeout>[] = [];
  let over = false;
  stop = () => {
    over = true;
    timers.forEach(clearTimeout);
    off();
    stop = null;
  };
  const mine = stop;
  void ensureAudioReady().then(() => {
    if (over) return;
    for (const hit of hits) {
      timers.push(
        setTimeout(() => {
          off();
          sounding = hit.key;
          previewNote(channelIndex, hit.key, true);
        }, (hit.start - from) * beatMs),
      );
    }
    const last = hits[hits.length - 1]!;
    timers.push(setTimeout(mine, (last.start + last.duration - from) * beatMs));
  });
}
