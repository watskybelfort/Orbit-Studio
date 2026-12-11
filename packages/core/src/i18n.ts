/**
 * Idioma de la interfaz: español (el de siempre) o inglés.
 *
 * Una sola primitiva, `tr(es, en)`, con las DOS frases escritas juntas en el
 * sitio donde se usan. No hay catálogo de claves aparte a propósito: el texto
 * en español sigue siendo la fuente y se lee en el código igual que antes, la
 * traducción está al lado (nadie tiene que saltar a otro archivo para saber qué
 * dice un botón) y una frase sin traducir no puede existir —la firma pide las
 * dos—.
 *
 * Vive en `core` porque es el único paquete que importan todos (regla 6: core
 * no importa ningún `@orbit/*`), así que el motor, el puente de Claude y la UI
 * leen el mismo idioma sin aristas nuevas en el grafo.
 *
 * ── Cuándo se fija ──────────────────────────────────────────────────────────
 *
 * El idioma se lee UNA vez, en la primera llamada, de `localStorage`
 * (`orbit.locale`), y no cambia durante la vida de la ventana: cambiar de idioma
 * recarga la interfaz (`ui/src/i18n/locale.ts`). Eso permite que los catálogos
 * que se arman al importar un módulo (nombres de ventanas, menús, efectos)
 * usen `tr()` como cualquier otra cadena, sin tener que volverlos funciones.
 * Sin `localStorage` —Node en los tests, un worker— el idioma es español, que
 * es lo que los tests de siempre esperan.
 */

export type Locale = 'es' | 'en';

export const LOCALES: readonly Locale[] = ['es', 'en'];

/** Clave de `localStorage` donde la UI guarda el idioma elegido. */
export const LOCALE_STORAGE_KEY = 'orbit.locale';

let current: Locale | null = null;

export function isLocale(value: unknown): value is Locale {
  return value === 'es' || value === 'en';
}

/** El idioma guardado, o null si no hay (o no hay `localStorage`). */
export function storedLocale(): Locale | null {
  try {
    const storage = (globalThis as { localStorage?: Pick<Storage, 'getItem'> }).localStorage;
    const value = storage?.getItem(LOCALE_STORAGE_KEY);
    return isLocale(value) ? value : null;
  } catch {
    return null;
  }
}

/** El idioma en uso. */
export function getLocale(): Locale {
  if (current === null) current = storedLocale() ?? 'es';
  return current;
}

/**
 * Fija el idioma en memoria. Lo usan los tests (`setLocale('en')`) y los
 * workers que reciben el idioma de la ventana; la UI, para que el cambio se vea
 * en todo, guarda y recarga (ver `ui/src/i18n/locale.ts`).
 */
export function setLocale(locale: Locale): void {
  current = locale;
}

/** La frase en el idioma en uso: `tr('Guardar', 'Save')`. */
export function tr(es: string, en: string): string {
  return getLocale() === 'en' ? en : es;
}

/**
 * Plural de los dos idiomas a la vez: `trCount(3, 'clip', 'clips', 'clip', 'clips')`
 * → «3 clips». El número va delante, separado por un espacio.
 */
export function trCount(n: number, esOne: string, esMany: string, enOne: string, enMany: string): string {
  const word = getLocale() === 'en' ? (n === 1 ? enOne : enMany) : n === 1 ? esOne : esMany;
  return `${n} ${word}`;
}
