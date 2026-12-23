/**
 * Las chapas de una tira: lo que hay que saber de por dónde entra y sale su audio y no
 * dice ya su nombre. Lo normal —va al Master, y se llama como lo que le llega— no lleva
 * chapa: la columna de la derecha lo cuenta siempre. Puro.
 */

import { tr, type MixerTrack } from '@orbit/core';
import { PRINTED_BADGE, printedBadge } from './input-chain';
import { type InsertIdentity } from './insert-identity';
import { trackLabel } from './mixer-format';

export interface StripTag {
  kind: 'printed' | 'bus' | 'source' | 'route';
  text: string;
  title: string;
  /** El color de lo que nombra (del proyecto). */
  color?: string;
}

export interface NamedSource {
  name: string;
  color: string;
}

const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

export function stripTags(
  track: Pick<MixerTrack, 'inputSlots' | 'routeTo'>,
  identity: Pick<InsertIdentity, 'name'>,
  { bus, sources = [], mixer }: { bus?: NamedSource; sources?: readonly NamedSource[]; mixer: MixerTrack[] },
): StripTag[] {
  const tags: StripTag[] = [];
  const printed = printedBadge(track);
  if (printed.show) tags.push({ kind: 'printed', text: PRINTED_BADGE, title: printed.title });
  if (bus && !sameName(bus.name, identity.name)) {
    tags.push({
      kind: 'bus',
      text: bus.name,
      color: bus.color,
      title: tr(`Bus de la carpeta "${bus.name}" del Channel Rack`, `Bus of the "${bus.name}" folder in the Channel Rack`),
    });
  }
  if (sources.some((s) => !sameName(s.name, identity.name))) {
    const names = sources.map((s) => s.name).join(', ');
    tags.push({
      kind: 'source',
      text: `← ${sources[0]!.name}${sources.length > 1 ? ` +${sources.length - 1}` : ''}`,
      color: sources[0]!.color,
      title: tr(`Entra el audio de: ${names} (Playlist)`, `Audio coming in from: ${names} (Playlist)`),
    });
  }
  if (track.routeTo !== null && track.routeTo !== 0) {
    const to = trackLabel(track.routeTo, mixer);
    tags.push({
      kind: 'route',
      text: `→ ${to}`,
      color: mixer[track.routeTo]?.color,
      title: tr(`Sale por «${to}» en vez de ir al Master`, `Goes out through “${to}” instead of the Master`),
    });
  }
  return tags;
}
