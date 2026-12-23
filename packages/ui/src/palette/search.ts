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

import { fuzzyScore, matchScore, normalize, phraseScore, type Group } from '../kit/rank';
import { searchRows, type SearchRow } from '../kit/search';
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

export interface CommandRow extends SearchRow {
  command: PaletteCommand;
}

/** Las filas de la paleta. El orden, el de todas las listas con buscador (`kit/search.ts`). */
export function commandRows(commands: readonly PaletteCommand[], query: string, { recent, limit = 40 }: SearchOptions = {}): Group<string, CommandRow>[] {
  const rows = commands.map((command) => ({
    id: command.id, label: command.title, aside: command.shortcut, group: command.group, onlyFound: command.searchOnly, command,
  }));
  return searchRows<CommandRow>(rows, query, {
    recent,
    limit,
    find: ({ command }) => ({ name: command.name ?? command.title }),
    score: ({ command }, typed) => scoreCommand(command, typed),
    // Un proyecto o un sonido no salen por letras sueltas: así salía un piano al buscar un filtro.
    loose: ({ command }) => command.strictName === undefined && !command.searchOnly,
  });
}

/** Lo mismo, de corrido. */
export const searchCommands = (commands: readonly PaletteCommand[], query: string, options?: SearchOptions): PaletteCommand[] =>
  commandRows(commands, query, options).flatMap((g) => g.rows.map((r) => r.item.command));
