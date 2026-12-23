/**
 * Lo de una hoja de trabajo —Exportar, Compositor, Separar stems, Colaboración—: el
 * cuerpo se desplaza y el pie se queda, con lo secundario a la izquierda y el único
 * botón lleno a la derecha.
 */

import type { ReactNode } from 'react';
import { ListRow } from './List';
import { Switch } from './Switch';
import { useClassicLook } from './classic';
import './kit.css';
import './clasico.css';

export interface FormProps {
  children: ReactNode;
  /** Encima de los botones: avisos, estado y errores. */
  above?: ReactNode;
  start?: ReactNode;
  /** A la derecha: aquí va el botón lleno, y es el último. */
  end?: ReactNode;
  /** Lo de antes, para «Clásico»: sus clases y su pie entero. */
  classic: { panel: string; body?: string; foot?: ReactNode };
}

export function Form({ children, above, start, end, classic }: FormProps) {
  const old = useClassicLook(classic);
  if (old) {
    return (
      <div className={old.panel}>
        {old.body === undefined ? children : <div className={old.body}>{children}</div>}
        {old.foot}
      </div>
    );
  }
  return (
    <div className="o-form">
      <div className="o-form__body">{children}</div>
      {(above || start || end) && (
        <footer className="o-form__foot">
          {above}
          {(start || end) && (
            <div className="o-form__acts">
              <div>{start}</div>
              <div>{end}</div>
            </div>
          )}
        </footer>
      )}
    </div>
  );
}

export interface MoreProps {
  /** Lo que se ve plegado. */
  label: string;
  open?: boolean;
  onToggle?: (open: boolean) => void;
  children: ReactNode;
  classic?: { box: string; label: string; body: string };
}

/** Lo que casi no se usa, plegado. */
export function More({ label, open, onToggle, children, classic }: MoreProps) {
  const old = useClassicLook(classic);
  return (
    <details className={old ? old.box : 'o-more'} open={open} onToggle={(e) => onToggle?.(e.currentTarget.open)}>
      <summary className={old?.label}>{label}</summary>
      <div className={old ? old.body : 'o-more__body'}>{children}</div>
    </details>
  );
}

export interface SwitchRowProps {
  label: string;
  /** Qué pasa al encenderlo, si el nombre no lo dice. */
  detail?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  title?: string;
  /** Delante del interruptor: el valor que va con él. */
  before?: ReactNode;
  /** Lo de antes, para «Clásico»: una casilla con su frase. */
  classic?: { row: string; text?: ReactNode };
}

/** Fila de una lista con su interruptor. */
export function SwitchRow({ label, detail, checked, onChange, disabled, title, before, classic }: SwitchRowProps) {
  const old = useClassicLook(classic);
  if (old) {
    return (
      <label className={old.row} title={title}>
        <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        {old.text ?? label}
      </label>
    );
  }
  return (
    <ListRow label={label} detail={detail} disabled={disabled}>
      {before}
      <Switch label={label} checked={checked} onChange={onChange} disabled={disabled} title={title} />
    </ListRow>
  );
}

export interface ProgressProps {
  label: string;
  /** De 0 a 1; `null` si no se sabe cuánto falta. */
  value: number | null;
  classic?: { track: string; fill: string };
}

export function Progress({ label, value, classic }: ProgressProps) {
  const old = useClassicLook(classic);
  const percent = value === null ? null : Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div
      className={old ? old.track : 'o-prog'}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent ?? undefined}
      data-unknown={percent === null || undefined}
    >
      <span className={old?.fill} style={percent === null ? undefined : { width: `${percent}%` }} />
    </div>
  );
}
