/**
 * Medidas y textos que comparten las piezas del Mixer: el alto del fader, el
 * nivel de fábrica de un envío y cómo se escribe cada valor. Sin React.
 */

import { EFFECT_LABELS, tr, type EffectSlot, type MixerTrack } from '@orbit/core';
import { type PluginInfo } from '../../state/plugins';
import { localizedDefaultName } from '../../i18n/default-names';
import { type InsertIdentity } from './insert-identity';

export const FADER_H = 140;
export const SEND_DEFAULT = 0.7;

// Los números y los nombres de los parámetros los escribe core, igual en toda la app.
export { formatPan, formatParamValue as formatParam, paramLabel } from '@orbit/core';

/** De dónde sale el nombre derivado de un insert, para su tooltip. */
export function derivedFromLabel(from: NonNullable<InsertIdentity['from']>): string {
  if (from === 'carril') return tr('carril de la Playlist', 'Playlist lane');
  if (from === 'canal') return tr('canal', 'channel');
  return tr('carpeta', 'folder');
}

export function trackLabel(index: number, mixer: MixerTrack[]): string {
  if (index === 0) return 'Master';
  const name = mixer[index]?.name;
  return name === undefined ? `#${index}` : localizedDefaultName(name);
}

/** Nombre visible de un slot: los kind 'plugin' toman el del registro. */
export function slotLabel(slot: EffectSlot, plugins: PluginInfo[]): string {
  if (slot.kind !== 'plugin') return EFFECT_LABELS[slot.kind];
  return plugins.find((p) => p.id === slot.pluginId)?.name ?? EFFECT_LABELS.plugin;
}
