/**
 * Nombres de fábrica traducidos al vuelo (crítico C-14).
 *
 * Los nombres que la app genera —«Patrón 1», «Pista 3», «Arreglo 1»,
 * «Canal 4», «Nuevo proyecto», «Voz · toma 2»— se escriben en el PROYECTO en
 * el idioma que había al crearlos. Un proyecto empezado en español y abierto
 * con la interfaz en inglés seguía diciendo «Patrón 1» en medio de todo lo
 * demás en inglés (y al revés).
 *
 * El proyecto no se toca (cambiarle los nombres sería un comando, una entrada
 * del historial y un cambio que la sala vería): se traduce al PINTARLO. Se
 * reconoce el nombre de fábrica en cualquiera de los dos idiomas y se devuelve
 * en el de la interfaz; cualquier otro nombre —el que el usuario escribió—
 * sale tal cual. Para editar un nombre (renombrar) se usa siempre el crudo.
 *
 * Puro: `test/default-names.test.ts`.
 */

import { getLocale, type Locale } from '@orbit/core';

/** Pares [español, inglés] de nombres de fábrica sin número. */
const WORDS: readonly (readonly [string, string])[] = [
  ['Nuevo proyecto', 'New project'],
  ['Voz', 'Vocals'],
  ['Dobles', 'Doubles'],
  ['Melodía', 'Melody'],
  ['Bajo', 'Bass'],
  ['Órgano', 'Organ'],
];

/** Pares [español, inglés] de prefijos numerados («Patrón 3»). */
const NUMBERED: readonly (readonly [string, string, ...string[]])[] = [
  ['Patrón', 'Pattern'],
  ['Pista', 'Track'],
  ['Arreglo', 'Arrangement'],
  // El mixer: «Canal N» desde la v3, «Insert N» los proyectos de antes.
  ['Canal', 'Insert'],
];

function pick(pair: readonly [string, string, ...string[]], locale: Locale): string {
  return locale === 'en' ? pair[1] : pair[0];
}

/** «Voz · toma 3 (cruda)» y «Voz · toma recuperada», en los dos idiomas. */
const TAKE = /^(.+) · (?:toma|take) (\d+)( \((?:cruda|raw)\))?$/;
const RECOVERED = /^(.+) · (?:toma recuperada|recovered take)$/;
/** «Patrón 1 (copia)», el nombre que deja Clonar. */
const COPY = /^(.+) \((?:copia|copy)\)$/;

/**
 * El nombre en el idioma de la interfaz si es uno de fábrica; si no, tal cual.
 */
export function localizedDefaultName(name: string, locale: Locale = getLocale()): string {
  const word = WORDS.find(([es, en]) => name === es || name === en);
  if (word) return pick(word, locale);

  const numbered = /^(\S+) (\d+)$/.exec(name);
  if (numbered) {
    const pair = NUMBERED.find((p) => p.includes(numbered[1]!));
    if (pair) return `${pick(pair, locale)} ${numbered[2]}`;
  }

  const take = TAKE.exec(name);
  if (take) {
    const raw = take[3] ? (locale === 'en' ? ' (raw)' : ' (cruda)') : '';
    return `${localizedDefaultName(take[1]!, locale)} · ${locale === 'en' ? 'take' : 'toma'} ${take[2]}${raw}`;
  }
  const recovered = RECOVERED.exec(name);
  if (recovered) {
    return `${localizedDefaultName(recovered[1]!, locale)} · ${locale === 'en' ? 'recovered take' : 'toma recuperada'}`;
  }
  const copy = COPY.exec(name);
  if (copy) return `${localizedDefaultName(copy[1]!, locale)} ${locale === 'en' ? '(copy)' : '(copia)'}`;
  return name;
}
