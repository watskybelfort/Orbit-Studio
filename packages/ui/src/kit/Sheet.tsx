/**
 * Hoja: para preguntar o rellenar algo antes de seguir. Tapa la app con un velo.
 *
 * Es un `<dialog>` modal: el navegador la pone encima de todo, encierra el Tab y deja
 * quieto lo de detrás. Esc lo reparte la pila (`overlay/host.ts`), así que si dentro
 * hay un menú abierto se cierra ese y no la hoja; y al cerrarla, el foco vuelve a quien
 * lo tenía. El fundido de salida es de CSS y nada lo espera.
 *
 * El foco entra en lo que lleve `data-autofocus` o, si no, en lo primero que se pueda
 * usar. En una pregunta que borra, ponlo en «Cancelar». Con `data-autofocus="quiet"` entra
 * sin dibujar el aro: la hoja que sale sola, sin que nadie la pida.
 */

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { tr } from '@orbit/core';
import { IconClose } from '../icons';
import { IconButton } from './Button';
import { useClassicLook } from './classic';
import { giveBack, installOverlays, nextLayerId, opener, pushLayer } from './overlay/host';
import { quietFocus } from './quiet-focus';
import './kit.css';
import './clasico.css';

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  detail?: ReactNode;
  /** Delante del título: el emblema. */
  lead?: ReactNode;
  /** De 300 a 560. */
  width?: number;
  /** `explicit`: un clic fuera no la cierra, que se perdería lo escrito. */
  dismiss?: 'backdrop' | 'explicit';
  /** Con aspa arriba: la que se lee, y no tiene un «Cancelar» en el pie. */
  closable?: boolean;
  children?: ReactNode;
  /** Los botones del pie, con el principal a la derecha. */
  actions?: ReactNode;
  /** A la izquierda del pie. */
  start?: ReactNode;
  /** Uno debajo de otro y a lo ancho: una pregunta. */
  stacked?: boolean;
  /** Una tecla más que la cierra: la que la abrió. */
  closeKey?: string;
  /**
   * Lo de antes, para «Clásico»: la clase del diálogo y su cabecera entera, que se nombra
   * con ese `id`. Con `actions`, la clase del pie; sin ella, el pie va dentro de `children`.
   */
  classic?: { dialog: string; head: (id: string) => ReactNode; actions?: string };
}

const FIRST = 'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]';

export function Sheet({
  open, onClose, title, detail, lead, width = 420, dismiss = 'backdrop', closable, children, actions, start, stacked, closeKey, classic,
}: SheetProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const old = useClassicLook(classic);
  const latest = useRef(onClose);
  latest.current = onClose;
  /** Sigue en el documento mientras se funde. */
  const [here, setHere] = useState(open);
  if (open && !here) setHere(true);

  useLayoutEffect(() => {
    const el = dialog.current;
    if (!open || !el) return;
    const view = el.ownerDocument.defaultView ?? window;
    installOverlays(view);
    const { back } = opener(view);
    el.showModal();
    const chosen = el.querySelector<HTMLElement>('[data-autofocus]');
    if (chosen?.dataset['autofocus'] === 'quiet') quietFocus(chosen);
    else (chosen ?? el.querySelector<HTMLElement>(FIRST) ?? el).focus({ preventScroll: true });
    const remove = pushLayer({
      id: nextLayerId(), kind: 'dialog', parent: null, escape: 'always', outside: false, el, anchor: null, trigger: null, back,
      close: () => latest.current(),
    });
    return () => {
      remove();
      el.close();
      giveBack(back, el);
    };
  }, [open]);

  useEffect(() => {
    const el = dialog.current;
    if (open || !el) return;
    const ms = Number.parseFloat(getComputedStyle(el).getPropertyValue('--t-exit'));
    const timer = setTimeout(() => setHere(false), ms || 0);
    return () => clearTimeout(timer);
  }, [open]);

  if (!here) return null;

  const onPointerDown = (e: PointerEvent<HTMLDialogElement>) => {
    if (dismiss === 'explicit' || e.target !== e.currentTarget) return;
    const box = e.currentTarget.getBoundingClientRect();
    const inside = e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom;
    if (!inside) onClose();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // Que Ctrl+S, F5 o Espacio no actúen detrás.
    e.stopPropagation();
    if (closeKey === undefined || e.code !== closeKey) return;
    e.preventDefault();
    onClose();
  };

  return (
    <dialog
      ref={dialog}
      className={old ? old.dialog : 'o-sheet'}
      style={old ? undefined : ({ '--w': `${width}px` } as CSSProperties)}
      aria-labelledby={id}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      // Lo que pide cerrar sin ser el teclado (el botón Atrás de un ratón).
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      {old ? (
        <>
          {old.head(id)}
          {children}
          {actions && old.actions !== undefined && <div className={old.actions}>{actions}</div>}
        </>
      ) : (
        <>
          <header className="o-sheet__head" data-lead={lead ? '' : undefined}>
            {lead}
            <div>
              <h2 id={id} className="o-sheet__title">
                {title}
              </h2>
              {detail && <p className="o-sheet__detail">{detail}</p>}
            </div>
            {closable && (
              <IconButton className="o-sheet__close" label={tr('Cerrar', 'Close')} title={tr('Cerrar (Esc)', 'Close (Esc)')} onClick={onClose}>
                <IconClose size={14} />
              </IconButton>
            )}
          </header>
          {children}
          {(actions || start) && (
            <footer className="o-sheet__actions" data-stacked={stacked || undefined}>
              {start && <div className="o-sheet__start">{start}</div>}
              {actions}
            </footer>
          )}
        </>
      )}
    </dialog>
  );
}
