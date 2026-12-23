/**
 * Botón y botón de icono.
 *
 * El color dice qué hace: lleno, la acción principal, y hay una por ventana;
 * teñido, una acción más; gris, lo demás; sin fondo, lo que casi no se usa; y rojo,
 * borrar.
 */

import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { useClassicLook } from './classic';
import './kit.css';
import './clasico.css';

export type ButtonLook = 'fill' | 'tint' | 'gray' | 'plain' | 'danger';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  look?: ButtonLook;
  /** 24, 28, 32 (el principal de una hoja) o 40 (Inicio). */
  size?: 'sm' | 'md' | 'lg' | 'xl';
  icon?: ReactNode;
  /** Su clase de antes, para «Clásico». */
  classic?: string;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({ look = 'gray', size = 'md', icon, classic, className = '', children, ...rest }: ButtonProps) {
  const old = useClassicLook(classic);
  if (old !== null) {
    return (
      <button type="button" {...rest} className={old}>
        {children}
      </button>
    );
  }
  return (
    <button type="button" {...rest} className={`o-btn ${className}`} data-look={look} data-size={size}>
      {icon}
      {children}
    </button>
  );
}

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  /** Qué hace: es su nombre y su globo. Un icono solo no lo dice. */
  label: string;
  size?: 'sm' | 'md' | 'lg';
  /** Encendido o no, si se queda puesto. */
  on?: boolean;
  /** Su clase de antes y lo que enseñaba, para «Clásico». */
  classic?: { className: string; content: ReactNode };
  ref?: Ref<HTMLButtonElement>;
}

export function IconButton({ label, size = 'md', on, classic, className = '', children, title = label, ...rest }: IconButtonProps) {
  const old = useClassicLook(classic);
  return (
    <button
      type="button"
      {...rest}
      className={old ? old.className : `o-ib ${className}`}
      data-size={old ? undefined : size}
      aria-label={label}
      aria-pressed={on}
      title={title}
    >
      {old ? old.content : children}
    </button>
  );
}
