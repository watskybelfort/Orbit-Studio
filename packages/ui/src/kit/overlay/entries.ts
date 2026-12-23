/**
 * Qué columnas necesita una lista de menú, mirando sus filas.
 *
 * Una sola columna a la izquierda, de marcas o de iconos, y solo si alguna fila
 * la usa. Los iconos van por grupo entero (de raya a raya): un grupo a medias
 * no enseña ninguno.
 */

export interface EntryLook {
  separator?: boolean;
  heading?: boolean;
  checked?: boolean;
  icon?: unknown;
}

const isRow = (e: EntryLook): boolean => !e.separator && !e.heading;

/** Por entrada: ¿se le pinta el icono? Solo si lo llevan todas las filas de su grupo. */
export function iconRows(entries: readonly EntryLook[]): boolean[] {
  const out = entries.map(() => false);
  let start = 0;
  for (let i = 0; i <= entries.length; i++) {
    if (i < entries.length && isRow(entries[i]!)) continue;
    const whole = i > start && entries.slice(start, i).every((e) => e.icon !== undefined);
    for (let k = start; k < i; k++) out[k] = whole;
    start = i + 1;
  }
  return out;
}

export type Lead = 'mark' | 'icon' | 'none';

/** La columna de la izquierda. Si hay casillas, es de marcas: icono y marca a la vez no caben en una. */
export function leading(entries: readonly EntryLook[]): Lead {
  if (entries.some((e) => isRow(e) && e.checked !== undefined)) return 'mark';
  return iconRows(entries).some(Boolean) ? 'icon' : 'none';
}

/** Sin rayas dobles ni sueltas en los extremos: una entrada que no sale no deja la suya. */
export function tidy<T extends EntryLook>(entries: readonly T[]): T[] {
  const out: T[] = [];
  for (const e of entries) if (!e.separator || (out.length > 0 && !out[out.length - 1]!.separator)) out.push(e);
  while (out.length > 0 && out[out.length - 1]!.separator) out.pop();
  return out;
}
