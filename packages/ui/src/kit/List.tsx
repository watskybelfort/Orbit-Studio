/**
 * Lista agrupada: la de Ajustes y la de las opciones de Exportar. Una tarjeta por
 * grupo, con su título encima y la explicación debajo; en cada fila, el nombre a la
 * izquierda y el control a la derecha.
 */

import { useId, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { IconChevron } from '../icons';
import './kit.css';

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
}

export function ListGroup({ title, note, error, children }: ListGroupProps) {
  const id = useId();
  return (
    <section className="o-grp" aria-labelledby={title ? id : undefined}>
      {title && (
        <h3 id={id} className="o-grp__title">
          {title}
        </h3>
      )}
      <div className="o-list">{children}</div>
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
}

/** Fila con su control. El nombre del control lo lleva él: aquí no hay `label` que asociar. */
export function ListRow({ label, detail, tile, children, disabled }: ListRowProps) {
  return (
    <div className="o-cell" data-tile={tile ? '' : undefined} aria-disabled={disabled || undefined}>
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
