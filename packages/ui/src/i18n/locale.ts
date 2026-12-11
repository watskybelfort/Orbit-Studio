/**
 * Cambiar el idioma de la interfaz (Ajustes → Escritorio → Idioma).
 *
 * El idioma lo lee `tr()` de `@orbit/core` una sola vez, al arrancar (ver
 * `core/src/i18n.ts`): los catálogos de ventanas, menús y efectos se arman al
 * importar sus módulos, y volverlos todos funciones para poder cambiarlos en
 * caliente sería reescribir media app para ahorrar un recargo de un segundo.
 * Así que cambiar de idioma es: guardar la elección, asegurarse de que no se
 * pierde nada y recargar la ventana, que vuelve a abrir el mismo proyecto.
 *
 * Lo que NO puede pasar es perder trabajo: si hay cambios sin guardar se
 * pregunta con el diálogo de siempre (Guardar y continuar / No guardar /
 * Cancelar) antes de recargar.
 */

import { LOCALE_STORAGE_KEY, getLocale, isLocale, tr, type Locale } from '@orbit/core';

export { getLocale, tr, trCount, type Locale } from '@orbit/core';

/** Nombre de cada idioma, escrito en su propio idioma (así se encuentra siempre). */
export const LOCALE_NAMES: Readonly<Record<Locale, string>> = {
  es: 'Español',
  en: 'English',
};

/** Proyecto que hay que reabrir tras el recargo del cambio de idioma (un solo uso). */
const REOPEN_KEY = 'orbit.reopenAfterLocale';

/**
 * El proyecto que estaba abierto antes de cambiar de idioma, y lo borra: si se
 * quedara, cada recargo posterior volvería a abrirlo aunque el usuario hubiera
 * cambiado a otro.
 */
export function consumeLocaleReopen(): string | null {
  try {
    const path = sessionStorage.getItem(REOPEN_KEY);
    sessionStorage.removeItem(REOPEN_KEY);
    return path || null;
  } catch {
    return null;
  }
}

export interface ChangeLocaleDeps {
  /** Guardia de «cambios sin guardar» (`confirmDiscard`). */
  confirmDiscard: (what: string) => Promise<boolean>;
  /** Ruta del proyecto abierto (después de guardar), o null. */
  projectPath: () => string | null;
  /** Recarga la ventana. */
  reload: () => void;
  storage?: Pick<Storage, 'setItem'>;
  session?: Pick<Storage, 'setItem'>;
}

/**
 * Cambia el idioma. Resuelve `false` si no hizo nada (mismo idioma, o el
 * usuario canceló en el diálogo de cambios sin guardar).
 */
export async function changeLocale(next: Locale, deps: ChangeLocaleDeps): Promise<boolean> {
  if (!isLocale(next) || next === getLocale()) return false;
  const ok = await deps.confirmDiscard(
    tr('Cambiar el idioma recarga la interfaz', 'Changing the language reloads the interface'),
  );
  if (!ok) return false;
  const storage = deps.storage ?? localStorage;
  const session = deps.session ?? sessionStorage;
  storage.setItem(LOCALE_STORAGE_KEY, next);
  const path = deps.projectPath();
  if (path) session.setItem(REOPEN_KEY, path);
  deps.reload();
  return true;
}

