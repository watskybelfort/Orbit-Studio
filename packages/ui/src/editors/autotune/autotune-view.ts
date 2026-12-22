/**
 * Qué vista del panel del Autotune se usa: Simple (de fábrica) o Avanzada. Es
 * una preferencia del equipo: vale para todos los Autotune y se recuerda.
 */

import { create } from 'zustand';

export type AutotuneView = 'simple' | 'advanced';

const VIEW_KEY = 'orbit.autotune.view';

/** Lo guardado, o Simple si falta o no se entiende. */
export function parseAutotuneView(raw: string | null | undefined): AutotuneView {
  return raw === 'advanced' ? 'advanced' : 'simple';
}

function read(): AutotuneView {
  try {
    return parseAutotuneView(globalThis.localStorage?.getItem(VIEW_KEY));
  } catch {
    return 'simple';
  }
}

export const useAutotuneView = create<{ view: AutotuneView }>(() => ({ view: read() }));

export function setAutotuneView(view: AutotuneView): void {
  useAutotuneView.setState({ view });
  try {
    globalThis.localStorage?.setItem(VIEW_KEY, view);
  } catch {
    // Sin almacenamiento, vale para esta sesión.
  }
}
