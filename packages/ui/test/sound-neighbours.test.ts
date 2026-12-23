/** PRO-07: el siguiente de un bombo es otro bombo, en la librería y en tus carpetas. */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadManifest, type SoundEntry } from '@orbit/sound-library';
import { neighbourSound, soundPiece, soundRings } from '../src/browser/sound-neighbours';

const factory = loadManifest(
  readFileSync(fileURLToPath(new URL('../../sound-library/factory/manifest.json', import.meta.url)), 'utf8'),
).entries;

const user = (...names: string[]): SoundEntry[] =>
  names.map((n) => ({ id: `user:C:\\Sonidos\\${n}.wav`, file: `C:\\Sonidos\\${n}.wav`, name: n.split('\\').pop()!, category: 'fx', tags: [], durationSec: 0 }));

/** Recorre `presses` flechas desde `from` y devuelve por dónde pasó. */
function walk(entries: SoundEntry[], from: string, presses: number, delta = 1): string[] {
  const rings = soundRings(entries);
  const seen: string[] = [];
  for (let id = from, i = 0; i < presses; i++) seen.push((id = neighbourSound(rings, id, delta)!.id));
  return seen;
}

describe('el siguiente sonido', () => {
  it('veinte flechas en un bombo de fábrica: siempre bombos, y pasa por todos antes de repetir', () => {
    const seen = walk(factory, 'drums/trap/kick-01', 20);
    const piece = (id: string) => soundPiece(factory.find((e) => e.id === id)!);
    expect(new Set(seen.map(piece))).toEqual(new Set(['kick']));
    const kicks = factory.filter((e) => soundPiece(e) === 'kick');
    expect(kicks.length).toBeGreaterThan(10);
    expect(new Set(seen).size).toBe(kicks.length);
  });

  it('la flecha de vuelta deshace la de ida, también al dar la vuelta', () => {
    const there = walk(factory, 'drums/trap/kick-01', 20);
    expect(walk(factory, there.at(-1)!, 20, -1)).toEqual(['drums/trap/kick-01', ...there].slice(0, -1).reverse());
  });

  it('dentro de su género van seguidos: el orden es el del Navegador', () => {
    expect(walk(factory, 'drums/trap/kick-01', 4)).toEqual([
      'drums/trap/kick-02', 'drums/trap/kick-03', 'drums/trap/kick-04', 'drums/trap/kick-05',
    ]);
  });

  it('cajas, hats y hats abiertos no se mezclan', () => {
    for (const [id, piece] of [['drums/trap/snare-01', 'snare'], ['drums/trap/hat-01', 'hat'], ['drums/trap/openhat-01', 'openhat'], ['drums/trap/clap-01', 'clap']] as const) {
      const ring = soundRings(factory).get(id)!;
      expect(new Set(ring.map(soundPiece))).toEqual(new Set([piece]));
    }
  });

  it('un 808 recorre los 808, y un piano su carpeta', () => {
    const rings = soundRings(factory);
    const bass = factory.find((e) => e.category === '808s')!;
    expect(rings.get(bass.id)!.every((e) => e.category === '808s')).toBe(true);
    expect(rings.get(bass.id)!.length).toBe(factory.filter((e) => e.category === '808s').length);
    const keys = factory.find((e) => e.subcategory === 'teclas')!;
    expect(new Set(rings.get(keys.id)!.map((e) => e.subcategory))).toEqual(new Set(['teclas']));
  });

  it('lo único de su tipo recorre su carpeta (un snap, un cencerro)', () => {
    const rings = soundRings(factory);
    expect(rings.get('drums/trap/snap-01')!.every((e) => e.subcategory === 'trap')).toBe(true);
    expect(rings.get('percusion-latina/cencerro-01')!.every((e) => e.category === 'percusion-latina')).toBe(true);
  });

  it('en tus carpetas manda el nombre, y no se sale de la carpeta', () => {
    const mine = user('Kit\\Kick 01', 'Kit\\Snare 01', 'Kit\\BD_808_hard', 'Kit\\OH 1', 'Kit\\HH 1', 'Kit\\HH 2', 'Otra\\Kick 07', 'Voces\\toma a', 'Voces\\toma b');
    const names = (id: string) => soundRings(mine).get(`user:C:\\Sonidos\\${id}.wav`)?.map((e) => e.name);
    expect(names('Kit\\Kick 01')).toEqual(['Kick 01', 'BD_808_hard']);
    expect(names('Kit\\HH 1')).toEqual(['HH 1', 'HH 2']);
    expect(names('Voces\\toma a')).toEqual(['toma a', 'toma b']);
    expect(names('Otra\\Kick 07')).toBeUndefined();
  });

  it('un sonido que no está en la librería no tiene siguiente', () => {
    expect(neighbourSound(soundRings(factory), 'import:abc', 1)).toBeNull();
  });
});
