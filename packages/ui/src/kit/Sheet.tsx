/**
 * Hoja: para preguntar o rellenar algo antes de seguir. Tapa la app con un velo.
 *
 * Es un `<dialog>` modal: el navegador la pone encima de todo, encierra el Tab y deja
 * quieto lo de detrás. Esc lo reparte la pila (`overlay/host.ts`), así que si dentro
 * hay un menú abierto se cierra ese y no la hoja; y al cerrarla, el foco vuelve a quien
 * lo tenía. El fundido de salida es de CSS y nada lo espera.
 *
 * El foco entra en lo que lleve `data-autofocus` o, si no, en lo primero que se pueda
 * usar. En una pregunta que borra, ponlo en «Cancelar».
 */

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { giveBack, installOverlays, nextLayerId, opener, pushLayer } from './overlay/host';
import './kit.css';

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  detail?: ReactNode;
  /** De 300 a 560. */
  width?: number;
  /** `explicit`: un clic fuera no la cierra, que se perdería lo escrito. */
  dismiss?: 'backdrop' | 'explicit';
  children?: ReactNode;
  /** Los botones del pie, con el principal a la derecha. */
  actions?: ReactNode;
}

const FIRST = 'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]';

export function Sheet({ open, onClose, title, detail, width = 420, dismiss = 'backdrop', children, actions }: SheetProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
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
    (el.querySelector<HTMLElement>('[data-autofocus]') ?? el.querySelector<HTMLElement>(FIRST) ?? el).focus({ preventScroll: true });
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

  return (
    <dialog
      ref={dialog}
      className="o-sheet"
      style={{ '--w': `${width}px` } as CSSProperties}
      aria-labelledby={id}
      onPointerDown={onPointerDown}
      // Que Ctrl+S, F5 o Espacio no actúen detrás.
      onKeyDown={(e) => e.stopPropagation()}
      // Lo que pide cerrar sin ser el teclado (el botón Atrás de un ratón).
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header className="o-sheet__head">
        <h2 id={id} className="o-sheet__title">
          {title}
        </h2>
        {detail && <p className="o-sheet__detail">{detail}</p>}
      </header>
      {children}
      {actions && <footer className="o-sheet__actions">{actions}</footer>}
    </dialog>
  );
}
