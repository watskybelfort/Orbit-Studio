/**
 * Mete en la pila algo que flota y se pinta por su cuenta: los cuadros del Piano
 * Roll y de la automatización, la paleta. Con eso Esc lo cierra cuando es lo de
 * más arriba, y solo a él, esté donde esté el foco; y al cerrarse, el foco vuelve
 * a quien lo tenía. Si lleva `popover="manual"`, además va por encima de todo.
 */

import { useLayoutEffect, useRef, type RefObject } from 'react';
import { giveBack, hasFocus, installOverlays, nextLayerId, opener, pushLayer } from './host';
import type { CloseReason } from './stack';

/** `ref` de algo que solo se enseña, también por encima de todo (el cable del enrutado). */
export const onTop = (el: HTMLElement | null): void => el?.showPopover();

export function useLayer(ref: RefObject<HTMLElement | null>, kind: 'panel' | 'dialog', onClose: (reason: CloseReason) => void): void {
  const latest = useRef(onClose);
  latest.current = onClose;
  useLayoutEffect(() => {
    const el = ref.current!;
    const view = el.ownerDocument.defaultView ?? window;
    installOverlays(view);
    const { back } = opener(view);
    if (el.popover) el.showPopover();
    const id = nextLayerId();
    const remove = pushLayer({
      id, kind, parent: null, escape: 'always', outside: false, el, anchor: null, trigger: null, back,
      close: (reason) => latest.current(reason),
    });
    return () => {
      remove();
      if (hasFocus(id, el)) giveBack(back, el);
    };
  }, [ref, kind]);
}
