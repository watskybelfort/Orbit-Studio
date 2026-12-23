/**
 * De qué género es el tema (V24-06). El Autotune que se pone solo, «Grabar con
 * Autotune» y «Master a −14 LUFS» lo adivinaban por el tempo: un boom bap a 92
 * recibía el Autotune de reggaetón veinte veces de veinte.
 */

import { mixGenreOf, type MixGenre } from '@orbit/claude-bridge';
import { songGenre, type ComposerGenre } from '@orbit/sound-library';
import { store } from './app';
import { useLastBeat } from './last-beat';

export function currentGenre(): ComposerGenre | null {
  return songGenre(store.project, useLastBeat.getState().beat);
}

/** Con qué perfil se tratan la voz y el master: el de su género o, sin saberlo, el que diga el tempo. */
export function currentMixGenre(): MixGenre {
  return mixGenreOf(currentGenre(), store.project.tempo);
}
