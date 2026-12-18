/**
 * Acciones del Piano Roll en la paleta (Ctrl+K) cuando está DELANTE (C-26:
 * buscar «808» o «slide» no encontraba la acción Slide). Pura: recibe lo que
 * hay que llamar y el estado que decide qué sale; `PianoRoll.tsx` la registra
 * con `registerEditorPaletteProvider('pianoRoll', …)`.
 */

import { tr } from '@orbit/core';
import type { PaletteCommand } from '../../palette/registry';

export interface PianoRollPaletteState {
  /** ¿Hay notas seleccionadas? (Slide y Duplicar las piden). */
  hasSelection: boolean;
  /** ¿El canal admite carriles de batería? Y si se ven ahora. */
  lanesAvailable: boolean;
  lanesShown: boolean;
}

export interface PianoRollPaletteActions {
  toggleSlide(): void;
  quantize(): void;
  transpose(semis: number): void;
  toggleLanes(): void;
  chop(): void;
  strum(): void;
  humanize(): void;
  arpeggiate(): void;
  riff(): void;
  duplicate(): void;
  selectAll(): void;
}

export function pianoRollPaletteCommands(
  state: PianoRollPaletteState,
  act: PianoRollPaletteActions,
): PaletteCommand[] {
  const group = 'Piano Roll';
  const cmds: PaletteCommand[] = [];
  if (state.hasSelection) {
    cmds.push({
      id: 'pianoroll.slide',
      title: tr('Slide en la selección (glide del 808)', 'Slide on the selection (808 glide)'),
      group,
      keywords: '808 glide portamento deslizar',
      run: act.toggleSlide,
    });
    cmds.push({
      id: 'pianoroll.duplicate',
      title: tr('Duplicar notas seleccionadas', 'Duplicate selected notes'),
      group,
      shortcut: 'Ctrl+B',
      run: act.duplicate,
    });
  }
  cmds.push(
    {
      id: 'pianoroll.quantize',
      title: tr('Cuantizar notas', 'Quantize notes'),
      group,
      shortcut: 'Ctrl+Q',
      keywords: tr('rejilla ajustar', 'grid snap'),
      run: act.quantize,
    },
    {
      id: 'pianoroll.octave-up',
      title: tr('Subir una octava', 'Octave up'),
      group,
      shortcut: 'Ctrl+Shift+↑',
      keywords: tr('transponer 8va', 'transpose 8va'),
      run: () => act.transpose(12),
    },
    {
      id: 'pianoroll.octave-down',
      title: tr('Bajar una octava', 'Octave down'),
      group,
      shortcut: 'Ctrl+Shift+↓',
      keywords: tr('transponer 8va', 'transpose 8va'),
      run: () => act.transpose(-12),
    },
    { id: 'pianoroll.chop', title: tr('Trocear a la rejilla', 'Chop to the grid'), group, shortcut: 'Alt+U', run: act.chop },
    { id: 'pianoroll.strum', title: 'Strum', group, shortcut: 'Alt+S', keywords: tr('rasgueo acorde', 'chord'), run: act.strum },
    { id: 'pianoroll.humanize', title: tr('Humanizar', 'Humanize'), group, shortcut: 'Alt+R', run: act.humanize },
    { id: 'pianoroll.arp', title: tr('Arpegiar', 'Arpeggiate'), group, shortcut: 'Alt+A', keywords: 'arp', run: act.arpeggiate },
    { id: 'pianoroll.riff', title: tr('Máquina de riffs', 'Riff machine'), group, shortcut: 'Alt+G', keywords: 'riff motivo melodía', run: act.riff },
    { id: 'pianoroll.select-all', title: tr('Seleccionar todas las notas', 'Select all notes'), group, shortcut: 'Ctrl+A', run: act.selectAll },
  );
  if (state.lanesAvailable) {
    cmds.push({
      id: 'pianoroll.lanes',
      title: state.lanesShown
        ? tr('Ver el teclado entero (sin carriles)', 'Show the full keyboard (no lanes)')
        : tr('Ver carriles de batería', 'Show drum lanes'),
      group,
      keywords: tr('batería drums piezas carriles teclado', 'drums pieces lanes keyboard'),
      run: act.toggleLanes,
    });
  }
  return cmds;
}
