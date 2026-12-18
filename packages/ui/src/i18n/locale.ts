/**
 * Cambiar el idioma de la interfaz (Ajustes → General → Idioma).
 *
 * El idioma lo lee `tr()` de `@orbit/core` una sola vez, al arrancar (ver
 * `core/src/i18n.ts`): los catálogos de ventanas, menús y efectos se arman al
 * importar sus módulos, y volverlos todos funciones para poder cambiarlos en
 * caliente sería reescribir media app para ahorrar un recargo de un segundo.
 * Así que cambiar de idioma es: guardar la elección y recargar la ventana.
 *
 * Lo que NO puede pasar es perder nada. Desde la v3.23 el proyecto VIVO cruza
 * el recargo (`locale-handoff.ts`): mismos cambios sin guardar y mismo
 * historial de deshacer, sin preguntar nada (crítico C-14). Si el historial no
 * se puede reconstruir, se avisa ANTES de que se pierda; y si ni el proyecto
 * cabe en el traspaso, se vuelve al camino de siempre: «¿Guardar los
 * cambios?» y reabrir desde disco — y con «No guardar» se borra también el
 * autoguardado, que si no reaparecía como «Recuperar» al volver (04-H12).
 */

import { LOCALE_STORAGE_KEY, getLocale, isLocale, tr, type Locale } from '@orbit/core';
import { LOCALE_HANDOFF_KEY, parseLocaleHandoff, type HandoffBuild, type LocaleHandoff } from './locale-handoff';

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
  /**
   * La foto del proyecto vivo para cruzar el recargo (`buildLocaleHandoff`).
   * Null = no se puede (grabando, en una sala, no cabe): camino de siempre.
   */
  handoff?: () => HandoffBuild | null;
  /** El historial no viaja: ¿seguir igualmente? (el proyecto sí se conserva). */
  confirmHistoryLoss?: () => Promise<boolean>;
  /** ¿Sigue habiendo cambios sin guardar? Tras el diálogo, sí = eligió «No guardar». */
  isDirty?: () => boolean;
  /** Borra el autoguardado pendiente y espera al disco (04-H12). */
  discardPending?: () => Promise<void>;
  storage?: Pick<Storage, 'setItem'>;
  session?: Pick<Storage, 'setItem'>;
}

/**
 * Cambia el idioma. Resuelve `false` si no hizo nada (mismo idioma, o el
 * usuario canceló).
 */
export async function changeLocale(next: Locale, deps: ChangeLocaleDeps): Promise<boolean> {
  if (!isLocale(next) || next === getLocale()) return false;
  const storage = deps.storage ?? localStorage;
  const session = deps.session ?? sessionStorage;

  const handoff = deps.handoff?.() ?? null;
  if (handoff) {
    if (!handoff.withHistory && handoff.hadHistory && deps.confirmHistoryLoss) {
      if (!(await deps.confirmHistoryLoss())) return false;
    }
    let stored = false;
    try {
      session.setItem(LOCALE_HANDOFF_KEY, handoff.payload);
      stored = true;
    } catch {
      // Sin sitio en sessionStorage: camino de siempre, más abajo.
    }
    if (stored) {
      storage.setItem(LOCALE_STORAGE_KEY, next);
      deps.reload();
      return true;
    }
  }

  const ok = await deps.confirmDiscard(
    tr('Cambiar el idioma recarga la interfaz', 'Changing the language reloads the interface'),
  );
  if (!ok) return false;
  // Pasó la guardia con cambios todavía sin guardar: el usuario dijo «No
  // guardar». El autoguardado de esos cambios no puede volver como «Recuperar».
  if (deps.isDirty?.() && deps.discardPending) await deps.discardPending();
  storage.setItem(LOCALE_STORAGE_KEY, next);
  const path = deps.projectPath();
  if (path) session.setItem(REOPEN_KEY, path);
  deps.reload();
  return true;
}

/** El traspaso que dejó el último cambio de idioma, y lo borra (un solo uso). */
export function consumeLocaleHandoff(): LocaleHandoff | null {
  try {
    const raw = sessionStorage.getItem(LOCALE_HANDOFF_KEY);
    sessionStorage.removeItem(LOCALE_HANDOFF_KEY);
    return parseLocaleHandoff(raw);
  } catch {
    return null;
  }
}
