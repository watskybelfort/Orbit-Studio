/**
 * Búsqueda de la paleta de comandos.
 *
 * Primero la coincidencia REAL: la consulta tal cual en el título, o cada
 * palabra suya al principio de una palabra clave, o un sinónimo del glosario.
 * La SUBSECUENCIA (las letras en orden, no necesariamente pegadas) queda para
 * lo que es buena —iniciales: "pr" → Piano Roll, "gc" → Guardar como— y solo
 * con consultas cortas o cuando nada casa de verdad: con una palabra entera,
 * «pitch» o «tune» casaban con cualquier título que tuviera esas letras en
 * orden y la lista se llenaba de ruido (crítico #11).
 *
 * Módulo puro y con tests: la puntuación es exactamente lo que se puede
 * estropear sin que nadie lo note hasta que un comando "desaparece".
 */

import { synonymsOf } from '../shell/glossary';
import type { PaletteCommand } from './registry';

/** Minúsculas y sin acentos, igual que el buscador del Browser. */
export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

/** Un carácter que empieza palabra (o el principio del texto). */
function isBoundary(text: string, i: number): boolean {
  if (i === 0) return true;
  return /[\s\-_/:.(·]/.test(text[i - 1] ?? '');
}

/**
 * Puntúa `query` contra `text`. `null` = no casa.
 *
 * Premia lo que a ojo parece "el que buscaba": empezar por ahí, caer en el
 * principio de una palabra y venir seguido. Y penaliza los huecos, para que una
 * coincidencia repartida por toda la frase no le gane a una compacta.
 */
export function fuzzyScore(text: string, query: string): number | null {
  if (query === '') return 0;
  let score = 0;
  let from = 0;
  let previous = -2;

  for (const ch of query) {
    const at = text.indexOf(ch, from);
    if (at === -1) return null;
    if (at === previous + 1) score += 8; // seguido
    if (at === 0) score += 15; // el propio principio
    if (isBoundary(text, at)) {
      /*
       * Principio de palabra. Y AQUÍ NO SE PENALIZA EL HUECO: escribir "pr"
       * para "Piano Roll" es saltar al principio de la palabra siguiente a
       * propósito, no despistarse. Con la penalización puesta, "pr" ponía
       * "Guardar proyecto" por delante —porque ahí las dos letras van
       * pegadas— y las iniciales, que es como se busca de verdad en una
       * paleta, no servían para nada.
       */
      score += 12;
    } else {
      score -= Math.min(6, at - from); // hueco (acotado: no castiga textos largos)
    }
    previous = at;
    from = at + 1;
  }
  // A igualdad de coincidencia, gana el título más corto: es el más específico.
  return score - text.length * 0.05;
}

/**
 * La consulta aparece TAL CUAL (letras seguidas) dentro del texto. `null` si no.
 *
 * Es la coincidencia «de verdad» que pedía el crítico: «pitch» tiene que
 * encontrar lo que dice pitch, no cualquier frase que contenga una p, una i,
 * una t, una c y una h en ese orden. Vale más en principio de palabra, y más
 * aún al principio del texto.
 */
export function phraseScore(text: string, query: string): number | null {
  if (query === '') return 0;
  let best: number | null = null;
  for (let at = text.indexOf(query); at !== -1; at = text.indexOf(query, at + 1)) {
    const score = 60 + (isBoundary(text, at) ? 30 : 0) + (at === 0 ? 10 : 0);
    if (best === null || score > best) best = score;
  }
  return best === null ? null : best - text.length * 0.05;
}

/**
 * Cada palabra de la consulta empieza alguna palabra del texto. `null` si no.
 *
 * Así se buscan los sinónimos y las palabras clave, y NO por subsecuencia: con
 * subsecuencia, las palabras clave de un reciente (su ruta entera en disco)
 * casaban con casi cualquier cosa y «pitch» o «grabar» devolvían media lista
 * de «Abrir reciente: …».
 */
export function wordPrefixScore(text: string, query: string): number | null {
  const words = text.split(/[^a-z0-9]+/).filter(Boolean);
  const tokens = query.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return 0;
  for (const token of tokens) {
    if (!words.some((w) => w.startsWith(token))) return null;
  }
  return 40 + tokens.length * 5;
}

/** Lo mejor de dos puntuaciones opcionales. */
function best(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

/** Hasta cuántas letras se busca por iniciales aunque haya coincidencia real. */
const FUZZY_MAX = 3;

/**
 * Puntuación de un comando. Por orden de peso:
 *
 * 1. El título contiene la consulta tal cual (`phraseScore`).
 * 2. El título casa por iniciales o subsecuencia (`fuzzyScore`): «pr» → Piano
 *    Roll. Solo con consultas de hasta `FUZZY_MAX` letras, o cuando NINGÚN
 *    comando casa de las otras formas (`searchCommands` repite entonces con
 *    `fuzzy: true`): un despiste al teclear sigue encontrando algo, pero una
 *    palabra que sí casa no arrastra el ruido de la subsecuencia.
 * 3. Las palabras clave y el grupo, por principio de palabra.
 * 4. Los sinónimos del glosario (afinar = autotune = pitch…), en el título o en
 *    las palabras clave, algo por debajo de la coincidencia directa.
 *
 * Un comando con `strictName` (los proyectos recientes) solo casa por (1) y
 * contra ese nombre: que salga únicamente cuando lo escrito está en él.
 */
export function scoreCommand(
  cmd: PaletteCommand,
  query: string,
  fuzzy = query.length <= FUZZY_MAX,
): number | null {
  if (cmd.strictName !== undefined) {
    // Detrás de las acciones que casan igual de bien: «voz» es antes Grabar
    // voz que el proyecto «voz final», aunque los dos lo digan.
    const own = phraseScore(normalize(cmd.strictName), query);
    return own === null ? null : own - 20;
  }
  const title = normalize(cmd.title);
  // Con una o dos letras manda la búsqueda por iniciales: «pr» es Piano Roll,
  // aunque «Guardar proyecto» tenga «pr» seguido.
  const phrase = query.length >= 3 ? phraseScore(title, query) : null;

  const extraText = normalize(`${cmd.keywords ?? ''} ${cmd.group}`);
  const extra = wordPrefixScore(extraText, query);

  let score = best(phrase, extra);
  for (const synonym of synonymsOf(query)) {
    const viaTitle = phraseScore(title, synonym);
    const viaExtra = wordPrefixScore(extraText, synonym);
    const viaSynonym = best(viaTitle === null ? null : viaTitle - 15, viaExtra === null ? null : viaExtra - 10);
    score = best(score, viaSynonym);
  }
  if (fuzzy) score = best(score, fuzzyScore(title, query));
  return score;
}

export interface SearchOptions {
  /** Ids de los últimos comandos usados, del más reciente al más viejo. */
  recent?: readonly string[];
  /** Tope de resultados. */
  limit?: number;
}

/**
 * Filtra y ordena.
 *
 * Sin nada escrito salen los últimos usados y detrás el resto en su orden: la
 * paleta se abre y lo de siempre ya está arriba, sin escribir nada. Con texto
 * manda la puntuación, y la recencia solo desempata — que un comando se haya
 * usado hace poco no puede colocarlo por delante de otro que casa mejor.
 */
export function searchCommands(
  commands: readonly PaletteCommand[],
  query: string,
  { recent = [], limit = 40 }: SearchOptions = {},
): PaletteCommand[] {
  const rank = new Map<string, number>();
  recent.forEach((id, i) => rank.set(id, i));

  const q = normalize(query.trim());
  if (q === '') {
    // Los `searchOnly` (sonidos de la librería) solo salen buscando.
    const listed = commands.filter((c) => !c.searchOnly);
    const used = listed
      .filter((c) => rank.has(c.id))
      .sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
    const rest = listed.filter((c) => !rank.has(c.id));
    return [...used, ...rest].slice(0, limit);
  }

  const scored: { cmd: PaletteCommand; score: number; order: number }[] = [];
  const collect = (fuzzy: boolean) =>
    commands.forEach((cmd, order) => {
      const score = scoreCommand(cmd, q, fuzzy);
      if (score !== null) scored.push({ cmd, score, order });
    });
  collect(q.length <= FUZZY_MAX);
  // Nada casa de verdad: entonces sí, por letras sueltas (un despiste al teclear).
  if (scored.length === 0 && q.length > FUZZY_MAX) collect(true);

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const ra = rank.get(a.cmd.id) ?? Infinity;
    const rb = rank.get(b.cmd.id) ?? Infinity;
    if (ra !== rb) return ra - rb;
    return a.order - b.order; // estable: el orden de registro
  });
  return scored.slice(0, limit).map((s) => s.cmd);
}
