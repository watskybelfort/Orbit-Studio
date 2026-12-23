/**
 * Selector: elegir UN valor de una lista de textos (MEN-14).
 *
 * Es un `<select>` de verdad, así que el teclado, las letras para saltar y el lector
 * de pantalla son los del navegador; con `appearance: base-select` solo cambia quién
 * dibuja la lista, que es la de los menús. Si las opciones llevan color, icono o una
 * segunda línea, no es esto: es un menú.
 *
 * Con `search` y más de una docena de opciones (las pistas o los canales de un proyecto
 * grande), el mismo botón abre la lista con buscador.
 */

import { useRef, useState, type CSSProperties, type Ref } from 'react';
import { tr } from '@orbit/core';
import { MenuPortal } from '../widgets/MenuPortal';
import { useClassicLook } from './classic';
import { useUiStyle } from './use-ui-style';
import { widestLabel } from './option-width';
import { searchRows } from './search';
import { SearchList } from './SearchList';
import './kit.css';
import './clasico.css';

export interface PopupOption<T extends string | number> {
  value: T;
  label: string;
  disabled?: boolean;
}

export interface PopupButtonProps<T extends string | number> {
  /** Qué se elige. */
  label: string;
  value: T;
  options: readonly PopupOption<T>[];
  onChange: (value: T) => void;
  /** 28, o 24 en una barra. */
  size?: 'sm' | 'md';
  /** Ocupa el ancho que haya: en una columna de campos. */
  wide?: boolean;
  /** «Buscar pista»: con más de doce opciones, la lista lleva buscador. */
  search?: string;
  /** Apagado; con un texto, además dice por qué. */
  disabled?: boolean | string;
  title?: string;
  /** El de su `<label htmlFor>`. */
  id?: string;
  /** Su clase de antes, para «Clásico»; vacía si no llevaba. */
  classic?: string;
  ref?: Ref<HTMLSelectElement>;
}

/** Hasta aquí se encuentra de un vistazo. */
const AT_A_GLANCE = 12;

export function PopupButton<T extends string | number>(props: PopupButtonProps<T>) {
  const old = useClassicLook(props.classic);
  // En «Clásico», siempre la lista del sistema.
  const soft = useUiStyle() === 'soft';
  if (soft && props.search && props.options.length > AT_A_GLANCE) return <SearchButton {...props} search={props.search} />;
  const { label, value, options, onChange, size = 'md', wide, disabled = false, title, id, ref } = props;
  return (
    <select
      ref={ref}
      id={id}
      className={old ?? 'o-sel'}
      data-size={old === null ? size : undefined}
      data-wide={(old === null && wide) || undefined}
      style={old === null ? widthOf(options) : undefined}
      aria-label={label}
      title={typeof disabled === 'string' ? disabled : title}
      disabled={disabled !== false}
      value={String(value)}
      onChange={(e) => {
        const chosen = options.find((o) => String(o.value) === e.target.value);
        if (chosen) onChange(chosen.value);
      }}
    >
      {options.map((o) => (
        <option key={o.value} value={String(o.value)} disabled={o.disabled}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** El botón mide la opción elegida: sin esto, elegir otra movía todo lo de al lado. */
const widthOf = (options: readonly PopupOption<string | number>[]) => ({ '--ch': widestLabel(options.map((o) => o.label)) }) as CSSProperties;

function SearchButton<T extends string | number>({
  label, value, options, onChange, size = 'md', wide, disabled = false, title, id, search,
}: PopupButtonProps<T> & { search: string }) {
  const button = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const open = () => {
    const box = button.current!.getBoundingClientRect();
    setAt({ x: box.left, y: box.bottom + 4 });
  };
  const close = () => {
    setAt(null);
    button.current?.focus({ preventScroll: true });
  };
  const rows = options.filter((o) => !o.disabled).map((o) => ({ id: String(o.value), label: o.label, value: o.value }));
  const chosen = options.find((o) => o.value === value)?.label ?? '';
  return (
    <>
      <button
        ref={button}
        type="button"
        id={id}
        className="o-sel o-sel--find"
        data-size={size}
        data-wide={wide || undefined}
        style={widthOf(options)}
        aria-haspopup="dialog"
        aria-expanded={at !== null}
        aria-label={`${label}: ${chosen}`}
        title={typeof disabled === 'string' ? disabled : title}
        disabled={disabled !== false}
        // Dentro de un `<label>`, que el clic no vuelva a llegar desde él.
        onClick={(e) => {
          e.preventDefault();
          if (at) close();
          else open();
        }}
        onKeyDown={(e) => {
          if (at || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
          e.preventDefault();
          e.stopPropagation();
          open();
        }}
      >
        <span className="o-sel__text">{chosen}</span>
      </button>
      {at && (
        <MenuPortal anchor={button.current} x={at.x} y={at.y} className="o-find-menu" onClose={close}>
          <SearchList
            label={search}
            current={String(value)}
            find={(query) => searchRows(rows, query)}
            onPick={(row) => {
              close();
              if (row.value !== value) onChange(row.value);
            }}
            empty={tr('Ninguno se llama así', 'No match')}
          />
        </MenuPortal>
      )}
    </>
  );
}
