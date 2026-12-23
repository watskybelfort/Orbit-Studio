/**
 * Un menú o un desplegable con cualquier cosa dentro. Quien lo abre dice de qué
 * elemento sale y en qué punto; el resto es de `kit/overlay/`: va por encima de
 * todo y en la ventana de su botón, se da la vuelta si no cabe, y se cierra con
 * Esc, con un clic fuera o desde su propio botón.
 *
 * El punto manda dónde cae la esquina, salvo que sea justo la de abajo del
 * botón pulsado: entonces es un desplegable y cuelga de él, y al no caber se
 * abre hacia arriba en vez de taparlo.
 */

import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { Overlay } from '../kit/overlay/Overlay';
import { focusSurface, isField, opener } from '../kit/overlay/host';
import { point, roam, wrapTab } from '../kit/overlay/keys';
import { NOT_TYPING } from '../kit/overlay/typeahead';
import { hangsBelow } from './floating-place';

export interface MenuPortalProps {
  /** El elemento que lo abre: dice en qué ventana (y en qué hoja) se pinta. Null = ventana principal. */
  anchor?: Element | null;
  /** Dónde va su esquina, en coordenadas de viewport (clientX/clientY). */
  x: number;
  y: number;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}

const ROWS = 'button:not([disabled]),[role^=menuitem]:not([aria-disabled=true])';

export function MenuPortal({ anchor = null, x, y, onClose, className = '', children }: MenuPortalProps) {
  const [button] = useState(() => {
    const view = anchor?.ownerDocument.defaultView ?? window;
    return [opener(view).control, anchor].find((el) => el && 'offsetWidth' in el && hangsBelow(el.getBoundingClientRect(), { x, y })) ?? null;
  });
  const typed = useRef(NOT_TYPING);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const surface = e.currentTarget;
    // Las flechas y las letras dentro de un campo son del campo.
    const list = surface.role === 'menu';
    if (list && e.key === 'Tab') {
      e.preventDefault();
      onClose();
    } else if (!list) wrapTab(e, surface);
    if (!isField(e.target as Element) && !(e.target as Element).matches('select')) {
      roam(e, [...surface.querySelectorAll<HTMLElement>(ROWS)], typed);
    }
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const surface = e.currentTarget;
    if (surface.role === 'menu') point(surface, (e.target as Element).closest<HTMLElement>(ROWS));
    else surface.removeAttribute('data-hover');
  };

  return (
    <Overlay
      kind="menu"
      anchor={button ?? anchor}
      placement={button ? 'below' : 'pointer'}
      at={{ x, y }}
      onClose={onClose}
      className={`popup menu-portal ${className}`.trimEnd()}
      onKeyDown={onKeyDown}
      onPointerMove={onPointerMove}
      onPointerLeave={(e) => {
        if (e.currentTarget.role === 'menu') focusSurface(e.currentTarget);
      }}
    >
      {children}
    </Overlay>
  );
}
