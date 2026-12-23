/** Las teclas propias de la Playlist: qué hace cada una, y que se puedan aprender. */

import { describe, expect, it } from 'vitest';
import { keyCombo } from '../src/hooks/editor-keys';
import { PLAYLIST_KEYS } from '../src/editors/playlist/playlist-keys';
import { missingFromCatalog } from './key-catalog';
import { readSource } from './read-source';

const press = (code: string, ...mods: ('ctrl' | 'shift' | 'alt')[]) =>
  PLAYLIST_KEYS[
    keyCombo({ code, ctrlKey: mods.includes('ctrl'), shiftKey: mods.includes('shift'), altKey: mods.includes('alt'), metaKey: false })
  ];

describe('teclas de la Playlist', () => {
  it('S divide y M silencia; con Ctrl son de otro', () => {
    expect(press('KeyS')).toBe('split');
    expect(press('KeyM')).toBe('mute');
    expect(press('KeyS', 'ctrl')).toBeUndefined();
    expect(press('KeyS', 'alt')).toBeUndefined();
    expect(press('KeyM', 'shift')).toBeUndefined();
  });

  it('Ctrl+A elige todo y Ctrl+B duplica', () => {
    expect(press('KeyA', 'ctrl')).toBe('all');
    expect(press('KeyB', 'ctrl')).toBe('duplicate');
  });

  it('todas salen en la lista de atajos', () => {
    expect(missingFromCatalog(PLAYLIST_KEYS, 'Playlist')).toEqual([]);
  });

  it('ninguna se escucha además con un oyente normal: ahí el piano del PC ya la habría tocado', () => {
    expect(readSource('editors/playlist/Playlist.tsx')).not.toMatch(/e\.code === 'Key[A-Z]'/);
  });
});
