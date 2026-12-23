import { defaultMixerTrackName } from '@orbit/core';

/** Nombre de la pista de mixer a la que sale un canal. */
export function mixerTrackLabel(index: number, names: string[]): string {
  if (index === 0) return 'Master';
  return `${index} — ${names[index] ?? defaultMixerTrackName(index)}`;
}
