/**
 * Herramientas de un editor CERRADO en la paleta (Ctrl+K).
 *
 * Las acciones de un editor las registra el propio editor al montarse
 * (`registerEditorPaletteProvider`), así que con el Piano Roll cerrado buscar
 * «slide» no daba nada (crítico ronda 2, C-26). Esta entrada, que solo sale
 * buscando, abre el Piano Roll y dice cómo se pone el slide: ahí, con las
 * notas seleccionadas, la paleta ya ofrece la acción de verdad.
 *
 * Puro: `test/editor-palette-actions.test.ts`.
 */

import { tr } from '@orbit/core';
import { SLIDE_NEEDS_SELECTION } from '../editors/pianoroll/palette-actions';
import type { PaletteCommand } from './registry';

export interface ClosedEditorActions {
  openPianoRoll(): void;
  notify(text: string): void;
}

export function closedEditorFallbacks(pianoRollMounted: boolean, act: ClosedEditorActions): PaletteCommand[] {
  if (pianoRollMounted) return [];
  return [
    {
      id: 'pianoroll.slide-open',
      title: tr('Slide (glide del 808): abrir el Piano Roll', 'Slide (808 glide): open the Piano Roll'),
      group: 'Piano Roll',
      keywords: '808 glide portamento deslizar slide',
      searchOnly: true,
      run: () => {
        act.openPianoRoll();
        act.notify(SLIDE_NEEDS_SELECTION());
      },
    },
  ];
}
