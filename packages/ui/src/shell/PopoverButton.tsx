/**
 * Un botón de la barra que abre un cuadro con mandos dentro, cuando una lista de menú se
 * queda corta: el tempo, las herramientas, los escritorios. Abre, cierra y se releva con
 * los de al lado igual que un menú.
 */

import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { wrapTab } from '../kit/overlay/keys';
import { Overlay } from '../kit/overlay/Overlay';
import { BY_KEY, barButton, type Opened } from './menu-list';
import './popover.css';

export interface PopoverButtonProps {
  children: ReactNode;
  /** Qué es: nombre del botón y del cuadro. */
  label: string;
  title?: string;
  className?: string;
  /** De la caja de dentro. */
  bodyClass?: string;
  /** `menu`: solo se elige una cosa. Sin decirlo, hay mandos. */
  role?: 'menu' | 'dialog';
  body: (close: () => void) => ReactNode;
  onBodyKey?: (e: KeyboardEvent<HTMLDivElement>) => void;
}

export function PopoverButton({ children, label, title = label, className, bodyClass = '', role = 'dialog', body, onBodyKey }: PopoverButtonProps) {
  const [open, setOpen] = useState<Opened | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => setOpen(null);
  return (
    <>
      <button
        ref={button}
        type="button"
        className={className}
        title={title}
        aria-label={label}
        {...barButton(open !== null, setOpen)}
        aria-haspopup={role}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          setOpen(BY_KEY);
        }}
      >
        {children}
      </button>
      {open && (
        <Overlay
          kind="menu"
          role={role}
          anchor={button.current}
          placement="below"
          label={label}
          focus={open.keyboard ? 'first' : 'surface'}
          instant={open.instant}
          onClose={close}
          className={`popup tb-pop ${bodyClass}`}
          onKeyDown={(e) => {
            onBodyKey?.(e);
            if (!e.defaultPrevented) wrapTab(e, e.currentTarget);
          }}
        >
          {body(close)}
        </Overlay>
      )}
    </>
  );
}
