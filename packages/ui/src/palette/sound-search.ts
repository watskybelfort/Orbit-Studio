/**
 * Los sonidos de la librería como comandos de la paleta (crítico C-26:
 * escribir «808» en Ctrl+K no encontraba ninguno de los doce 808 de fábrica).
 *
 * Cada sonido es un comando `searchOnly` —con la paleta vacía no sale: son
 * cientos— cuyo título lleva su nombre (para que «808» case por frase) y
 * cuyas palabras clave son su categoría, subcategoría, tags, nota y BPM. Un
 * one-shot se carga en el Channel Rack; un loop va a la Playlist, igual que
 * con doble clic en el Browser.
 *
 * Puro: quien llama pone cómo se carga (`load`) y si es un loop.
 */

import { tr } from '@orbit/core';
import type { SoundEntry } from '@orbit/sound-library';
import type { PaletteCommand } from './registry';

export interface SoundCommandDeps {
  /** Nombre visible del Channel Rack y de la Playlist (los del catálogo de ventanas). */
  rackName: string;
  playlistName: string;
  /** Etiqueta legible de cada categoría. */
  categoryLabel: (category: SoundEntry['category']) => string;
  isLoop: (entry: SoundEntry) => boolean;
  load: (entry: SoundEntry) => void;
}

/** Los comandos de unos sonidos, en el orden en que vienen. */
export function soundPaletteCommands(entries: readonly SoundEntry[], deps: SoundCommandDeps): PaletteCommand[] {
  const group = tr('Sonidos', 'Sounds');
  return entries.map((entry) => {
    const loop = deps.isLoop(entry);
    const keywords = [
      deps.categoryLabel(entry.category),
      entry.category,
      entry.subcategory ?? '',
      ...entry.tags,
      entry.keyRoot ?? '',
      entry.bpm !== undefined ? `${entry.bpm} bpm` : '',
      loop ? 'loop' : 'one-shot sample',
    ]
      .filter(Boolean)
      .join(' ');
    return {
      id: `sonido.${entry.id}`,
      title: loop
        ? tr(`«${entry.name}» a la ${deps.playlistName}`, `“${entry.name}” to the ${deps.playlistName}`)
        : tr(`Cargar «${entry.name}» en el ${deps.rackName}`, `Load “${entry.name}” into the ${deps.rackName}`),
      group,
      keywords,
      searchOnly: true,
      run: () => deps.load(entry),
    };
  });
}
