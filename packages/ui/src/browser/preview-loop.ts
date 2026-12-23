/**
 * Escuchar un sonido del Navegador (PRO-06). Un golpe suena tal cual. Un loop
 * suena como va a caer: a tempo, en tono, a su volumen y en el compás.
 *
 * En un proyecto vacío no hay a qué cuadrarlo: suena como viene, que es también
 * como cae (y al soltarlo se ofrece usar su tempo).
 */

import type { PreviewFit } from '@orbit/engine';
import type { SoundEntry } from '@orbit/sound-library';
import { store } from '../state/app';
import { analyzeSampleRef } from '../state/audio-analysis';
import { planAutoMatch, projectHasTempoMaterial } from '../state/auto-match';
import { isLoopEntry } from './filters';
import type { PreviewMode } from './library-prefs';
import { heardPlan, landedGain, previewFitOf } from './preview-fit';
import { rememberHeard } from './preview-state';
import { pathOf, previewSound, sha1Hex } from './sound-actions';

export interface Preview {
  /** En bucle: suena hasta que se calla. */
  looping: boolean;
  /** Cuánto dura lo que suena, si se acaba solo. */
  seconds: number;
}

/** null: se pidió otro sonido antes de que este llegara a sonar. */
export async function previewEntry(
  entry: SoundEntry,
  mode: PreviewMode,
  volume: number,
  isCurrent: () => boolean,
): Promise<Preview | null> {
  if (!isLoopEntry(entry)) {
    const played = await previewSound(entry, (entry.gainSuggestion ?? 0.9) * volume, isCurrent);
    return played ? { looping: false, seconds: entry.durationSec || 2 } : null;
  }
  let fit: PreviewFit | null = null;
  const played = await previewSound(entry, (entry.gainSuggestion ?? 1) * volume, isCurrent, async (bytes, duration) => {
    const summary = await analyzeSampleRef(
      { id: entry.id, name: entry.name, path: pathOf(entry, entry.file), hash: (await sha1Hex(bytes)) ?? entry.id, duration },
      { requireGrid: true },
    );
    const { project } = store;
    const heard = projectHasTempoMaterial(project) && summary ? { tempo: mode.tempo, key: mode.key } : null;
    rememberHeard(entry.id, heard);
    if (!summary) {
      fit = { ratio: 1, pitch: 0, from: 0, period: mode.loop ? duration : 0, atBar: true };
      return { fit };
    }
    const full = planAutoMatch(project, summary, 'auto', { name: entry.name, category: entry.category });
    fit = previewFitOf(full, heard ?? { tempo: false, key: false }, project, mode.loop);
    if (!heard?.tempo && !heard?.key) return { fit };
    return { fit, gain: landedGain(heardPlan(full, heard), entry.gainSuggestion) * volume };
  });
  if (!played) return null;
  const sounding = fit as PreviewFit | null;
  return { looping: mode.loop, seconds: (entry.durationSec || 2) / (sounding?.ratio ?? 1) };
}
