/**
 * Teclado de un menú, sin DOM: a qué fila va el foco con cada tecla.
 *
 * Flechas dando la vuelta, Inicio y Fin, y las letras: se acumulan durante
 * `TYPEAHEAD_MS` («ma» va a Master) y la misma letra repetida recorre las filas
 * que empiezan por ella.
 */

export const TYPEAHEAD_MS = 700;

export interface Typed {
  text: string;
  at: number;
}

export const NOT_TYPING: Typed = { text: '', at: Number.NEGATIVE_INFINITY };

export function typeLetter(typed: Typed, letter: string, now: number): Typed {
  return { text: now - typed.at > TYPEAHEAD_MS ? letter : typed.text + letter, at: now };
}

/** Sin tildes, sin comillas delante y en minúscula: «a» encuentra «Ámbar», y «v», «“Voz”». */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .toLowerCase();
}

/** Índice de la fila que empieza por lo tecleado, o -1. */
export function typeahead(labels: readonly string[], from: number, buffer: string): number {
  const text = fold(buffer);
  if (text === '' || labels.length === 0) return -1;
  const same = [...text].every((c) => c === text[0]);
  const needle = same ? text[0]! : text;
  // Con una sola letra se busca DESPUÉS de la actual; con varias, la actual también vale.
  const start = same ? from + 1 : Math.max(0, from);
  for (let n = 0; n < labels.length; n++) {
    const i = (start + n) % labels.length;
    if (fold(labels[i]!).startsWith(needle)) return i;
  }
  return -1;
}

/** ¿Es una letra suelta, y no un atajo ni una tecla con nombre? */
export function isLetter(e: { key: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean }): boolean {
  return e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.altKey && !e.metaKey;
}

/** Fila a la que llevan las flechas, Inicio y Fin; null si la tecla no es de esas. Sin foco dentro, `current` = -1. */
export function nextMenuIndex(key: string, current: number, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case 'ArrowDown':
      return current < 0 ? 0 : (current + 1) % count;
    case 'ArrowUp':
      return current < 0 ? count - 1 : (current - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}
