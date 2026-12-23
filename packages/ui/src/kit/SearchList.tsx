/**
 * Lista con buscador, para elegir entre más de una docena: los efectos, los canales, los
 * preajustes y la paleta. Va dentro de lo que la abre (`MenuPortal` o un diálogo), que es
 * quien la coloca y la cierra.
 *
 * El foco no sale del campo: ↓ ↑ y el ratón mueven la fila señalada, que es la que elige
 * Intro, y RePág y AvPág van de ocho en ocho. Qué sale y en qué orden, `search.ts`.
 */

import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useClassicLook } from './classic';
import { SearchField } from './Field';
import { nextMenuIndex } from './overlay/typeahead';
import type { Group } from './rank';
import { recentPicks, rememberPick } from './recent-picks';
import type { SearchRow } from './search';
import './kit.css';
import './clasico.css';

/** Cuántas filas salta RePág. */
const PAGE = 8;

export interface SearchListClasses {
  box?: string;
  input: string;
  list: string;
  group: string;
  title: string;
  row: string;
  on?: string;
  name?: string;
  detail?: string;
  aside?: string;
  empty: string;
}

export interface SearchListProps<T extends SearchRow> {
  /** Qué se busca: «Buscar efecto». */
  label: string;
  placeholder?: string;
  /** Lo que se enseña con lo escrito: `searchRows` con las filas de cada cual. */
  find: (query: string, recent: readonly string[]) => Group<string, T>[];
  onPick: (row: T) => void;
  /** Nombre de su memoria: lo último elegido sale arriba. */
  memory?: string;
  /** La que está puesta: lleva la marca y sale señalada al abrir. */
  current?: string | null;
  /** Qué se lee si nada casa. */
  empty: string;
  /** Al final de la lista, sin nada escrito. */
  note?: ReactNode;
  /** Fijo debajo. */
  footer?: ReactNode;
  /** `lg`, la de la paleta. */
  size?: 'md' | 'lg';
  /** Sus clases de antes, para «Clásico». */
  classic?: SearchListClasses;
}

export function SearchList<T extends SearchRow>({
  label, placeholder, find, onPick, memory, current = null, empty, note, footer, size = 'md', classic,
}: SearchListProps<T>) {
  const old = useClassicLook(classic);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [query, setQuery] = useState('');
  // Quietos mientras está abierta: elegir una reordenaría la lista bajo el dedo.
  const [recent] = useState(() => (memory ? recentPicks(memory) : []));
  const groups = find(query, recent);
  const rows = groups.flatMap((g) => g.rows.map((r) => r.item));
  const [at, setAt] = useState(() => Math.max(0, rows.findIndex((row) => row.id === current)));
  const rowId = (i: number): string => `${listId}-${i}`;
  const showRow = (i: number, block: ScrollLogicalPosition): void =>
    list.current?.querySelector(`#${CSS.escape(rowId(i))}`)?.scrollIntoView({ block });

  // Al abrir, la que está puesta queda a la vista. Y el ancho es ya el de siempre: si no,
  // la caja se encogería con cada letra.
  const box = useRef<HTMLDivElement>(null);
  const first = useRef(at);
  useLayoutEffect(() => {
    box.current!.style.minWidth = `${box.current!.offsetWidth}px`;
    if (first.current > 0) list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'center' });
  }, []);

  const pick = (row: T): void => {
    if (memory) rememberPick(memory, row.id);
    onPick(row);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.nativeEvent.isComposing) return;
    const last = rows.length - 1;
    // Inicio y Fin son del texto; lo que va arriba y abajo, de la lista.
    const to =
      e.key === 'ArrowDown' || e.key === 'ArrowUp' ? nextMenuIndex(e.key, at, rows.length)
      : last < 0 ? null
      : e.key === 'PageDown' ? Math.min(last, at + PAGE)
      : e.key === 'PageUp' ? Math.max(0, at - PAGE)
      : null;
    if (to !== null) {
      setAt(to);
      showRow(to, 'nearest');
    } else if (e.key === 'Enter') {
      const row = rows[at];
      if (row) pick(row);
    } else return;
    e.preventDefault();
  };

  return (
    <div ref={box} className={old ? old.box : 'o-find'} data-size={old ? undefined : size}>
      <SearchField
        label={label}
        placeholder={placeholder ?? `${label}…`}
        size={size === 'lg' ? 'lg' : 'md'}
        classic={classic?.input}
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={rows.length > 0 ? rowId(at) : undefined}
        autoFocus
        value={query}
        onChange={(text) => {
          setQuery(text);
          setAt(0);
          if (list.current) list.current.scrollTop = 0;
        }}
        onKeyDown={onKeyDown}
      />
      <div ref={list} id={listId} className={old ? old.list : 'o-find__list'} role="listbox" aria-label={label}>
        {groups.map(({ group, rows: own }) => (
          <div key={group} className={old ? old.group : 'o-find__group'} role="group" aria-label={group || undefined}>
            {group && <div className={old ? old.title : 'o-find__title'} aria-hidden="true">{group}</div>}
            {own.map(({ item, at: i }) => (
              <button
                key={item.id}
                id={rowId(i)}
                type="button"
                role="option"
                aria-selected={i === at}
                data-current={item.id === current || undefined}
                tabIndex={-1}
                className={old ? `${old.row}${i === at && old.on ? ` ${old.on}` : ''}` : 'o-find__row'}
                // Solo si el ratón se mueve de verdad: al abrirse debajo de él, o al
                // desplazarla las flechas, el navegador también avisa.
                onPointerMove={(e) => {
                  if (i !== at && (e.movementX !== 0 || e.movementY !== 0)) setAt(i);
                }}
                onClick={() => pick(item)}
              >
                <span className={old ? old.name : 'o-find__name'}>{item.label}</span>
                {item.detail && <span className={old ? old.detail : 'o-find__detail'}>{item.detail}</span>}
                {item.aside && <span className={old ? old.aside : 'o-find__aside'}>{item.aside}</span>}
              </button>
            ))}
          </div>
        ))}
        {!query && note}
        {rows.length === 0 && (
          <div className={old ? old.empty : 'o-find__empty'} role="status">
            {empty}
          </div>
        )}
      </div>
      {footer}
    </div>
  );
}
