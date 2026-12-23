/**
 * Campo de una línea. Sin borde: lo dibuja su relleno, y al escribir, el anillo del
 * acento. Si algo está mal, la frase sale debajo y dice cómo se arregla.
 */

import { useId, type InputHTMLAttributes, type ReactNode, type Ref } from 'react';
import { tr } from '@orbit/core';
import { IconClose, IconSearch } from '../icons';
import { useClassicLook } from './classic';
import './kit.css';
import './clasico.css';

export interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size' | 'aria-label'> {
  /** Qué se escribe ahí. Es el nombre del campo; el texto gris de dentro no lo es. */
  label: string;
  /** 24, 28 o 32 (el buscador). */
  size?: 'sm' | 'md' | 'lg';
  icon?: ReactNode;
  /** Detrás de lo escrito: la unidad, o un botón. */
  trailing?: ReactNode;
  /** Qué está mal y cómo se arregla. */
  error?: string | null;
  /** Su clase de antes, para «Clásico». */
  classic?: string;
  ref?: Ref<HTMLInputElement>;
}

export function Field({ label, size = 'md', icon, trailing, error, classic, className = '', ...rest }: FieldProps) {
  const old = useClassicLook(classic);
  const errorId = useId();
  if (old !== null) return <input autoComplete="off" {...rest} className={old} aria-label={label} />;
  return (
    <span className={`o-field ${className}`}>
      <label className="o-fld" data-size={size}>
        {icon}
        <input
          autoComplete="off"
          {...rest}
          aria-label={label}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : rest['aria-describedby']}
        />
        {trailing}
      </label>
      {error && (
        <span id={errorId} className="o-field__error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}

export interface SearchFieldProps extends Omit<FieldProps, 'icon' | 'trailing' | 'error' | 'onChange' | 'value' | 'type'> {
  value: string;
  onChange: (value: string) => void;
}

/** Buscador: con su lupa y, si hay algo escrito, un aspa para vaciarlo. Esc también lo vacía. */
export function SearchField({ value, onChange, size = 'lg', ...rest }: SearchFieldProps) {
  return (
    <Field
      spellCheck={false}
      {...rest}
      type="search"
      size={size}
      icon={<IconSearch size={14} />}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      trailing={
        value !== '' && (
          <button
            type="button"
            className="o-fld__clear"
            aria-label={tr('Vaciar la búsqueda', 'Clear search')}
            title={tr('Vaciar', 'Clear')}
            onClick={(e) => {
              onChange('');
              // El foco sigue en el campo: se vacía para escribir otra cosa.
              e.currentTarget.parentElement?.querySelector('input')?.focus();
            }}
          >
            <IconClose size={10} />
          </button>
        )
      }
    />
  );
}
