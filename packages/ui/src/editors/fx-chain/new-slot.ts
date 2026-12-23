/** El efecto recién añadido a una cadena: con qué entra. */

import { newId, type EffectKind, type EffectSlot, type Project } from '@orbit/core';
import { defaultPluginParams } from '../../state/plugin-parse';
import { type PluginInfo } from '../../state/plugins';
import { insertEffectParams } from '../mixer/vocal-chain';

/** Con sus perillas de fábrica; el Autotune, ya en la tonalidad del tema. */
export function newEffectSlot(kind: EffectKind, project: Pick<Project, 'key'>): EffectSlot {
  return { id: newId(), kind, enabled: true, mix: 1, params: insertEffectParams(kind, project) };
}

/** Un plugin del usuario: con los valores que declara su propio archivo. */
export function newPluginSlot(plugin: PluginInfo): EffectSlot {
  return { id: newId(), kind: 'plugin', enabled: true, mix: 1, params: defaultPluginParams(plugin.params), pluginId: plugin.id };
}
