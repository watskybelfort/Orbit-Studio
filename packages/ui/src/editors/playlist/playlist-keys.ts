/** Las teclas de la Playlist (`hooks/editor-keys.ts`). La S y la M son también notas del piano del PC. */

import type { KeyBindings } from '../../hooks/editor-keys';

export type PlaylistKey = 'split' | 'mute' | 'all' | 'duplicate' | 'menu';

export const PLAYLIST_KEYS: KeyBindings<PlaylistKey> = {
  KeyS: 'split',
  KeyM: 'mute',
  'ctrl+KeyA': 'all',
  'ctrl+KeyB': 'duplicate',
  ContextMenu: 'menu',
  'shift+F10': 'menu',
};
