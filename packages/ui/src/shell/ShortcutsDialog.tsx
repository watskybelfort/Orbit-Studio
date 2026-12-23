/**
 * "Atajos de teclado" (Ayuda o F1).
 *
 * Los atajos existían solo en `docs/FEATURES.md`: para recordar que Alt+G abre
 * la riff machine había que salir de la app y abrir un markdown. Aquí están
 * dentro, agrupados y con buscador —se escribe "pegar" o "ctrl+v" y sale la
 * fila—, que es como se usa una chuleta de verdad.
 */

import { tr } from '@orbit/core';
import { useMemo, useState } from 'react';
import { EmptyState, SearchField, Sheet } from '../kit';
import { useUiStyle } from '../kit/use-ui-style';
import { SHORTCUTS, type ShortcutRow } from './shortcuts-catalog';
import { IconClose, IconSearch } from '../icons';
import { useUiStore } from '../state/ui';
import './shortcuts.css';

/** Minúsculas y sin acentos, igual que el Browser y la paleta. */
function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

/** Grupos con solo las filas que casan; los que se quedan vacíos no se pintan. */
function filterGroups(query: string) {
  const q = normalize(query.trim());
  if (q === '') return SHORTCUTS;
  return SHORTCUTS.map((g) => ({
    title: g.title,
    rows: g.rows.filter((r: ShortcutRow) =>
      normalize(`${r.keys} ${r.what} ${r.where ?? ''} ${g.title}`).includes(q),
    ),
  })).filter((g) => g.rows.length > 0);
}

/**
 * Parte la combinación en teclas sueltas para pintarlas como teclas.
 *
 * Primero por " · ", que separa ALTERNATIVAS ("Ctrl+Y · Ctrl+Shift+Z" son dos
 * formas de rehacer), y solo después por "+". Partiendo solo por "+" salía una
 * tecla llamada "Y · Ctrl", que no existe.
 */
function keyCombos(keys: string): string[][] {
  return keys.split(' · ').map((combo) => combo.split('+'));
}

export function ShortcutsDialog() {
  const soft = useUiStyle() === 'soft';
  const [query, setQuery] = useState('');
  const close = () => useUiStore.setState({ shortcutsOpen: false });
  const groups = useMemo(() => filterGroups(query), [query]);

  const title = tr('Atajos de teclado', 'Keyboard shortcuts');
  const nothing = tr('Ningún atajo casa con eso.', 'No shortcut matches that.');
  return (
    <Sheet
      open
      onClose={close}
      closeKey="F1"
      closable
      width={560}
      title={title}
      classic={{ dialog: 'sc popup', head: (id) => (
        <div className="sc-head">
          <span id={id} className="sc-title">{title}</span>
          <label className="sc-search-wrap">
            <IconSearch size={13} />
            <input
              data-autofocus=""
              className="sc-search"
              type="text"
              aria-label={tr('Buscar atajos de teclado', 'Search keyboard shortcuts')}
              spellCheck={false}
              placeholder={tr('Buscar (pegar, ctrl+v, piano…)', 'Search (paste, ctrl+v, piano…)')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <button className="sc-close" onClick={close} aria-label={tr('Cerrar', 'Close')}>
            <IconClose className="glyph" size={12} />
          </button>
        </div>
      ) }}
    >
        {soft && (
          <SearchField
            label={tr('Buscar atajos de teclado', 'Search keyboard shortcuts')}
            placeholder={tr('Buscar (pegar, ctrl+v, piano…)', 'Search (paste, ctrl+v, piano…)')}
            data-autofocus=""
            value={query}
            onChange={setQuery}
          />
        )}
        <div className="sc-body">
          {groups.map((g) => (
            <section key={g.title} className="sc-group">
              <h3 className="sc-group-title">{g.title}</h3>
              {g.rows.map((r) => (
                <div key={`${g.title}:${r.keys}:${r.what}`} className="sc-row">
                  <span className="sc-keys">
                    {keyCombos(r.keys).map((combo, c) => (
                      <span key={c} className="sc-combo">
                        {c > 0 && <span className="sc-or">{tr('o', 'or')}</span>}
                        {combo.map((part, i) => (
                          <span key={i}>
                            {i > 0 && <span className="sc-plus">+</span>}
                            <kbd>{part}</kbd>
                          </span>
                        ))}
                      </span>
                    ))}
                  </span>
                  <span className="sc-what">
                    {r.what}
                    {r.where && <span className="sc-where">{r.where}</span>}
                  </span>
                </div>
              ))}
            </section>
          ))}
          {groups.length === 0 && (soft ? <EmptyState live icon={<IconSearch size={32} />} title={nothing} /> : <div className="sc-empty">{nothing}</div>)}
        </div>
    </Sheet>
  );
}
