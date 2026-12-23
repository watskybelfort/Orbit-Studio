/**
 * C-26 (crítico externo): la paleta (Ctrl+K) no encontraba las acciones de
 * los editores —«808» o «slide» no daban la acción Slide—. Piano Roll y
 * Playlist registran sus acciones para cuando están delante.
 */

import { describe, expect, it, vi } from 'vitest';
import { pianoRollPaletteCommands, SLIDE_NEEDS_SELECTION, type PianoRollPaletteActions } from '../src/editors/pianoroll/palette-actions';
import { backgroundEditorCommands, type PaletteCommand } from '../src/palette/registry';
import { closedEditorFallbacks } from '../src/palette/editor-fallbacks';
import { playlistPaletteCommands, type PlaylistPaletteActions } from '../src/editors/playlist/palette-actions';
import { SHORTCUTS } from '../src/shell/shortcuts-catalog';
import { readSource } from './read-source';

function prActs(): PianoRollPaletteActions {
  return {
    toggleSlide: vi.fn(), quantize: vi.fn(), transpose: vi.fn(), toggleLanes: vi.fn(), chop: vi.fn(), repeat: vi.fn(),
    strum: vi.fn(), humanize: vi.fn(), arpeggiate: vi.fn(), riff: vi.fn(), duplicate: vi.fn(), selectAll: vi.fn(),
    legato: vi.fn(), glue: vi.fn(), flam: vi.fn(), rotate: vi.fn(),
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
    expect(ids).not.toContain('pianoroll.duplicate');
    expect(ids).toContain('pianoroll.quantize');
    expect(ids).not.toContain('pianoroll.lanes');
  });

  it('sin selección, buscar «slide» sí da algo: dice que hay que seleccionar (ronda 2)', () => {
    const a = prActs();
    const notify = vi.fn();
    const cmds = pianoRollPaletteCommands({ hasSelection: false, lanesAvailable: false, lanesShown: false }, a, notify);
    const slide = cmds.find((c) => c.id === 'pianoroll.slide')!;
    expect(slide.searchOnly).toBe(true);
    expect(slide.keywords).toContain('808');
    slide.run();
    expect(a.toggleSlide).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(SLIDE_NEEDS_SELECTION());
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

  it('girar va a un lado y al otro, y el atajo que dice cada orden es el que tiene', () => {
    const a = prActs();
    const cmds = pianoRollPaletteCommands({ hasSelection: true, lanesAvailable: false, lanesShown: false }, a);
    cmds.find((c) => c.id === 'pianoroll.rotate-left')!.run();
    cmds.find((c) => c.id === 'pianoroll.rotate-right')!.run();
    expect(a.rotate).toHaveBeenNthCalledWith(1, -1);
    expect(a.rotate).toHaveBeenNthCalledWith(2, 1);
    const keys = new Set(SHORTCUTS.flatMap((g) => g.rows.flatMap((r) => r.keys.split(' · '))));
    expect(cmds.flatMap((c) => c.shortcut ?? []).filter((k) => !keys.has(k))).toEqual([]);
  });
});

describe('Playlist', () => {
  const acts = (): PlaylistPaletteActions => ({
    split: vi.fn(), duplicate: vi.fn(), toggleMute: vi.fn(), unique: vi.fn(), remove: vi.fn(), selectAll: vi.fn(), clearSelection: vi.fn(),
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

describe('editores tapados o cerrados (crítico ronda 2, C-26)', () => {
  const cmd = (id: string, run = vi.fn()): PaletteCommand => ({ id, title: id, group: 'g', run });

  it('las acciones de un editor abierto pero tapado salen al buscar y lo traen al frente', () => {
    const slideRun = vi.fn();
    const providers = new Map([
      ['pianoRoll', () => [cmd('pianoroll.slide', slideRun)]],
      ['playlist', () => [cmd('playlist.split')]],
    ]);
    const windows = { pianoRoll: { open: true, z: 3 }, playlist: { open: true, z: 9 } };
    const focus = vi.fn();
    const out = backgroundEditorCommands(windows, providers, 'playlist', focus);
    expect(out.map((c) => c.id)).toEqual(['pianoroll.slide']);
    expect(out[0]!.searchOnly).toBe(true);
    out[0]!.run();
    expect(focus).toHaveBeenCalledWith('pianoRoll');
    expect(slideRun).toHaveBeenCalledOnce();
  });

  it('un editor cerrado no aporta comandos tapados', () => {
    const providers = new Map([['pianoRoll', () => [cmd('pianoroll.slide')]]]);
    expect(backgroundEditorCommands({ pianoRoll: { open: false, z: 3 } }, providers, null, vi.fn())).toEqual([]);
  });

  it('con el Piano Roll cerrado, «slide» lo abre y explica el paso', () => {
    const act = { openPianoRoll: vi.fn(), notify: vi.fn() };
    const out = closedEditorFallbacks(false, act);
    expect(out[0]!.keywords).toContain('slide');
    out[0]!.run();
    expect(act.openPianoRoll).toHaveBeenCalledOnce();
    expect(act.notify).toHaveBeenCalledWith(SLIDE_NEEDS_SELECTION());
    expect(closedEditorFallbacks(true, act)).toEqual([]);
  });
});
