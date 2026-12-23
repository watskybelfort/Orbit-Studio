/**
 * Acciones de la Playlist en la paleta (Ctrl+K) cuando está DELANTE (C-26).
 * Pura; `Playlist.tsx` la registra con `registerEditorPaletteProvider`.
 */

import { tr } from '@orbit/core';
import type { PaletteCommand } from '../../palette/registry';

export interface PlaylistPaletteActions {
  split(): void;
  duplicate(): void;
  toggleMute(): void;
  unique(): void;
  remove(): void;
  selectAll(): void;
  clearSelection(): void;
}

export function playlistPaletteCommands(selectionCount: number, act: PlaylistPaletteActions): PaletteCommand[] {
  const group = 'Playlist';
  const cmds: PaletteCommand[] = [];
  if (selectionCount > 0) {
    cmds.push(
      {
        id: 'playlist.split',
        title: tr('Dividir los clips seleccionados en el cursor', 'Split the selected clips at the playhead'),
        group,
        shortcut: 'S',
        keywords: tr('cortar partir', 'cut slice'),
        run: act.split,
      },
      { id: 'playlist.duplicate', title: tr('Duplicar clips seleccionados', 'Duplicate selected clips'), group, shortcut: 'Ctrl+B', run: act.duplicate },
      {
        id: 'playlist.mute',
        title: tr('Silenciar o activar clips seleccionados', 'Mute or unmute selected clips'),
        group,
        shortcut: 'M',
        keywords: 'mute',
        run: act.toggleMute,
      },
      {
        id: 'playlist.unique',
        title: tr('Hacer únicos los clips seleccionados', 'Make the selected clips unique'),
        group,
        shortcut: 'Ctrl+Shift+V',
        keywords: tr('separar copia variación patrón', 'make unique split copy variation pattern'),
        run: act.unique,
      },
      { id: 'playlist.delete', title: tr('Borrar clips seleccionados', 'Delete selected clips'), group, shortcut: 'Supr', run: act.remove },
      { id: 'playlist.deselect', title: tr('Soltar la selección de clips', 'Clear the clip selection'), group, shortcut: 'Esc', run: act.clearSelection },
    );
  }
  cmds.push({ id: 'playlist.select-all', title: tr('Seleccionar todos los clips', 'Select all clips'), group, shortcut: 'Ctrl+A', run: act.selectAll });
  return cmds;
}
