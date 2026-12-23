/** El efecto recién añadido a una cadena: con qué entra. */

import { effectMixAt, newId, type EffectKind, type EffectSlot, type Project } from '@orbit/core';
import { defaultPluginParams } from '../../state/plugin-parse';
import { type PluginInfo } from '../../state/plugins';
import { insertEffectParams } from '../mixer/vocal-chain';
import { type ChainAddress } from './chain-address';

/**
 * Con sus perillas de fábrica —el Autotune, ya en la tonalidad del tema— y la
 * mezcla que toca ahí: una reverb no puede llevarse por delante el sonido al que
 * se le pone.
 */
export function newEffectSlot(kind: EffectKind, project: Project, at: ChainAddress): EffectSlot {
  return { id: newId(), kind, enabled: true, mix: effectMixAt(project, at, kind), params: insertEffectParams(kind, project) };
}

/** Un plugin del usuario: con los valores que declara su propio archivo. */
export function newPluginSlot(plugin: PluginInfo): EffectSlot {
  return { id: newId(), kind: 'plugin', enabled: true, mix: 1, params: defaultPluginParams(plugin.params), pluginId: plugin.id };
}
