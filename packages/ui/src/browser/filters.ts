/**
 * Filtros combinables del browser: texto, categoría, género/tag, tonalidad y
 * rango de BPM. Todo son funciones puras sobre `SoundEntry[]` para que el
 * componente solo pinte y el conteo de resultados salga del mismo sitio que
 * la lista (nunca se desincronizan).
 *
 * Los filtros se combinan en Y (todos deben cumplirse); dentro de tags y
 * tonalidades se combinan en O (cualquiera de las marcadas vale), que es como
 * la gente espera que funcione un panel de chips.
 */

import { keyRootName, tr } from '@orbit/core';
import { SOUND_CATEGORIES, type SoundCategory, type SoundEntry } from '@orbit/sound-library';
import { guessMatchKind, type FitLevel, type MatchKey, type MatchProbe } from '../state/auto-match';

/** Rango de tempo que admite el filtro (coincide con el detector). */
export const BPM_MIN = 60;
export const BPM_MAX = 200;

export interface BrowserFilters {
  /** Texto libre: nombre, subcategoría o tag. */
  query: string;
  /** Categorías marcadas; vacío = todas. */
  categories: ReadonlySet<SoundCategory>;
  /** Tags/géneros marcados; vacío = todos. */
  tags: ReadonlySet<string>;
  /** Tonalidades marcadas ("C", "F#"…); vacío = todas. */
  keys: ReadonlySet<string>;
  /** Rango de BPM, o null si no se filtra por tempo. */
  bpm: { min: number; max: number } | null;
  /** Solo favoritos. */
  onlyFavorites: boolean;
  /** Colección concreta, o null para no filtrar por colección. */
  collection: string | null;
  /** Solo lo que cuadra con el proyecto (tempo y tonalidad compatibles). */
  fitsProject: boolean;
}

export const EMPTY_FILTERS: BrowserFilters = {
  query: '',
  categories: new Set(),
  tags: new Set(),
  keys: new Set(),
  bpm: null,
  onlyFavorites: false,
  collection: null,
  fitsProject: false,
};

/** Minúsculas y sin acentos, para buscar sin distinción. */
export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** ¿Hay algún filtro activo (más allá del texto)? */
export function hasActiveFilters(f: BrowserFilters): boolean {
  return (
    f.query.trim() !== '' ||
    f.categories.size > 0 ||
    f.tags.size > 0 ||
    f.keys.size > 0 ||
    f.bpm !== null ||
    f.onlyFavorites ||
    f.collection !== null ||
    f.fitsProject
  );
}

/** Cuántos filtros distintos están puestos (para el badge del botón). */
export function countActiveFilters(f: BrowserFilters): number {
  let n = 0;
  if (f.query.trim() !== '') n++;
  n += f.categories.size + f.tags.size + f.keys.size;
  if (f.bpm !== null) n++;
  if (f.onlyFavorites) n++;
  if (f.collection !== null) n++;
  if (f.fitsProject) n++;
  return n;
}

export interface MatchContext {
  favorites: ReadonlySet<string>;
  /** Ids de la colección seleccionada, o null si no hay ninguna. */
  collectionIds: ReadonlySet<string> | null;
  /**
   * ¿Cuadra con el proyecto? (`projectFit` de `state/auto-match.ts`). Solo hace
   * falta si el filtro «Cuadra con el proyecto» está puesto.
   */
  fit?: (entry: SoundEntry) => FitLevel;
}

/** ¿La entrada pasa TODOS los filtros? */
export function matches(entry: SoundEntry, f: BrowserFilters, ctx: MatchContext): boolean {
  if (f.onlyFavorites && !ctx.favorites.has(entry.id)) return false;
  if (ctx.collectionIds !== null && !ctx.collectionIds.has(entry.id)) return false;
  if (f.categories.size > 0 && !f.categories.has(entry.category)) return false;
  if (f.fitsProject && ctx.fit && ctx.fit(entry) !== 'cuadra') return false;
  if (f.keys.size > 0 && (entry.keyRoot === undefined || !f.keys.has(entry.keyRoot))) return false;
  if (f.bpm !== null) {
    if (entry.bpm === undefined) return false;
    if (entry.bpm < f.bpm.min || entry.bpm > f.bpm.max) return false;
  }
  if (f.tags.size > 0) {
    let alguno = false;
    for (const t of entry.tags) {
      if (f.tags.has(t)) {
        alguno = true;
        break;
      }
    }
    if (!alguno) return false;
  }
  const q = normalize(f.query.trim());
  if (q !== '') {
    if (normalize(entry.name).includes(q)) return true;
    if (entry.subcategory !== undefined && normalize(entry.subcategory).includes(q)) return true;
    return entry.tags.some((t) => normalize(t).includes(q));
  }
  return true;
}

export function filterEntries(
  entries: readonly SoundEntry[],
  f: BrowserFilters,
  ctx: MatchContext,
): SoundEntry[] {
  return entries.filter((e) => matches(e, f, ctx));
}

