/**
 * El nombre de archivo de cada stem (crítico, ronda 2, N-07).
 *
 * Los stems salían `beat-canal-1.wav … beat-canal-5.wav`: el slug del nombre
 * GUARDADO en el insert, que tras «Nuevo beat» es el de fábrica («Canal 1»),
 * no el que enseña el Mixer («Kick Trap 01»). En FL había que abrirlos uno a
 * uno para saber qué era cada uno.
 *
 * Ahora: `beat-01-Kick Trap 01.wav`. El número del insert va primero y con dos
 * cifras para que el explorador los ordene como el Mixer; el nombre, el que se
 * ve en la tira (`insertIdentity`), con espacios, mayúsculas y tildes, que
 * Windows acepta. Solo se quita lo que Windows NO acepta en un nombre de
 * archivo, y se evita que dos stems acaben con el mismo nombre (Windows no
 * distingue mayúsculas: «Voz» y «voz» son el mismo archivo).
 *
 * Puro: se prueba en `test/export-stem-names.test.ts`.
 */

import { tr } from '@orbit/core';

/** Largo máximo de la parte del nombre (la ruta entera de Windows ronda 260). */
export const STEM_NAME_MAX = 64;

/** Nombres que Windows reserva para dispositivos, con o sin extensión. */
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i;

/**
 * Un nombre de insert hecho trozo de nombre de archivo de Windows: sin
 * `<>:"/\|?*` ni caracteres de control, espacios colapsados, sin puntos ni
 * espacios al final (Windows los borra en silencio) y recortado a
 * `STEM_NAME_MAX`. Vacío o reservado (`CON`, `NUL`…) → `fallback`.
 */
export function sanitizeStemName(name: string, fallback = 'stem'): string {
  let clean = name
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length > STEM_NAME_MAX) clean = clean.slice(0, STEM_NAME_MAX);
  clean = clean.replace(/[. ]+$/, '').replace(/^[. ]+/, '');
  if (clean === '' || RESERVED.test(clean)) return fallback;
  return clean;
}

/** El número del insert, con dos cifras como mínimo: `01`, `12`, `104`. */
export function insertNumber(idx: number): string {
  return String(Math.max(0, Math.round(idx))).padStart(2, '0');
}

export interface StemNameInput {
  /** `track` = un insert del Mixer; `channel` = un canal que va directo al Master. */
  by: 'track' | 'channel';
  idx: number;
  /** El nombre que se ve (el de la tira del Mixer, o el del canal). */
  name: string;
}

/**
 * El sufijo de archivo de cada stem, en el mismo orden: `01-Kick Trap 01`
 * para un insert y solo el nombre para el Master (el stem único de un
 * proyecto sin nada separable) y para un canal que va directo a él (no tiene
 * insert propio que numerar). Dos iguales (sin distinguir mayúsculas) se
 * desempatan con ` (2)`, ` (3)`…
 */
export function stemFileSuffixes(targets: readonly StemNameInput[]): string[] {
  const used = new Set<string>();
  return targets.map((t) => {
    const name = sanitizeStemName(t.name, t.by === 'track' ? 'Insert' : tr('Canal', 'Channel'));
    const base = t.by === 'track' && t.idx > 0 ? `${insertNumber(t.idx)}-${name}` : name;
    let suffix = base;
    for (let n = 2; used.has(suffix.toLocaleLowerCase()); n++) suffix = `${base} (${n})`;
    used.add(suffix.toLocaleLowerCase());
    return suffix;
  });
}
