/**
 * Control segmentado: elegir uno entre pocos (cinco como mucho) a la vista.
 *
 * `radio` elige un valor; `tabs` cambia lo que se ve debajo. Tab entra en la celda
 * elegida y las flechas pasan a la de al lado, que queda elegida al momento.
 */

import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';
import { useClassicLook } from './classic';
import { PopupButton } from './PopupButton';
import { nextSegment, tabStop } from './segments';
import './kit.css';
import './clasico.css';

export interface Segment<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  /** Solo si hace falta decir más que el nombre. */
  title?: string;
  /** Con `tabs`: el `id` de la pestaña y el del panel que enseña. */
  id?: string;
  controls?: string;
}

export interface SegmentedProps<T extends string> {
  /** Qué se elige. */
  label: string;
  /** `null`: ninguna de las que hay. */
  value: T | null;
  options: readonly Segment<T>[];
  onChange: (value: T) => void;
  kind?: 'radio' | 'tabs';
  /** Ocupa todo el ancho que haya. */
  wide?: boolean;
  disabled?: boolean;
  /**
   * Lo de antes, para «Clásico»: las clases de la caja, la opción y la elegida; o, si era
   * un `<select>`, la suya (vacía si no llevaba).
   */
  classic?: { track: string; option: string; on: string } | string;
}

export function Segmented<T extends string>(props: SegmentedProps<T>) {
  const select = useClassicLook(typeof props.classic === 'string' ? props.classic : undefined);
  if (select !== null && props.value !== null) return <PopupButton {...props} value={props.value} classic={select} />;
  return <Segments {...props} />;
}

function Segments<T extends string>({
  label,
  value,
  options,
  onChange,
  kind = 'radio',
  wide = false,
  disabled = false,
  classic,
}: SegmentedProps<T>) {
  const old = useClassicLook(typeof classic === 'object' ? classic : undefined);
  const selected = options.findIndex((o) => o.value === value);
  const enabled = options.map((o) => !disabled && !o.disabled);
  const stop = tabStop(selected, enabled);
  const tabs = kind === 'tabs';

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const from = [...e.currentTarget.children].indexOf(e.target as Element);
    const to = nextSegment(e.key, from, enabled);
    if (to === null) return;
    // La flecha es de aquí: que no mueva también las notas del editor de debajo.
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget.children[to] as HTMLElement).focus();
    if (to !== selected) onChange(options[to]!.value);
  };

  return (
    <div
      className={old ? old.track : 'o-seg'}
      role={tabs ? 'tablist' : 'radiogroup'}
      aria-label={label}
      aria-disabled={disabled || undefined}
      data-wide={(!old && wide) || undefined}
      data-none={(!old && selected < 0) || undefined}
      style={old ? undefined : ({ '--n': options.length, '--i': Math.max(0, selected) } as CSSProperties)}
      onKeyDown={onKeyDown}
    >
      {options.map((o, i) => {
        const on = i === selected;
        return (
          <button
            key={o.value}
            type="button"
            id={o.id}
            role={tabs ? 'tab' : 'radio'}
            aria-checked={tabs ? undefined : on}
            aria-selected={tabs ? on : undefined}
            aria-controls={o.controls}
            className={old ? `${old.option}${on ? ` ${old.on}` : ''}` : undefined}
            tabIndex={i === stop ? 0 : -1}
            disabled={!enabled[i]}
            title={o.title}
            onClick={() => onChange(o.value)}
          >
            {old ? (
              o.label
            ) : (
              <>
                {o.icon}
                <span className="o-seg__text" data-text={o.label}>{o.label}</span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}
