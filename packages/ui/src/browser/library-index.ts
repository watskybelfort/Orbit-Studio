/**
 * Los sonidos que se pueden poner en un canal: la librería de fábrica, los packs
 * generados y tus carpetas, en una sola lista leída una vez.
 *
 * El Navegador ya los lee para pintarse, pero solo existe mientras está abierto;
 * el rack necesita saber qué viene después de un sonido (`sound-neighbours.ts`)
 * también con él cerrado.
 */

import { create } from 'zustand';
import { loadManifest, type SoundEntry } from '@orbit/sound-library';
import { onPacksChanged, packEntries } from './pack-generator';
import { soundRings, type SoundRings } from './sound-neighbours';

interface LibraryIndex {
  rings: SoundRings;
}

export const useLibraryIndex = create<LibraryIndex>(() => ({ rings: new Map() }));

/** La entrada de un archivo de tus carpetas: no hay manifest que diga más. */
export function userSoundEntry(file: string, name: string): SoundEntry {
  return { id: `user:${file}`, name, category: 'fx', file, tags: [], durationSec: 0 };
}

/** Lo que falle se queda fuera: un pack a medias no puede dejar sin flechas a los demás. */
async function readAll(): Promise<SoundEntry[]> {
  const api = window.orbit;
  if (!api) return [];
  const parse = (json: string, slug?: string): SoundEntry[] => {
    try {
      const manifest = loadManifest(json);
      return slug === undefined ? manifest.entries : packEntries(slug, manifest);
    } catch {
      return [];
    }
  };
  const [factory, packs, settings] = await Promise.all([
    api.library.manifest().catch(() => null),
    api.pack.list().catch(() => []),
    api.settings.get().catch(() => ({}) as Record<string, unknown>),
  ]);
  const dirs = Array.isArray(settings['userFolders']) ? settings['userFolders'].filter((d): d is string => typeof d === 'string') : [];
  const files = await Promise.all(dirs.map((dir) => api.folder.scan(dir).catch(() => [])));
  return [
    ...(factory ? parse(factory) : []),
    ...packs.flatMap((pack) => parse(pack.manifest, pack.slug)),
    ...files.flat().map((f) => userSoundEntry(f.file, f.name)),
  ];
}

let reading: Promise<void> | null = null;

/** Vuelve a leerlo todo. Dos peticiones a la vez son una. */
export function refreshLibraryIndex(): Promise<void> {
  reading ??= readAll()
    .then((entries) => useLibraryIndex.setState({ rings: soundRings(entries) }))
    .finally(() => {
      reading = null;
    });
  return reading;
}

/** Sonidos por los que ya se releyó y siguen sin aparecer: no se insiste. */
const missing = new Set<string>();

/**
 * Un sonido que acaba de entrar en un canal y no está en la lista: es de una
 * carpeta que se añadió después. Se relee una vez por sonido.
 */
export function ensureIndexed(soundId: string): void {
  if (useLibraryIndex.getState().rings.has(soundId) || missing.has(soundId)) return;
  missing.add(soundId);
  void refreshLibraryIndex();
}

onPacksChanged(() => {
  missing.clear();
  void refreshLibraryIndex();
});
