/**
 * Qué sonido viene después de este (PRO-07): lo que recorren las flechas de una
 * fila del rack para probar bombos sin ir al Navegador.
 *
 * «El siguiente de la carpeta» no basta: las de la librería van por género, no
 * por pieza (`drums/trap` trae bombos, cajas, hats y crash), y en un canal de
 * bombo el siguiente tiene que ser otro bombo. Se recorren los de la MISMA PIEZA
 * por toda su categoría, en el orden del Navegador y dando la vuelta. Lo que no
 * es una pieza de batería, o es la única de su tipo, recorre su carpeta.
 *
 * Módulo puro: recibe las entradas ya leídas.
 */

import type { SoundEntry } from '@orbit/sound-library';
import { normalize } from './filters';

/** Las piezas, por orden: «open hat» se mira antes que «hat», y «timbal» antes que «tom». */
const PIECES: readonly (readonly [piece: string, words: RegExp])[] = [
  ['kick', /\b(kicks?|bombos?|bd)\b/],
  ['snare', /\b(snares?|cajas?|sd)\b/],
  ['clap', /\b(claps?|palmadas?)\b/],
  ['openhat', /\b(open ?hats?|oh|hats? abiertos?)\b/],
  ['hat', /\b(hats?|hi ?hats?|hh|ch)\b/],
  ['timbal', /\b(timbal(es)?)\b/],
  ['clave', /\b(claves?)\b/],
  ['rim', /\b(rims?|rimshots?|aros?)\b/],
  ['tom', /\b(toms?)\b/],
  ['conga', /\b(congas?|tumbas?)\b/],
  ['bongo', /\b(bongos?)\b/],
  ['shaker', /\b(shakers?|maracas?)\b/],
  ['guira', /\b(guiras?|guiros?)\b/],
  ['crash', /\b(crash(es)?)\b/],
  ['ride', /\b(rides?)\b/],
];

/** Una capa suelta (el clic de un bombo) no es una pieza que se elija. */
const LAYER_TAG = 'layer';

/** La pieza de batería que es un sonido, por sus etiquetas y su nombre; null si no lo dice. */
export function soundPiece(entry: Pick<SoundEntry, 'name' | 'tags'>): string | null {
  if (entry.tags.includes(LAYER_TAG)) return null;
  const words = normalize([...entry.tags, entry.name].join(' ')).replace(/[^a-z]+/g, ' ');
  return PIECES.find(([, re]) => re.test(words))?.[0] ?? null;
}

/** Carpeta de un archivo tuyo. */
function dirOf(file: string): string {
  return file.slice(0, Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\')));
}

/**
 * Hasta dónde se busca la misma pieza (`scope`) y cuál es la carpeta de verdad
 * (`folder`). De un pack no se sale, y de una carpeta tuya tampoco.
 */
function placeOf(entry: SoundEntry): { scope: string; folder: string } {
  if (entry.id.startsWith('user:')) {
    const dir = `user:${dirOf(entry.file)}`;
    return { scope: dir, folder: dir };
  }
  const pack = entry.id.startsWith('pack:') ? entry.id.slice(0, entry.id.indexOf('/')) : 'factory';
  const scope = `${pack}|${entry.category}`;
  return { scope, folder: `${scope}|${entry.subcategory ?? ''}` };
}

/** Las subcarpetas van por nombre, como en el Navegador; dentro, el orden del pack. */
function inBrowserOrder(entries: readonly SoundEntry[]): SoundEntry[] {
  return [...entries].sort((a, b) => (a.subcategory ?? '').localeCompare(b.subcategory ?? ''));
}

function groupBy(entries: readonly SoundEntry[], keyOf: (entry: SoundEntry) => string | null): Map<string, SoundEntry[]> {
  const out = new Map<string, SoundEntry[]>();
  for (const entry of entries) {
    const key = keyOf(entry);
    if (key === null) continue;
    const list = out.get(key);
    if (list) list.push(entry);
    else out.set(key, [entry]);
  }
  return out;
}

/** Id de sonido → los que se prueban con él, él incluido. Quien está solo no sale. */
export type SoundRings = ReadonlyMap<string, readonly SoundEntry[]>;

export function soundRings(entries: readonly SoundEntry[]): SoundRings {
  const ordered = inBrowserOrder(entries);
  const pieceKey = (entry: SoundEntry) => {
    const piece = soundPiece(entry);
    return piece === null ? null : `${placeOf(entry).scope}|${piece}`;
  };
  const byPiece = groupBy(ordered, pieceKey);
  const byFolder = groupBy(ordered, (entry) => placeOf(entry).folder);
  const out = new Map<string, readonly SoundEntry[]>();
  for (const entry of ordered) {
    const same = byPiece.get(pieceKey(entry) ?? '');
    const ring = same && same.length > 1 ? same : byFolder.get(placeOf(entry).folder)!;
    if (ring.length > 1) out.set(entry.id, ring);
  }
  return out;
}

/** El que está `delta` sitios más allá, dando la vuelta; null si no hay con quién comparar. */
export function neighbourSound(rings: SoundRings, soundId: string, delta: number): SoundEntry | null {
  const ring = rings.get(soundId);
  if (!ring) return null;
  const at = ring.findIndex((entry) => entry.id === soundId);
  return ring[(((at + delta) % ring.length) + ring.length) % ring.length]!;
}
