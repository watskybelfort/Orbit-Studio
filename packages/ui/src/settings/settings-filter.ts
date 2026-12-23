/**
 * La búsqueda de Ajustes filtra FILAS, no solo pestañas (crítico C-27).
 *
 * Buscar «idioma» dejaba a la vista la categoría entera —con «Semáforo macOS»,
 * «Ventana de Orbit» y todo lo demás— y la fila que se buscaba perdida entre
 * ellas. Ahora, dentro de la categoría que casa, solo quedan las filas cuyo
 * texto (etiqueta, valor, opciones de sus desplegables y sus `data-keywords`)
 * contiene TODAS las palabras buscadas; y un título de grupo solo si le queda
 * alguna fila debajo.
 *
 * Si ninguna fila casa —la categoría salió por un sinónimo de su catálogo,
 * «dark» para el tema en una interfaz en español—, se enseña entera: mejor la
 * categoría completa que una pantalla vacía.
 *
 * El «se enseña entera» mira la CATEGORÍA, no cada `<section>` por separado
 * (crítico ronda 2): Apariencia son varias secciones —Idioma, Color, Estilo,
 * Lectura y tamaño…— y, decidido sección a sección, buscar «idioma» dejaba
 * enteras todas las que no tenían la palabra. Ahora, si alguna fila de la
 * categoría casa, las secciones sin ninguna se esconden enteras
 * (`filterSettingsSections`).
 *
 * Puro: el panel saca el texto de cada fila del DOM y aplica el resultado.
 */

import { normalizeSettingsText } from './settings-catalog';

export interface SettingsFilterItem {
  kind: 'heading' | 'row';
  /** Todo el texto buscable del elemento. */
  text: string;
}

/** Qué filas casan. Si en un grupo solo casa el título, casan todas las suyas. */
function rowHits(items: readonly SettingsFilterItem[], terms: readonly string[]): boolean[] {
  const has = (item: SettingsFilterItem) => {
    const text = normalizeSettingsText(item.text);
    return terms.every((term) => text.includes(term));
  };
  const hits = items.map((item) => item.kind === 'row' && has(item));
  items.forEach((item, i) => {
    if (item.kind !== 'heading' || !has(item)) return;
    const next = items.findIndex((other, j) => j > i && other.kind === 'heading');
    const end = next < 0 ? items.length : next;
    if (!hits.slice(i, end).some(Boolean)) hits.fill(true, i + 1, end);
  });
  return hits;
}

/** Qué elementos quedan a la vista (mismo orden que `items`). */
export function filterSettingsItems(items: readonly SettingsFilterItem[], query: string): boolean[] {
  const terms = normalizeSettingsText(query).trim().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return items.map(() => true);
  const rowHit = rowHits(items, terms);
  if (!rowHit.some(Boolean)) return items.map(() => true);
  const visible = [...rowHit];
  // Un título se queda si alguna fila de su grupo (hasta el siguiente título) quedó.
  for (let i = 0; i < items.length; i++) {
    if (items[i]!.kind !== 'heading') continue;
    let keep = false;
    for (let j = i + 1; j < items.length && items[j]!.kind !== 'heading'; j++) {
      if (rowHit[j]) {
        keep = true;
        break;
      }
    }
    visible[i] = keep;
  }
  return visible;
}

/** Lo que queda a la vista de cada sección de la categoría. */
export interface SettingsSectionFilter {
  /** ¿Se ve la sección? (false = no le queda nada que casa). */
  section: boolean;
  /** Elemento a elemento, mismo orden que la entrada. */
  items: boolean[];
}

/**
 * La búsqueda sobre TODAS las secciones de la categoría a la vez. Si alguna
 * fila casa en cualquiera de ellas, cada sección enseña solo lo suyo que casa
 * y las que no tienen nada desaparecen. Si no casa ninguna fila en toda la
 * categoría (salió por un sinónimo), todo a la vista.
 */
export function filterSettingsSections(
  sections: readonly (readonly SettingsFilterItem[])[],
  query: string,
): SettingsSectionFilter[] {
  const terms = normalizeSettingsText(query).trim().split(/\s+/).filter(Boolean);
  const all = () => sections.map((items) => ({ section: true, items: items.map(() => true) }));
  if (terms.length === 0) return all();
  const hits = sections.map((items) => rowHits(items, terms).some(Boolean));
  if (!hits.some(Boolean)) return all();
  return sections.map((items, i) => {
    if (!hits[i]) return { section: false, items: items.map(() => false) };
    return { section: true, items: filterSettingsItems(items, query) };
  });
}
