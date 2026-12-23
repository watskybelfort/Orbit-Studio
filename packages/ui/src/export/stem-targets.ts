/**
 * Qué stems salen: por pista de mixer o por canal del rack (C-03).
 *
 * El stem por pista es lo de siempre, y vale cuando cada cosa tiene su pista.
 * Pero un beat nuevo manda TODOS los canales al Master: la única pista usada
 * es el Master y su «stem» era la mezcla entera otra vez, idéntica byte a byte
 * al WAV principal (lo midió el crítico). Para seguir en FL eso no sirve.
 *
 * La regla:
 *   · los canales que suenan y van al Master → un stem POR CANAL (el kick, el
 *     808 y los hats, cada uno en su archivo; `renderChannelStems`, con sus
 *     inserts y la cadena del Master, sin su dinámica);
 *   · cada pista de mixer usada que no es el Master → su stem de pista, como
 *     siempre (lo que el usuario ya agrupó, se respeta);
 *   · el Master como stem, solo si no hay nada de lo anterior (sería la
 *     mezcla, pero entonces es lo único que hay).
 * Los clips de audio que van directos al Master no son de ningún canal: no
 * tienen stem propio y se avisa.
 *
 * Puro: se prueba en `test/export-stem-targets.test.ts`.
 */

import { tr } from '@orbit/core';
import type { CompiledProject } from '@orbit/engine';

export interface StemTarget {
  by: 'track' | 'channel';
  /** Índice de pista de mixer (`track`) o de canal compilado (`channel`). */
  idx: number;
  name: string;
}

export interface StemPlan {
  targets: StemTarget[];
  warnings: string[];
}

/** La pista a la que de verdad va algo (el kernel acota igual). */
function trackOf(compiled: Pick<CompiledProject, 'mixer'>, mixerTrack: number): number {
  return Math.min(compiled.mixer.length - 1, Math.max(0, mixerTrack));
}

/**
 * @param tracks las pistas usadas (`usedMixerTracks`), con su nombre.
 * @param channelName nombre visible del canal compilado `i` (por su id).
 */
export function planStemTargets(
  compiled: Pick<CompiledProject, 'channels' | 'events' | 'audioClips' | 'mixer'>,
  tracks: readonly { idx: number; name: string }[],
  channelName: (id: string, index: number) => string,
): StemPlan {
  const sounding = new Set<number>();
  for (const ev of compiled.events) sounding.add(ev.channelIndex);
  const channelTargets: StemTarget[] = [];
  compiled.channels.forEach((ch, i) => {
    if (!sounding.has(i) || !ch.audible) return;
    if (trackOf(compiled, ch.mixerTrack) !== 0) return;
    channelTargets.push({ by: 'channel', idx: i, name: channelName(ch.id, i) });
  });
  const trackTargets: StemTarget[] = tracks
    .filter((t) => t.idx !== 0)
    .map((t) => ({ by: 'track', idx: t.idx, name: t.name }));

  const warnings: string[] = [];
  const masterClips = compiled.audioClips.filter((c) => trackOf(compiled, c.mixerTrack) === 0).length;
  if (channelTargets.length === 0 && trackTargets.length === 0) {
    // Nada separable: el Master es lo único que hay (como antes).
    const master = tracks.find((t) => t.idx === 0);
    return { targets: master ? [{ by: 'track', idx: 0, name: master.name }] : [], warnings };
  }
  if (masterClips > 0) {
    warnings.push(
      tr(
        `${masterClips} clip(s) de audio van directos al Master y no tienen stem propio: llévalos a una pista del mixer para exportarlos aparte.`,
        `${masterClips} audio clip(s) go straight to the Master and have no stem of their own: route them to a mixer track to export them separately.`,
      ),
    );
  }
  return { targets: [...channelTargets, ...trackTargets], warnings };
}
