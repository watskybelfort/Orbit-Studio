/**
 * Con qué perillas entra un sonido en un canal nuevo (PRO-01, PRO-02 y PRO-04), por lo que ES: un golpe suena entero
 * aunque su nota sea de un paso, un 808 es una sola voz, y si se sabe a qué nota está, la tecla dice la nota que suena.
 *
 * Nada de esto toca un canal que ya existía, salvo la nota original al cambiarle el sonido: esa es del sonido.
 */

import { keyNearMiddle } from '@orbit/core';
import type { SoundEntry } from '@orbit/sound-library';
import { isLoopEntry, keyFromName } from './filters';

type Named = Pick<SoundEntry, 'id' | 'name' | 'category' | 'bpm' | 'durationSec' | 'keyRoot'>;

const DRUM = /(?:^|[^a-z])(kicks?|bombo|snares?|caja|claps?|palmas?|hats?|hihats?|hh|oh|ch|percs?|rims?|toms?|crash|rides?|cymbals?|shakers?|congas?|bongos?|fx|impacts?|risers?)(?![a-z])/i;
const BASS = /(?:^|[^a-z0-9])(808s?|sub|bass)(?![a-z0-9])|^bajo(?![a-z])/i;
const NOTE_WITH_OCTAVE = /(?:^|[^A-Za-z0-9#])[A-G][#b]?-?\d(?![0-9])/;

/** ¿La nombró el usuario, y no un catálogo? Entonces la carpeta es una suposición y manda el nombre del archivo. */
const byUser = (entry: Pick<SoundEntry, 'id'>): boolean => /^(user|recording):/.test(entry.id);

/** ¿Es un 808 (o un sub)? */
export function is808Entry(entry: Pick<SoundEntry, 'id' | 'category' | 'name'>): boolean {
  return entry.category === '808s' || (byUser(entry) && BASS.test(entry.name) && !DRUM.test(entry.name));
}

/**
 * La nota a la que está grabado, si alguien la ESCRIBIÓ: el catálogo de la casa o de un pack, o el nombre del archivo.
 * Lo que solo midió el análisis no cuenta: en un 808 se equivoca lo bastante como para desafinar un tema. En un nombre
 * suelto tampoco vale cualquier letra («Kick A» es el primero, no un la).
 */
export function rootOfEntry(entry: Named): number | null {
  if (isLoopEntry(entry)) return null;
  const written = byUser(entry) ? undefined : entry.keyRoot;
  if (written) {
    const found = keyFromName(written);
    if (found) return keyNearMiddle(found.root);
  }
  const name = entry.name.replace(/\.[a-z0-9]{2,4}$/i, '');
  if (DRUM.test(name) || !(BASS.test(name) || NOTE_WITH_OCTAVE.test(name))) return null;
  // `keyFromName` lee tónicas sueltas: la octava se le quita antes.
  const found = keyFromName(name.replace(/([A-G][#b]?)-?\d(?![0-9])/g, '$1'));
  return found ? keyNearMiddle(found.root) : null;
}

/** Las perillas con las que nace el sampler de `entry`. `multi`: trae varias grabaciones, y cada zona ya sabe su nota. */
export function playingParams(entry: Named, multi: boolean): Record<string, number> {
  if (multi || isLoopEntry(entry)) return {};
  const root = rootOfEntry(entry);
  return {
    // Un piano o un pad de una sola grabación sí hace caso al largo de la nota.
    ...(entry.category === 'instrumentos' ? null : { oneShot: 1 }),
    ...(is808Entry(entry) ? { voiceMode: 1 } : null),
    ...(root === null ? null : { root }),
  };
}
