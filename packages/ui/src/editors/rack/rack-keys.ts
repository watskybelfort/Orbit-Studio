/**
 * Las teclas del Channel Rack. Valen con el ratón encima o el foco dentro, como
 * las del Piano Roll: el rack no se lleva el foco al pasar por él, y las mismas
 * teclas significan otra cosa en otros editores (Mayús+↑ sube una octava en el
 * Piano Roll).
 */

import { useEffect, useRef, type RefObject } from 'react';
import { isModalOpen } from '../../hooks/shortcut-space';

export type RackKey = 'sound-prev' | 'sound-next' | 'duplicate';

type KeyPress = Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

const BINDINGS: Readonly<Record<string, RackKey>> = {
  'shift+ArrowUp': 'sound-prev',
  'shift+ArrowDown': 'sound-next',
  'alt+KeyC': 'duplicate',
};

/** Qué le pide al rack una tecla, o null si no es suya. */
export function rackKey(e: KeyPress): RackKey | null {
  const mods = [(e.ctrlKey || e.metaKey) && 'ctrl', e.shiftKey && 'shift', e.altKey && 'alt'].filter(Boolean);
  return BINDINGS[[...mods, e.code].join('+')] ?? null;
}

/** Donde el foco ya usa las teclas: se escribe, se elige o se mueve una perilla. */
const OWN_KEYS = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="slider"], [role="menu"], dialog';

/**
 * `run` devuelve si la tecla hizo algo. Se escucha antes que nadie: lo que el rack
 * se queda no puede mover además las notas del editor que mandaba.
 */
export function useRackKeys(root: RefObject<HTMLElement | null>, run: (key: RackKey) => boolean) {
  const inside = useRef(false);
  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = rackKey(e);
      if (!key || e.defaultPrevented || isModalOpen(document)) return;
      if (!inside.current && !root.current?.contains(document.activeElement)) return;
      if ((e.target as Element | null)?.closest?.(OWN_KEYS)) return;
      if (!latest.current(key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [root]);
  return {
    onPointerEnter: () => {
      inside.current = true;
    },
    onPointerLeave: () => {
      inside.current = false;
    },
  };
}
