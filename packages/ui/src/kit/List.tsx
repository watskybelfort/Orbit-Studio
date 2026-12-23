/**
 * Lista agrupada: la de Ajustes y la de las opciones de Exportar. Una tarjeta por
 * grupo, con su título encima y la explicación debajo; en cada fila, el nombre a la
 * izquierda y el control a la derecha.
 */

import { useId, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { IconChevron } from '../icons';
import { useClassicLook } from './classic';
import './kit.css';
import './clasico.css';

/** Una ficha de color con el icono de la sección. Solo para Ajustes. */
export function Tile({ color, children }: { color: 1 | 2 | 3 | 4 | 5 | 6; children: ReactNode }) {
  return (
    <span className="o-tile" data-tile={color} aria-hidden="true">
      {children}
    </span>
  );
}

export interface ListGroupProps {
  title?: string;
  /** La explicación, en letra pequeña y debajo de la tarjeta. */
  note?: ReactNode;
  /** Qué ha fallado: en rojo, y lo lee en voz alta el lector de pantalla. */
  error?: ReactNode;
  children: ReactNode;
  /** Sin tarjeta detrás: lo de dentro ya son tarjetas o fichas. */
  bare?: boolean;
  /**
   * Las clases de antes, para «Clásico»: la del título, la de la nota (sin ella no la
   * había) y la de la caja, si iba en una.
   */
  classic?: { title?: string; note?: string; error?: string; box?: string };
}

export function ListGroup({ title, note, error, children, bare, classic }: ListGroupProps) {
  const id = useId();
  const old = useClassicLook(classic);
  if (old) {
    const inside = (
      <>
        {title && old.title !== undefined && <h3 className={old.title}>{title}</h3>}
        {children}
        {note && old.note !== undefined && <p className={old.note}>{note}</p>}
        {error && (
          <p className={old.error} role="alert">
            {error}
          </p>
        )}
      </>
    );
    return old.box === undefined ? inside : <section className={old.box}>{inside}</section>;
  }
  return (
    <section className="o-grp" aria-labelledby={title ? id : undefined}>
      {title && (
        <h3 id={id} className="o-grp__title">
          {title}
        </h3>
      )}
      {bare ? children : <div className="o-list">{children}</div>}
      {note && <p className="o-grp__note">{note}</p>}
      {error && (
        <p className="o-grp__note" data-kind="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

interface RowText {
  label: ReactNode;
  /** Segunda línea, pequeña. */
  detail?: ReactNode;
  /** Va con su `Tile`. */
  tile?: ReactNode;
}

const RowBody = ({ label, detail, tile }: RowText) => (
  <>
    {tile}
    <span className="o-cell__text">
      <span className="o-cell__label">{label}</span>
      {detail && <span className="o-cell__detail">{detail}</span>}
    </span>
  </>
);

export interface ListRowProps extends RowText {
  /** El control, a la derecha. */
  children?: ReactNode;
  disabled?: boolean;
  /** El control ocupa lo que queda: un segmentado de tres, un deslizador. */
  wide?: boolean;
  /** Las clases de antes, para «Clásico»: la fila y su nombre. */
  classic?: { row: string; label: string };
}

/** Fila con su control. El nombre del control lo lleva él: aquí no hay `label` que asociar. */
export function ListRow({ label, detail, tile, children, disabled, wide, classic }: ListRowProps) {
  const old = useClassicLook(classic);
  if (old) {
    return (
      <div className={old.row}>
        <span className={old.label}>{label}</span>
        {children}
      </div>
    );
  }
  return (
    <div className="o-cell" data-wide={wide || undefined} data-tile={tile ? '' : undefined} aria-disabled={disabled || undefined}>
      <RowBody label={label} detail={detail} tile={tile} />
      {children}
    </div>
  );
}

export interface ListButtonProps extends RowText, Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'value'> {
  /** Lo que hay puesto, a la derecha y en gris. */
  value?: ReactNode;
  /** Lleva a otra pantalla. */
  chevron?: boolean;
}

/** Fila que se pulsa entera. */
export function ListButton({ label, detail, tile, value, chevron, ...rest }: ListButtonProps) {
  return (
    <button type="button" {...rest} className="o-cell" data-tile={tile ? '' : undefined}>
      <RowBody label={label} detail={detail} tile={tile} />
      {value && <span className="o-cell__value">{value}</span>}
      {chevron && (
        <span className="o-cell__chevron">
          <IconChevron size={14} />
        </span>
      )}
    </button>
  );
}
