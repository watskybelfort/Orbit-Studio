/**
 * El idioma del primer arranque (INS-12): el que se eligió en el instalador y, si
 * no hay, el de Windows. Antes Orbit abría siempre en español.
 *
 * Solo cuenta cuando no hay ajustes de antes: a quien ya usaba Orbit no se le
 * cambia el idioma por actualizar. Va del main al preload como argumento de la
 * ventana, que es lo único que llega antes de que la página lea su idioma.
 */

import type { Locale } from '@orbit/core';

const ARG = '--orbit-locale=';

/** Lo que dejó el instalador en `resources/instalacion.ini`, o null. */
export function localeFromInstall(ini: string | null): Locale | null {
  const found = /^\s*idioma\s*=\s*(es|en)\s*$/im.exec(ini ?? '')?.[1]?.toLowerCase();
  return found === 'es' || found === 'en' ? found : null;
}

/** Español si está entre los idiomas de Windows, aunque no sea el primero. */
export function localeFromSystem(languages: readonly string[]): Locale {
  return languages.some((l) => /^es(-|_|$)/i.test(l)) ? 'es' : 'en';
}

/** null = no tocar nada: ya hay ajustes de antes. */
export function firstLocale(hasSettings: boolean, ini: string | null, languages: readonly string[]): Locale | null {
  if (hasSettings) return null;
  return localeFromInstall(ini) ?? (languages.length > 0 ? localeFromSystem(languages) : 'es');
}

export function localeArgs(locale: Locale | null): string[] {
  return locale ? [ARG + locale] : [];
}
