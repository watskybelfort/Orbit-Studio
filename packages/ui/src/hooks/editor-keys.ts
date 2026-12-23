/**
 * Las teclas propias de un editor. Valen con el ratón encima o el foco dentro: los
 * editores no se llevan el foco al pasar por ellos, y la misma tecla significa otra
 * cosa en cada uno (Mayús+↑ cambia el sonido en el rack y sube una octava en el
 * Piano Roll).
 *
 * Se escuchan en captura, antes que nadie. El piano del PC también oye las letras,
 * y con un oyente normal ganaba el que se hubiera registrado antes: elegir el
 * pincel (B) tocaba además un Sol, y grabando lo metía en el patrón.
 */

import { useEffect, useRef, type RefObject } from 'react';
import { isModalOpen } from './shortcut-space';

export type KeyPress = Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

/** Combinación → lo que hace: `'ctrl+shift+ArrowLeft'`, siempre en ese orden. */
export type KeyBindings<K extends string> = Readonly<Record<string, K>>;

/** La combinación de una tecla, como se escribe en las tablas. */
export function keyCombo(e: KeyPress): string {
  const mods = [(e.ctrlKey || e.metaKey) && 'ctrl', e.shiftKey && 'shift', e.altKey && 'alt'].filter(Boolean);
  return [...mods, e.code].join('+');
}

/** Donde el foco ya usa las teclas: se escribe, se elige o se mueve una perilla. */
const OWN_KEYS = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="slider"], [role="menu"], dialog';

/** El editor que tiene el ratón encima, si lo tiene alguno. */
let under: RefObject<HTMLElement | null> | null = null;

/**
 * `run` devuelve si la tecla hizo algo: lo que un editor se queda no lo oye nadie
 * más. `repeat` es la tecla mantenida. `elsewhere` dice cuáles valen también con el
 * ratón fuera de todos los editores.
 */
export function useEditorKeys<K extends string>(
  root: RefObject<HTMLElement | null>,
  bindings: KeyBindings<K>,
  run: (key: K, repeat: boolean) => boolean,
  elsewhere: (key: K) => boolean = () => false,
) {
  const latest = useRef({ bindings, run, elsewhere });
  useEffect(() => {
    latest.current = { bindings, run, elsewhere };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = latest.current.bindings[keyCombo(e)];
      if (!key || e.defaultPrevented || isModalOpen(document)) return;
      const el = root.current;
      const here = under === root || el?.contains(el.ownerDocument.activeElement);
      if (!here && (under !== null || !latest.current.elsewhere(key))) return;
      if ((e.target as Element | null)?.closest?.(OWN_KEYS)) return;
      if (!latest.current.run(key, e.repeat)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (under === root) under = null;
    };
  }, [root]);
  const enter = () => {
    under = root;
  };
  return {
    onPointerEnter: enter,
    // Una ventana que se abre bajo el ratón quieto no recibe el «enter».
    onPointerDownCapture: enter,
    onPointerLeave: () => {
      if (under === root) under = null;
    },
  };
}
