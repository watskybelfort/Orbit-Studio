/**
 * Contenido del menú «+» de efectos: buscador, familias y «Mis plugins».
 *
 * Lo comparten el Mixer y la pestaña Efectos del Editor de canal; el marco
 * (portal, posición, cierre) lo pone cada uno con su `MenuPortal`. Las reglas
 * —qué familia, qué orden, qué cuadra con la búsqueda— viven en
 * `effect-groups.ts`, que es puro y tiene su test.
 *
 * El foco no sale del buscador: las flechas y el ratón mueven la fila señalada,
 * que es la que mete Intro, y se anuncia con `aria-activedescendant`.
 */

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { tr, type EffectKind } from '@orbit/core';
import { nextMenuIndex } from '../../kit/overlay/typeahead';
import type { PluginInfo } from '../../state/plugins';
import { effectMenu, USER_PLUGINS_TITLE, type EffectChoice } from './effect-groups';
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
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const groups = effectMenu({ voice, query, plugins });
  const rows = groups.flatMap((g) => g.rows);
  const rowId = (i: number): string => `${listId}-${i}`;

  const insert = ({ kind, plugin }: EffectChoice): void => {
    if (kind) onInsert(kind);
    else if (plugin) onInsertPlugin(plugin);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    // Inicio y Fin son del texto; las flechas arriba y abajo, de la lista.
    const to = e.key === 'ArrowDown' || e.key === 'ArrowUp' ? nextMenuIndex(e.key, at, rows.length) : null;
    if (to !== null) {
      setAt(to);
      list.current?.querySelector(`#${CSS.escape(rowId(to))}`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      const row = rows[at];
      if (row) insert(row.item);
    } else return;
    e.preventDefault();
  };

  return (
    <div className="fx-pick">
      <input
        className="fx-pick-search"
        type="search"
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={rows.length > 0 ? rowId(at) : undefined}
        placeholder={tr('Buscar efecto…', 'Search effects…')}
        aria-label={tr('Buscar efecto', 'Search effects')}
        autoFocus
        spellCheck={false}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setAt(0);
          if (list.current) list.current.scrollTop = 0;
        }}
        onKeyDown={onKeyDown}
      />
      <div ref={list} id={listId} className="fx-pick-list" role="listbox" aria-label={tr('Efectos', 'Effects')}>
        {groups.map(({ group, rows: own }) => (
          <div key={group} className="fx-pick-group" role="group" aria-label={group || undefined}>
            {group && <div className="fx-pick-title" aria-hidden="true">{group}</div>}
            {own.map(({ item, at: i }) => (
              <button
                key={item.id}
                id={rowId(i)}
                type="button"
                role="option"
                aria-selected={i === at}
                tabIndex={-1}
                className="menu-item"
                title={item.plugin && tr(`Plugin de usuario (${item.plugin.id}.js)`, `User plugin (${item.plugin.id}.js)`)}
                // Al moverse, y no al entrar: con el ratón quieto encima, las
                // flechas desplazan la lista y no puede quedarse con la fila.
                onPointerMove={() => i !== at && setAt(i)}
                onClick={() => insert(item)}
              >
                {item.label}
              </button>
            ))}
          </div>
        ))}
        {!query && plugins.length === 0 && (
          <div className="fx-pick-group">
            <div className="fx-pick-title">{USER_PLUGINS_TITLE}</div>
            <div className="fx-pick-hint">{tr('Pon archivos .js en la carpeta de plugins', 'Put .js files in the plugins folder')}</div>
          </div>
        )}
        {rows.length === 0 && <div className="fx-pick-hint">{tr('Ningún efecto se llama así', 'No effect matches that name')}</div>}
      </div>
      {footer}
    </div>
  );
}
