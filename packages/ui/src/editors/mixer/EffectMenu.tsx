/**
 * Contenido del menú «+» de efectos: la lista con buscador de Orbit
 * (`kit/SearchList.tsx`) con los efectos, por familias, y «Mis plugins».
 *
 * Lo comparten el Mixer y la pestaña Efectos del Editor de canal; el marco
 * (posición, cierre) lo pone cada uno con su `MenuPortal`. Qué familia, qué
 * orden y con qué palabras se busca, en `effect-groups.ts`.
 */

import type { ReactNode } from 'react';
import { tr, type EffectKind, type EffectPreset, type UserEffectPreset } from '@orbit/core';
import { SearchList } from '../../kit';
import type { SearchListClasses } from '../../kit/SearchList';
import type { PluginInfo } from '../../state/plugins';
import { useUserPresets } from '../fx-chain/user-presets';
import { effectMenu, USER_PLUGINS_TITLE } from './effect-groups';
import './effect-menu.css';

/** El buscador de siempre, para «Clásico». */
export const CLASSIC_FIND: SearchListClasses = {
  box: 'fx-pick',
  input: 'fx-pick-search',
  list: 'fx-pick-list',
  group: 'fx-pick-group',
  title: 'fx-pick-title',
  row: 'menu-item',
  empty: 'fx-pick-hint',
};

interface Props {
  /** Canal de voz: «Para la voz» arriba. */
  voice: boolean;
  plugins: readonly PluginInfo[];
  /** Con `preset`, ya ajustado. */
  onInsert: (kind: EffectKind, preset?: EffectPreset | UserEffectPreset) => void;
  onInsertPlugin: (plugin: PluginInfo) => void;
  /** Lo que va al final (p. ej. «Abrir carpeta de plugins…»). */
  footer?: ReactNode;
}

export function EffectMenu({ voice, plugins, onInsert, onInsertPlugin, footer }: Props) {
  const mine = useUserPresets((s) => s.presets);
  return (
    <SearchList
      label={tr('Buscar efecto', 'Search effects')}
      memory="effects"
      classic={CLASSIC_FIND}
      find={(query, recent) => effectMenu({ voice, query, plugins, recent, mine })}
      onPick={({ kind, plugin, preset }) => {
        if (kind) onInsert(kind, preset);
        else if (plugin) onInsertPlugin(plugin);
      }}
      empty={tr('Ningún efecto se llama así', 'No effect matches that name')}
      note={
        plugins.length === 0 && (
          <div className="fx-pick-group">
            <div className="fx-pick-title">{USER_PLUGINS_TITLE}</div>
            <div className="fx-pick-hint">{tr('Pon archivos .js en la carpeta de plugins', 'Put .js files in the plugins folder')}</div>
          </div>
        )
      }
      footer={footer}
    />
  );
}
