/**
 * C-26 (crítico externo): la paleta (Ctrl+K) no encontraba las acciones de
 * los editores —«808» o «slide» no daban la acción Slide—. Piano Roll y
 * Playlist registran sus acciones para cuando están delante.
 */

import { describe, expect, it, vi } from 'vitest';
import { pianoRollPaletteCommands, type PianoRollPaletteActions } from '../src/editors/pianoroll/palette-actions';
import { playlistPaletteCommands, type PlaylistPaletteActions } from '../src/editors/playlist/palette-actions';
import { readSource } from './read-source';

function prActs(): PianoRollPaletteActions {
  return {
    toggleSlide: vi.fn(), quantize: vi.fn(), transpose: vi.fn(), toggleLanes: vi.fn(), chop: vi.fn(),
    strum: vi.fn(), humanize: vi.fn(), arpeggiate: vi.fn(), riff: vi.fn(), duplicate: vi.fn(), selectAll: vi.fn(),
  };
}

describe('Piano Roll', () => {
  it('con selección sale Slide, y se encuentra por «808»', () => {
    const cmds = pianoRollPaletteCommands({ hasSelection: true, lanesAvailable: false, lanesShown: false }, prActs());
    const slide = cmds.find((c) => c.id === 'pianoroll.slide')!;
    expect(slide.keywords).toContain('808');
  });

  it('sin selección no ofrece lo que no tendría sobre qué actuar', () => {
    const ids = pianoRollPaletteCommands({ hasSelection: false, lanesAvailable: false, lanesShown: false }, prActs()).map((c) => c.id);
    expect(ids).not.toContain('pianoroll.slide');
    expect(ids).toContain('pianoroll.quantize');
    expect(ids).not.toContain('pianoroll.lanes');
  });

  it('carriles/teclado solo en canales de batería, y el título dice a qué cambia', () => {
    const shown = pianoRollPaletteCommands({ hasSelection: false, lanesAvailable: true, lanesShown: true }, prActs());
    const hidden = pianoRollPaletteCommands({ hasSelection: false, lanesAvailable: true, lanesShown: false }, prActs());
    expect(shown.find((c) => c.id === 'pianoroll.lanes')!.title).not.toBe(hidden.find((c) => c.id === 'pianoroll.lanes')!.title);
  });

  it('las octavas llaman a transpose con ±12', () => {
    const a = prActs();
    const cmds = pianoRollPaletteCommands({ hasSelection: false, lanesAvailable: false, lanesShown: false }, a);
    cmds.find((c) => c.id === 'pianoroll.octave-up')!.run();
    cmds.find((c) => c.id === 'pianoroll.octave-down')!.run();
    expect(a.transpose).toHaveBeenNthCalledWith(1, 12);
    expect(a.transpose).toHaveBeenNthCalledWith(2, -12);
  });
});

describe('Playlist', () => {
  const acts = (): PlaylistPaletteActions => ({
    split: vi.fn(), duplicate: vi.fn(), toggleMute: vi.fn(), remove: vi.fn(), selectAll: vi.fn(), clearSelection: vi.fn(),
  });

  it('Dividir y Duplicar solo con clips seleccionados', () => {
    expect(playlistPaletteCommands(0, acts()).map((c) => c.id)).toEqual(['playlist.select-all']);
    const ids = playlistPaletteCommands(2, acts()).map((c) => c.id);
    expect(ids).toContain('playlist.split');
    expect(ids).toContain('playlist.duplicate');
  });
});

describe('los editores se registran con su id de ventana', () => {
  it('Piano Roll y Playlist', () => {
    expect(readSource('editors/pianoroll/PianoRoll.tsx')).toContain("registerEditorPaletteProvider('pianoRoll', () => paletteRef.current())");
    expect(readSource('editors/playlist/Playlist.tsx')).toContain("registerEditorPaletteProvider('playlist', () => paletteRef.current())");
  });
});
