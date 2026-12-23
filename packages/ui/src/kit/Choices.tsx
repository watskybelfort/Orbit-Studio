/**
 * Elegir viendo: `Choices` es una rejilla de tarjetas y se queda con una; `Chips`,
 * fichas que se encienden, las que haga falta.
 */

import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';
import { useClassicLook } from './classic';
import { nextSegment, tabStop } from './segments';
import './kit.css';
import './clasico.css';

export interface Choice<T extends string> {
  value: T;
  label: string;
  /** Qué sale si se elige, en pocas palabras. */
  detail?: ReactNode;
  icon?: ReactNode;
  title?: string;
  disabled?: boolean;
}

export interface ChoicesProps<T extends string> {
  label: string;
  /** `null`: ninguna de las que hay. */
  value: T | null;
  options: readonly Choice<T>[];
  onChange: (value: T) => void;
  columns?: number;
  disabled?: boolean;
  /** Las clases de antes, para «Clásico»: allí solo se lee el nombre. */
  classic?: { track: string; option: string; on: string; text?: string };
}

export function Choices<T extends string>({ label, value, options, onChange, columns = 3, disabled = false, classic }: ChoicesProps<T>) {
  const old = useClassicLook(classic);
  const selected = options.findIndex((o) => o.value === value);
  const enabled = options.map((o) => !disabled && !o.disabled);
  const stop = tabStop(selected, enabled);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const from = [...e.currentTarget.children].indexOf(e.target as Element);
    const to = nextSegment(e.key, from, enabled);
    if (to === null) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget.children[to] as HTMLElement).focus();
    if (to !== selected) onChange(options[to]!.value);
  };

  return (
    <div
      className={old ? old.track : 'o-cards'}
      role="radiogroup"
      aria-label={label}
      style={old ? undefined : ({ '--n': columns } as CSSProperties)}
      onKeyDown={onKeyDown}
    >
      {options.map((o, i) => {
        const on = i === selected;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            className={old ? `${old.option}${on ? ` ${old.on}` : ''}` : 'o-card'}
            tabIndex={i === stop ? 0 : -1}
            disabled={!enabled[i]}
            title={o.title}
            onClick={() => onChange(o.value)}
          >
            {old ? (
              old.text ? <span className={old.text}>{o.label}</span> : o.label
            ) : (
              <>
                {o.icon}
                <span className="o-card__name">{o.label}</span>
                {o.detail && <span className="o-card__detail">{o.detail}</span>}
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}

export interface Chip<T extends string> {
  value: T;
  label: string;
  title?: string;
  disabled?: boolean;
}

export interface ChipsProps<T extends string> {
  label: string;
  /** Las encendidas. */
  value: readonly T[];
  options: readonly Chip<T>[];
  onToggle: (value: T) => void;
  disabled?: boolean;
  /** Lo de antes, para «Clásico»: casillas con su nombre. */
  classic?: { box: string; option: string; off?: string };
}

export function Chips<T extends string>({ label, value, options, onToggle, disabled = false, classic }: ChipsProps<T>) {
  const old = useClassicLook(classic);
  if (old) {
    return (
      <div className={old.box}>
        {options.map((o) => (
          <label key={o.value} className={`${old.option}${o.disabled && old.off ? ` ${old.off}` : ''}`} title={o.title}>
            <input type="checkbox" checked={value.includes(o.value)} disabled={disabled || o.disabled} onChange={() => onToggle(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
    );
  }
  return (
    <div className="o-chips" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className="o-chip"
          aria-pressed={value.includes(o.value)}
          disabled={disabled || o.disabled}
          title={o.title}
          onClick={() => onToggle(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