// ── Facetas (lo que se ofrece en el panel de filtros) ────────────────────────

export interface Facets {
  /** Tags ordenados por frecuencia y luego alfabéticamente. */
  tags: string[];
  /** Tonalidades presentes, en orden cromático. */
  keys: string[];
  /** Rango real de BPM del catálogo, o null si nadie declara tempo. */
  bpmRange: { min: number; max: number } | null;
  /** Categorías con al menos una entrada, en el orden fijo del browser. */
  categories: SoundCategory[];
}

const CHROMATIC = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** Extrae las opciones que tiene sentido ofrecer para un conjunto de sonidos. */
export function buildFacets(entries: readonly SoundEntry[]): Facets {
  const tagCount = new Map<string, number>();
  const keys = new Set<string>();
  const cats = new Set<SoundCategory>();
  let bpmMin = Infinity;
  let bpmMax = -Infinity;

  for (const e of entries) {
    cats.add(e.category);
    for (const t of e.tags) tagCount.set(t, (tagCount.get(t) ?? 0) + 1);
    if (e.keyRoot !== undefined) keys.add(e.keyRoot);
    if (e.bpm !== undefined) {
      if (e.bpm < bpmMin) bpmMin = e.bpm;
      if (e.bpm > bpmMax) bpmMax = e.bpm;
    }
  }

  return {
    tags: [...tagCount.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([t]) => t),
    keys: [...keys].sort((a, b) => {
      const ia = CHROMATIC.indexOf(a);
      const ib = CHROMATIC.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    }),
    bpmRange:
      bpmMin <= bpmMax
        ? { min: Math.floor(bpmMin), max: Math.ceil(bpmMax) }
        : null,
    categories: SOUND_CATEGORIES.filter((c) => cats.has(c)),
  };
}

// ── ¿Cuadra con el proyecto? ─────────────────────────────────────────────────

const ROOTS: Readonly<Record<string, number>> = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6,
  G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
  Do: 0, 'Do#': 1, Reb: 1, Re: 2, 'Re#': 3, Mib: 3, Mi: 4, Fa: 5, 'Fa#': 6, Solb: 6,
  Sol: 7, 'Sol#': 8, Lab: 8, La: 9, 'La#': 10, Sib: 10, Si: 11,
};

/**
 * Tonalidad de una entrada a partir de su `keyRoot` («F#», «Am», «Re menor»)
 * y, si el análisis lo sabe, su modo. Sin modo se usa `fallback` —el del
 * proyecto, desde el Navegador—: un «F» de un 808 no dice si es menor, y
 * compararlo en el modo del tema es compararlo por la tónica.
 */
