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
import { GENRE_PRESETS } from '@orbit/sound-library';

/** Pares [español, inglés] de nombres de fábrica sin número. */
const WORDS: readonly (readonly [string, string])[] = [
  ['Nuevo proyecto', 'New project'],
  ['Voz', 'Vocals'],
  ['Dobles', 'Doubles'],
  ['Melodía', 'Melody'],
  ['Bajo', 'Bass'],
  ['Órgano', 'Organ'],
];

/**
 * Pares [español, inglés] que solo se traducen del español al inglés: las
 * partes y secciones que escribe el Compositor («Bombo · Verso»), siempre en
 * español en el proyecto (crítico ronda 2, N-03). Al revés no: «Kick» o
 * «Snare» son también nombres de sample que el usuario pone, y un productor
 * hispanohablante los escribe así.
 */
const ES_ONLY: readonly (readonly [string, string])[] = [
  ['Bombo', 'Kick'],
  ['Caja', 'Snare'],
  ['Percusión', 'Percussion'],
  ['Acordes', 'Chords'],
  ['Verso', 'Verse'],
  ['Subida', 'Build'],
  ['Puente', 'Break'],
  ['Final', 'Outro'],
];

/** Partes de un nombre compuesto que son iguales en los dos idiomas. */
const SAME_IN_BOTH = new Set(['Hats', 'FX', 'Hook', 'Intro', 'Drop', ...Object.values(GENRE_PRESETS).map((g) => g.name)]);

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
/** «Patrón 1 (copia)», el nombre que deja Clonar, y «Patrón 1 (2)», el de Hacer único. */
const COPY = /^(.+) \((copia|copy|\d+)\)$/;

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
    const section = ES_ONLY.find(([es]) => numbered[1] === es);
    if (section) return locale === 'en' ? `${section[1]} ${numbered[2]}` : name;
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
  if (copy) {
    const nth = /^\d/.test(copy[2]!) ? copy[2] : locale === 'en' ? 'copy' : 'copia';
    return `${localizedDefaultName(copy[1]!, locale)} (${nth})`;
  }

  const esOnly = ES_ONLY.find(([es]) => name === es);
  if (esOnly) return locale === 'en' ? esOnly[1] : name;

  // «Caja · Verso», «Arreglo 2 · Trap»: se traduce solo si TODAS las partes
  // son de fábrica; con una sola puesta por el usuario se deja tal cual.
  if (name.includes(' · ')) {
    const parts = name.split(' · ');
    if (parts.every((p) => SAME_IN_BOTH.has(p) || isFactoryPart(p))) {
      return parts.map((p) => localizedDefaultName(p, locale)).join(' · ');
    }
  }
  return name;
}

/** ¿Esta parte suelta es un nombre de fábrica que sabemos traducir? */
function isFactoryPart(part: string): boolean {
  if (part.includes(' · ')) return false;
  if (WORDS.some(([es, en]) => part === es || part === en)) return true;
  if (ES_ONLY.some(([es]) => part === es)) return true;
  const numbered = /^(\S+) (\d+)$/.exec(part);
  return numbered !== null && NUMBERED.some((p) => p.includes(numbered[1]!));
}
