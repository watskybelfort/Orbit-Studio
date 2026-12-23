/** El efecto recién añadido a una cadena: con qué entra. */

import { effectMixAt, newId, presetValues, type ChainRef, type EffectKind, type EffectPreset, type EffectSlot, type Project, type UserEffectPreset } from '@orbit/core';
import { defaultPluginParams } from '../../state/plugin-parse';
import { type PluginInfo } from '../../state/plugins';
import { insertEffectParams } from '../mixer/vocal-chain';

/**
 * Con sus perillas de fábrica —el Autotune, ya en la tonalidad del tema— y la
 * mezcla que toca ahí: una reverb no puede llevarse por delante el sonido al que
 * se le pone. Con un preajuste, ya con él puesto.
 */
export function newEffectSlot(kind: EffectKind, project: Project, at: ChainRef, preset?: EffectPreset | UserEffectPreset): EffectSlot {
  const slot: EffectSlot = { id: newId(), kind, enabled: true, mix: effectMixAt(project, at, kind), params: insertEffectParams(kind, project, at.chain) };
  if (!preset) return slot;
  const { params, mix = slot.mix } = presetValues(slot, preset);
  return { ...slot, params, mix };
}

/** Un plugin del usuario: con los valores que declara su propio archivo. */
export function newPluginSlot(plugin: PluginInfo): EffectSlot {
  return { id: newId(), kind: 'plugin', enabled: true, mix: 1, params: defaultPluginParams(plugin.params), pluginId: plugin.id };
}