export function entryKey(
  keyRoot: string | undefined,
  mode?: 'major' | 'minor',
  fallback: 'major' | 'minor' = 'minor',
): MatchKey | null {
  if (!keyRoot) return null;
  const m = /^\s*(Do|Re|Mi|Fa|Sol|La|Si|[A-G])([#b]?)\s*(menor|mayor|major|maj|minor|min|m)?/i.exec(keyRoot);
  if (!m) return null;
  const name = m[1]!.length === 1 ? m[1]!.toUpperCase() : m[1]![0]!.toUpperCase() + m[1]!.slice(1).toLowerCase();
  const root = ROOTS[`${name}${m[2] ?? ''}`];
  if (root === undefined) return null;
  const word = (m[3] ?? '').toLowerCase();
  const parsed: 'major' | 'minor' | undefined =
    word === '' ? undefined : word.startsWith('may') || word.startsWith('maj') ? 'major' : 'minor';
  return { root, mode: mode ?? parsed ?? fallback };
}

/**
 * Cómo se LEE la tonalidad de una entrada (chip del filtro y etiqueta de la
 * fila): con los nombres de nota de la interfaz. Los packs y el analizador
 * etiquetan con letra («F#», «Am»); el valor del filtro sigue siendo ese texto,
 * solo cambia lo que se pinta. Lo que no se entiende se enseña tal cual.
 */
export function keyTagLabel(keyRoot: string): string {
  const m = /^\s*(Do|Re|Mi|Fa|Sol|La|Si|[A-G])([#b]?)\s*(menor|mayor|major|maj|minor|min|m)?\s*$/i.exec(keyRoot);
  if (!m) return keyRoot;
  const parsed = entryKey(keyRoot, undefined, 'major');
  if (!parsed) return keyRoot;
  const word = (m[3] ?? '').toLowerCase();
  if (word === '') return keyRootName(parsed.root);
  return `${keyRootName(parsed.root)} ${parsed.mode === 'minor' ? tr('menor', 'minor') : tr('mayor', 'major')}`;
}

/**
 * La tonalidad EN CORTO para la insignia de la fila, a la española de los
 * cifrados: «Fam», «Lam», «Do#m» para menor; la tónica sola («Fa») para mayor o
 * cuando el modo no se sabe (un 808 en «F»). El texto largo («Fa menor») queda
 * en el `title`, con `keyTagLabel`. Lo que no se entiende se enseña tal cual.
 */
export function keyBadgeLabel(keyRoot: string): string {
  const m = /^\s*(Do|Re|Mi|Fa|Sol|La|Si|[A-G])([#b]?)\s*(menor|mayor|major|maj|minor|min|m)?\s*$/i.exec(keyRoot);
  if (!m) return keyRoot;
  const parsed = entryKey(keyRoot, undefined, 'major');
  if (!parsed) return keyRoot;
  const word = (m[3] ?? '').toLowerCase();
  const name = keyRootName(parsed.root);
  return word !== '' && parsed.mode === 'minor' ? `${name}m` : name;
}

/**
 * Tonalidad escrita en el NOMBRE del archivo, como la etiquetan los packs:
 * «Trap Loop 140 Fm», «melody_C#min_90», «Bb Maj». La nota va en mayúscula y
 * suelta (no dentro de otra palabra); «m»/«min»/«minor» la hacen menor y
 * «maj»/«major», mayor. Sin modo escrito, `mode` queda sin decir. `null` si
 * el nombre no trae ninguna. Gana la última: los packs la ponen al final.
 */
export function keyFromName(name: string): { root: number; mode?: 'major' | 'minor' } | null {
  const re = /(?:^|[^A-Za-z0-9#])([A-G])([#b]?)[ _-]?(m(?![a-z])|[Mm]in(?:or)?|[Mm]aj(?:or)?)?(?![A-Za-z0-9#])/g;
  let found: { root: number; mode?: 'major' | 'minor' } | null = null;
  for (let m = re.exec(name); m !== null; m = re.exec(name)) {
    const root = ROOTS[`${m[1]!}${m[2] ?? ''}`];
    if (root === undefined) continue;
    const word = m[3];
    found =
      word === undefined
        ? { root }
        : { root, mode: /^[Mm]aj/.test(word) ? 'major' : 'minor' };
  }
  return found;
}

/**
 * El `keyRoot` de un archivo del usuario CON su modo («F» + menor → «Fm»), para
 * que la insignia y el chip del filtro digan «Fam» y no «Fa» a secas. El modo
 * sale del nombre del archivo si nombra la MISMA tónica que midió el análisis
 * (lo escribió quien hizo el loop); si no, del análisis. Sin ninguno de los
 * dos, la tónica tal cual. Si `keyRoot` ya trae el modo, no se toca.
 */
export function userKeyRoot(keyRoot: string, mode: 'major' | 'minor' | undefined, name: string): string {
  const m = /^\s*(Do|Re|Mi|Fa|Sol|La|Si|[A-G])([#b]?)\s*(menor|mayor|major|maj|minor|min|m)?\s*$/i.exec(keyRoot);
  if (!m || m[3]) return keyRoot;
  const parsed = entryKey(keyRoot, undefined, 'major');
  if (!parsed) return keyRoot;
  const fromName = keyFromName(name);
  const resolved = fromName && fromName.root === parsed.root && fromName.mode ? fromName.mode : mode;
  if (resolved === 'minor') return `${keyRoot.trim()}m`;
  if (resolved === 'major') return `${keyRoot.trim()} major`;
  return keyRoot;
}

/** Por debajo de esto, un BPM estimado no hace loop: un golpe suelto no tiene pulso. */
const LOOP_MIN_SECONDS = 1.5;

/**
 * ¿La entrada es un LOOP (va a la Playlist y se cuadra) o un one-shot (va al
 * Channel Rack como sampler)? Es loop si trae BPM —el manifest solo lo pone en
 * loops; en un archivo del usuario, el análisis lo estima, y se exige algo de
 * duración para no tomar por loop un golpe al que se le midió un pulso—, si
 * está en la categoría de loops, o si su nombre lo dice («Trap Loop 140 Fm»,
 * «break», «groove»).
 */
export function isLoopEntry(entry: Pick<SoundEntry, 'bpm' | 'category' | 'name' | 'durationSec'>): boolean {
  if (entry.category === 'melodic-loops') return true;
  if (entry.bpm !== undefined && entry.bpm > 0 && (entry.durationSec <= 0 || entry.durationSec >= LOOP_MIN_SECONDS)) {
    return true;
  }
  return /(?:^|[^a-z])(loops?|break(?:beat)?s?|grooves?)(?![a-z])/i.test(entry.name);
}

/** Lo que el Navegador sabe de una entrada para `projectFit`, sin volver a medir. */
export function entryProbe(
  entry: SoundEntry,
  mode?: 'major' | 'minor',
  fallback: 'major' | 'minor' = 'minor',
): MatchProbe {
  return {
    ...(entry.bpm !== undefined ? { bpm: entry.bpm } : {}),
    key: entryKey(entry.keyRoot, mode, fallback),
    kind: guessMatchKind({ name: entry.name, category: entry.category }),
  };
}
