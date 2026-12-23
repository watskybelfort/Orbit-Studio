/**
 * Selector: elegir UN valor de una lista de textos (MEN-14).
 *
 * Es un `<select>` de verdad, así que el teclado, las letras para saltar y el lector
 * de pantalla son los del navegador; con `appearance: base-select` solo cambia quién
 * dibuja la lista, que es la de los menús. Si las opciones llevan color, icono o una
 * segunda línea, no es esto: es un menú.
 */

import type { CSSProperties } from 'react';
import { useClassicLook } from './classic';
import { widestLabel } from './option-width';
import './kit.css';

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
  /** Apagado; con un texto, además dice por qué. */
  disabled?: boolean | string;
  title?: string;
  /** Su clase de antes, para «Clásico». */
  classic?: string;
}

export function PopupButton<T extends string | number>({
  label,
  value,
  options,
  onChange,
  size = 'md',
  disabled = false,
  title,
  classic,
}: PopupButtonProps<T>) {
  const old = useClassicLook(classic);
  return (
    <select
      className={old ?? 'o-sel'}
      data-size={old === null ? size : undefined}
      // El botón mide la opción elegida: sin esto, elegir otra movía todo lo de al lado.
      style={old === null ? ({ '--ch': widestLabel(options.map((o) => o.label)) } as CSSProperties) : undefined}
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
