/**
 * Contenido del menú «+» de efectos: buscador, familias y «Mis plugins».
 *
 * Lo comparten el Mixer y la pestaña Efectos del Editor de canal; el marco
 * (portal, posición, cierre) lo pone cada uno con su `MenuPortal`. Las reglas
 * —qué familia, qué orden, qué cuadra con la búsqueda— viven en
 * `effect-groups.ts`, que es puro y tiene su test.
 */

import { useState, type ReactNode } from 'react';
import { EFFECT_LABELS, tr, type EffectKind } from '@orbit/core';
import type { PluginInfo } from '../../state/plugins';
import { effectMenuGroups, pluginMatches, USER_PLUGINS_TITLE } from './effect-groups';
import './effect-menu.css';

interface Props {
  /** Canal de voz: «Para la voz» arriba. */
  voice: boolean;
  plugins: readonly PluginInfo[];
  onInsert: (kind: EffectKind) => void;
  onInsertPlugin: (plugin: PluginInfo) => void;
  /** Lo que va al final (p. ej. «Abrir carpeta de plugins…»). */
  footer?: ReactNode;
}

export function EffectMenu({ voice, plugins, onInsert, onInsertPlugin, footer }: Props) {
  const [query, setQuery] = useState('');
  const groups = effectMenuGroups({ voice, query });
  const shownPlugins = plugins.filter((p) => pluginMatches(p, query));
  const first = groups[0]?.kinds[0];

  return (
    <div className="fx-pick">
      <input
        className="fx-pick-search"
        type="search"
        placeholder={tr('Buscar efecto…', 'Search effects…')}
        aria-label={tr('Buscar efecto', 'Search effects')}
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          // Intro inserta el primero que se ve: buscar «auto» + Intro.
          if (e.key === 'Enter') {
            e.preventDefault();
            if (first) onInsert(first);
            else if (shownPlugins[0]) onInsertPlugin(shownPlugins[0]);
          }
        }}
      />
      <div className="fx-pick-list">
        {groups.map((g) => (
          <div key={g.id} className="fx-pick-group" role="group" aria-label={g.label}>
            <div className="fx-pick-title">{g.label}</div>
            {g.kinds.map((kind) => (
              <button key={kind} className="menu-item" onClick={() => onInsert(kind)}>
                {EFFECT_LABELS[kind]}
              </button>
            ))}
          </div>
        ))}
        {(shownPlugins.length > 0 || !query) && (
          <div className="fx-pick-group" role="group" aria-label={USER_PLUGINS_TITLE}>
            <div className="fx-pick-title">{USER_PLUGINS_TITLE}</div>
            {shownPlugins.map((p) => (
              <button
                key={p.id}
                className="menu-item"
                title={tr(`Plugin de usuario (${p.id}.js)`, `User plugin (${p.id}.js)`)}
                onClick={() => onInsertPlugin(p)}
              >
                {p.name}
              </button>
            ))}
            {plugins.length === 0 && <div className="fx-pick-hint">{tr('Pon archivos .js en la carpeta de plugins', 'Put .js files in the plugins folder')}</div>}
          </div>
        )}
        {groups.length === 0 && shownPlugins.length === 0 && (
          <div className="fx-pick-hint">{tr('Ningún efecto se llama así', 'No effect matches that name')}</div>
        )}
      </div>
      {footer}
    </div>
  );
}
