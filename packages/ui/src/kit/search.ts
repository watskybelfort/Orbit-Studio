/**
 * Qué enseña una lista con buscador (`SearchList`) y en qué orden: el mismo para los
 * efectos, los canales, los preajustes y la paleta.
 *
 * - Sin nada escrito: lo último usado, arriba y con su título; debajo, cada grupo como
 *   venía. Lo que sube no se repite abajo.
 * - Con algo escrito, una sola lista de mejor a peor (`rank.ts`): por grupos, lo flojo
 *   del primero iba delante de lo bueno del segundo. Haberlo usado solo desempata.
 * - Si nada casa: sin guiones («de-esser», «lo-fi») y, al final, por letras sueltas,
 *   que es como se abrevia («rvb», «cmp»).
 */

import { tr } from '@orbit/core';
import { fuzzyScore, inGroups, matchScore, normalize, ranked, type Findable, type Group } from './rank';

/** Cuántos de los últimos usados suben. Más taparían lo que hay debajo. */
export const RECENT_SHOWN = 4;

export const RECENT_TITLE = tr('Lo último que usaste', 'Recently used');

export interface SearchRow {
  id: string;
  /** Lo que pone la fila. */
  label: string;
  /** Una segunda línea: para qué sirve. */
  detail?: string;
  /** A la derecha: el atajo o el dato. */
  aside?: string;
  /** El título bajo el que sale. */
  group?: string;
  /** Solo sale buscando: son cientos y taparían lo de siempre. */
  onlyFound?: boolean;
}

export interface SearchRules<T extends SearchRow> {
  /** Con qué se busca una fila. Sin decirlo, con lo que se lee en ella. */
  find?: (row: T) => Findable;
  /** Otra manera de puntuarla; `null`, no sale. */
  score?: (row: T, typed: string) => number | null;
  /** ¿Se busca también por letras sueltas? */
  loose?: (row: T) => boolean;
  /** Ids de lo último elegido, del más reciente al más viejo. */
  recent?: readonly string[];
  limit?: number;
}

const readable = ({ label, detail, group }: SearchRow): Findable => ({ name: label, words: detail, group });

export function searchRows<T extends SearchRow>(
  rows: readonly T[],
  query: string,
  { find = readable, score = (row, typed) => matchScore(find(row), typed), loose = () => true, recent = [], limit = Infinity }: SearchRules<T> = {},
): Group<string, T>[] {
  const typed = normalize(query.trim());
  if (typed === '') {
    const shown = rows.filter((row) => !row.onlyFound);
    const last = recent.flatMap((id) => shown.find((row) => row.id === id) ?? []).slice(0, RECENT_SHOWN);
    const all = [...last, ...shown.filter((row) => !last.includes(row))].slice(0, limit);
    return inGroups(all, (row) => (last.includes(row) ? RECENT_TITLE : row.group ?? ''));
  }
  const place = new Map(recent.map((id, i) => [id, i]));
  const recentFirst = [...rows].sort((a, b) => (place.get(a.id) ?? recent.length) - (place.get(b.id) ?? recent.length));
  const plain = typed.replace(/[^\p{L}\p{N}\s]/gu, '').trim();
  let found = ranked(recentFirst, (row) => score(row, typed));
  if (found.length === 0 && plain !== '' && plain !== typed) found = ranked(recentFirst, (row) => score(row, plain));
  if (found.length === 0) found = ranked(recentFirst.filter(loose), (row) => fuzzyScore(normalize(find(row).name), typed));
  return inGroups(found.slice(0, limit), () => '');
}

/** Los sonidos de Prisma y de Nova que casan con lo escrito, de mejor a peor; sin nada, todos. */
export function searchPresets<P extends { id: string; name: string; tags: readonly string[]; pack: string }>(presets: readonly P[], query: string): P[] {
  if (query.trim() === '') return [...presets];
  const rows = presets.map((preset) => ({ id: preset.id, label: preset.name, detail: `${preset.tags.join(' ')} ${preset.pack}`, preset }));
  return searchRows(rows, query).flatMap((g) => g.rows.map((r) => r.item.preset));
}
