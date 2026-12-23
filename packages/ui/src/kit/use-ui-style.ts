/**
 * Qué acabado está puesto, «suave» o «clásico», para la pieza que se dibuja
 * distinto en cada uno. Lo que cambia solo de color o de medida va en el CSS.
 *
 * Se lee del <html> de la ventana principal, donde lo escribe
 * `theme/appearance.ts`: las ventanas sueltas llevan siempre el mismo.
 */

import { useSyncExternalStore } from 'react';

export type UiStyleName = 'soft' | 'classic';

const listeners = new Set<() => void>();
/** Uno para todas las piezas: hay más de cien perillas. */
let watcher: MutationObserver | null = null;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!watcher) {
    watcher = new MutationObserver(() => {
      for (const l of [...listeners]) l();
    });
    watcher.observe(document.documentElement, { attributes: true, attributeFilter: ['data-style'] });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    watcher?.disconnect();
    watcher = null;
  };
}

/** Lo mismo, fuera de React. */
export function uiStyle(): UiStyleName {
  return typeof document === 'undefined' ? 'soft' : current();
}

function current(): UiStyleName {
  return document.documentElement?.dataset['style'] === 'classic' ? 'classic' : 'soft';
}

export function useUiStyle(): UiStyleName {
  return useSyncExternalStore(subscribe, current, () => 'soft');
}
