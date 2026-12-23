/**
 * Búsqueda de la paleta de comandos.
 *
 * Qué casa y en qué orden lo dice `kit/rank.ts`, el mismo que ordena el «+» de
 * efectos. Lo que se añade aquí es de la paleta: los sinónimos del glosario
 * (afinar = autotune = pitch…), los proyectos recientes, los sonidos y los
 * últimos comandos usados.
 *
 * Módulo puro y con tests: la puntuación es exactamente lo que se puede
 * estropear sin que nadie lo note hasta que un comando "desaparece".
 */

import { fuzzyScore, matchScore, normalize, phraseScore, ranked } from '../kit/rank';
import { synonymsOf } from '../shell/glossary';
import type { PaletteCommand } from './registry';

export { fuzzyScore, normalize };

/** Un sinónimo vale algo menos que lo que se escribió. */
const SYNONYM = 15;

/**
 * Un proyecto, un sonido o la acción de un editor tapado, detrás del comando que
 * casa igual de bien: «voz» es antes Grabar voz que el proyecto «voz final».
 */
const BEHIND = 20;

/**
 * Cuánto casa un comando con lo escrito, ya normalizado. `null` = no sale.
 *
 * Uno con `strictName` (los proyectos recientes) solo casa contra ese nombre y
 * tal cual: que salga únicamente cuando lo escrito está en él.
 */
export function scoreCommand(cmd: PaletteCommand, query: string): number | null {
  if (cmd.strictName !== undefined) {
    const own = phraseScore(normalize(cmd.strictName), query);
    return own === null ? null : own - BEHIND;
  }
  const item = { name: cmd.name ?? cmd.title, words: `${cmd.title} ${cmd.keywords ?? ''}`, group: cmd.group };
  let best = matchScore(item, query);
  for (const synonym of synonymsOf(query)) {
    const score = matchScore(item, synonym);
    if (score !== null) best = Math.max(best ?? 0, score - SYNONYM);
  }
  return best === null ? null : best - (cmd.searchOnly ? BEHIND : 0);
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
  const place = new Map(recent.map((id, i) => [id, i]));
  const recentFirst = [...commands].sort((a, b) => (place.get(a.id) ?? recent.length) - (place.get(b.id) ?? recent.length));

  const q = normalize(query.trim());
  // Los `searchOnly` (sonidos de la librería) solo salen buscando.
  if (q === '') return recentFirst.filter((c) => !c.searchOnly).slice(0, limit);

  const found = ranked(recentFirst, (c) => scoreCommand(c, q));
  if (found.length > 0) return found.slice(0, limit);
  // Nada casa de verdad: por letras sueltas, que un despiste al teclear siga
  // encontrando algo. Solo comandos: así salía un piano al buscar un filtro.
  const own = recentFirst.filter((c) => c.strictName === undefined && !c.searchOnly);
  return ranked(own, (c) => fuzzyScore(normalize(c.name ?? c.title), q)).slice(0, limit);
}
