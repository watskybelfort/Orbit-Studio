/**
 * Buscar en una lista: qué casa con lo escrito y, sobre todo, en qué orden.
 *
 * Intro elige la primera fila, así que el orden es parte de la función: «auto»
 * tiene que dar el afinador, y no un filtro que por dentro se llama
 * «autofilter». Por orden de peso: lo que EMPIEZA por lo escrito; lo que lo
 * lleva al principio de otra palabra; lo que lo lleva dentro; lo que se busca
 * también con esa palabra; y, al final, el grupo en el que sale.
 *
 * Lo comparten la paleta (`palette/search.ts`) y el «+» de efectos
 * (`editors/mixer/effect-groups.ts`). Puro, y con las búsquedas de verdad en
 * `test/rank.test.ts`.
 */

/** Lo que se busca de una fila. */
export interface Findable {
  /** Cómo se llama: lo que se escribe para encontrarla. */
  name: string;
  /** Otro nombre con el que se conoce, que pesa igual. */
  alias?: string;
  /** Con qué otras palabras se busca. */
  words?: string;
  /** El título bajo el que sale. */
  group?: string;
}

/** Minúsculas y sin tildes: «Afinación» y «afinacion» buscan lo mismo. */
export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();
}

/** ¿Empieza ahí una palabra? Las comillas también las separan: «808». */
function startsWord(text: string, at: number): boolean {
  return at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1]!);
}

/** A igualdad gana el nombre más corto, que es el más específico. No llega a saltar de escalón. */
const longer = (text: string): number => Math.min(9, text.length * 0.05);

/** Con una o dos letras, dentro de una palabra es casualidad: «an» está en «Flanger». */
const INSIDE_FROM = 3;

/** Lo escrito está TAL CUAL en el texto, con las letras seguidas. `null` si no. */
export function phraseScore(text: string, query: string): number | null {
  if (query === '') return null;
  let best = 0;
  for (let at = text.indexOf(query); at !== -1; at = text.indexOf(query, at + 1)) {
    best = Math.max(best, at === 0 ? 100 : startsWord(text, at) ? 90 : query.length >= INSIDE_FROM ? 60 : 0);
  }
  return best === 0 ? null : best - longer(text);
}

/**
 * Las iniciales: «pr» es Piano Roll y «gc», Guardar proyecto como. Seguidas valen
 * casi como el nombre; saltando palabras, menos. Con cuatro letras ya no son
 * iniciales, es una palabra.
 */
function initialsScore(text: string, query: string): number | null {
  if (query.length < 2 || query.length > 3) return null;
  const initials = (text.match(/[\p{L}\p{N}]+/gu) ?? []).map((word) => word[0]).join('');
  if (initials.includes(query)) return 95 - longer(text);
  let from = 0;
  for (const letter of query) {
    const at = initials.indexOf(letter, from);
    if (at === -1) return null;
    from = at + 1;
  }
  return 70 - longer(text);
}

/** ¿Alguna palabra del texto empieza así? */
function hasWord(text: string | undefined, start: string): boolean {
  return text !== undefined && (normalize(text).match(/[\p{L}\p{N}]+/gu) ?? []).some((word) => word.startsWith(start));
}

/**
 * Cuánto casa una fila con lo escrito (ya pasado por `normalize`). `null` = nada.
 *
 * Cada palabra por su lado, y tienen que estar todas: «reverb orbit» encuentra lo
 * mismo que «orbit reverb», y «exportar stems», Exportar, que lo segundo solo lo
 * tiene entre sus palabras. Con una sola letra, solo el nombre: entre las demás
 * palabras hay de todas.
 */
export function matchScore(item: Findable, query: string): number | null {
  const score = nameScore(item, query);
  if (item.alias === undefined) return score;
  const alias = nameScore({ ...item, name: item.alias }, query);
  return score === null ? alias : Math.max(score, alias ?? 0);
}

function nameScore(item: Findable, query: string): number | null {
  const name = normalize(item.name);
  const typed = query.split(/\s+/).filter(Boolean);
  if (typed.length === 0) return null;
  const { words, group } = query.length > 1 ? item : ({} as Findable);
  let sum = 0;
  for (const word of typed) {
    const score = phraseScore(name, word) ?? (hasWord(words, word) ? 45 : hasWord(group, word) ? 30 : null);
    // Las iniciales no son una palabra del nombre: se miran aparte, abajo.
    if (score === null) return typed.length === 1 ? initialsScore(name, query) : null;
    sum += score;
  }
  return Math.max(sum / typed.length, phraseScore(name, query) ?? 0, initialsScore(name, query) ?? 0);
}

/**
 * Las letras están en orden, seguidas o no. `null` si no.
 *
 * Es para cuando nada casa de verdad: un despiste al teclear, o las
 * abreviaturas de siempre («rvb», «cmp»). Mezclado con lo demás llenaba la lista
 * de ruido (crítico #11). Premia lo que cae en principio de palabra y viene
 * seguido, y penaliza los huecos, menos el de saltar a la palabra siguiente.
 */
export function fuzzyScore(text: string, query: string): number | null {
  if (query === '') return 0;
  let score = 0;
  let from = 0;
  let previous = -2;
  for (const letter of query) {
    const at = text.indexOf(letter, from);
    if (at === -1) return null;
    if (at === previous + 1) score += 8;
    if (at === 0) score += 15;
    score += startsWord(text, at) ? 12 : -Math.min(6, at - from);
    previous = at;
    from = at + 1;
  }
  return score - longer(text);
}

/** De mejor a peor y, a igualdad, como venían. Lo que puntúa `null` se queda fuera. */
export function ranked<T>(items: readonly T[], score: (item: T) => number | null): T[] {
  return items
    .flatMap((item) => {
      const points = score(item);
      return points === null ? [] : [{ item, points }];
    })
    .sort((a, b) => b.points - a.points)
    .map((s) => s.item);
}

export interface Group<K, T> {
  group: K;
  /** `at`: su puesto en la lista tal y como se ve, que es por donde van las flechas. */
  rows: { item: T; at: number }[];
}

/** Por grupos, en el orden en que aparece el primero de cada uno: el del mejor va arriba. */
export function inGroups<K, T>(items: readonly T[], groupOf: (item: T) => K): Group<K, T>[] {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = groupOf(item);
    const own = groups.get(key);
    if (own) own.push(item);
    else groups.set(key, [item]);
  }
  let at = 0;
  return [...groups].map(([group, own]) => ({ group, rows: own.map((item) => ({ item, at: at++ })) }));
}
