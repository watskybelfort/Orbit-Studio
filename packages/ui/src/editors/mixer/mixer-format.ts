/**
 * Medidas y textos que comparten las piezas del Mixer: el alto del fader, el
 * nivel de fábrica de un envío y cómo se escribe cada valor. Sin React.
 */

import { EFFECT_LABELS, getLocale, tr, type EffectSlot, type MixerTrack, type ParamSpec } from '@orbit/core';
import { type PluginInfo } from '../../state/plugins';
import { localizedDefaultName } from '../../i18n/default-names';
import { channelParamLabel, channelParamOption } from '../channel/param-labels';
import { type InsertIdentity } from './insert-identity';

export const FADER_H = 140;
export const SEND_DEFAULT = 0.7;

// ── Helpers de formato ───────────────────────────────────────────────────────

export function formatPan(v: number): string {
  const p = Math.round(v * 100);
  if (p === 0) return 'C';
  return p < 0 ? `${-p}L` : `${p}R`;
}

/** Etiqueta de una perilla: en español la de core tal cual; en inglés, traducida. */
export function paramLabel(label: string): string {
  return getLocale() === 'en' ? channelParamLabel(label) : label;
}

/** De dónde sale el nombre derivado de un insert, para su tooltip. */
export function derivedFromLabel(from: NonNullable<InsertIdentity['from']>): string {
  if (from === 'carril') return tr('carril de la Playlist', 'Playlist lane');
  if (from === 'canal') return tr('canal', 'channel');
  return tr('carpeta', 'folder');
}

export function formatParam(spec: ParamSpec, v: number): string {
  if (spec.options) {
    const i = Math.min(spec.options.length - 1, Math.max(0, Math.round(v)));
    return channelParamOption(spec.options[i] ?? '');
  }
  if (spec.unit === 'Hz') return v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : `${Math.round(v)} Hz`;
  if (spec.unit === 's') return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
  if (spec.unit === 'dB') return `${v.toFixed(1)} dB`;
  if (spec.unit === 'st') return `${v.toFixed(1)} st`;
  const r = Math.round(v * 100) / 100;
  return spec.unit ? `${r} ${spec.unit}` : `${r}`;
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
