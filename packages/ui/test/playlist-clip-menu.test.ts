/**
 * El menú del clip de audio de la Playlist: «Usar esta toma» sin clic central
 * ni pistas de 52 px, y los flujos de afinar y cuadrar sobre ESE clip. Las
 * entradas son datos (`clip-actions.ts`); el gesto, leyendo el fuente.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Clip } from '@orbit/core';
import { clipMenuItems, clipMenuTitle, type ClipMenuContext } from '../src/editors/playlist/clip-actions';
import { readSource } from './read-source';

const clip = (extra: Partial<Clip> = {}): Clip => ({
  id: 'c1', kind: 'audio', playlistTrackId: 't', start: 0, length: 8, muted: false, sampleId: 's', ...extra,
});

function ctx(extra: Partial<ClipMenuContext> = {}): ClipMenuContext {
  return { clip: clip(), lanes: 1, name: 'Toma 14.03', keyLabel: null, audioEditorName: 'Editor de audio', ...extra };
}

function acts() {
  return {
    useTake: vi.fn(), tuneToSong: vi.fn(), matchToProject: vi.fn(), adoptTempo: vi.fn(),
    openEditor: vi.fn(), toggleMute: vi.fn(),
  };
}

const labels = (items: { label: string; separator?: boolean }[]) => items.filter((i) => !i.separator).map((i) => i.label);

describe('menú del clip de audio', () => {
  it('sin comping: afinar, cuadrar, adoptar tempo, abrir y silenciar (sin «Usar esta toma»)', () => {
    expect(labels(clipMenuItems(ctx(), acts()))).toEqual([
      'Afinar al tema…', 'Cuadrar al proyecto', 'Usar su tempo para el proyecto', 'Abrir en el Editor de audio', 'Silenciar el clip',
    ]);
    expect(clipMenuTitle(ctx())).toBe('Toma 14.03');
  });

  it('en un carril callado, «Usar esta toma» es la primera; en el que suena, no sale', () => {
    const muted = clipMenuItems(ctx({ lanes: 3, clip: clip({ lane: 1, muted: true }) }), acts());
    expect(muted[0]!.label).toBe('Usar esta toma');
    expect(clipMenuTitle(ctx({ lanes: 3, clip: clip({ lane: 1, muted: true }) }))).toBe('Toma 2 de 3 · Callada — Toma 14.03');
    const sounding = clipMenuItems(ctx({ lanes: 3, clip: clip({ lane: 2 }) }), acts());
    expect(labels(sounding)).not.toContain('Usar esta toma');
    expect(sounding[0]!.separator).toBeUndefined();
    expect(clipMenuTitle(ctx({ lanes: 3, clip: clip({ lane: 2 }) }))).toBe('Toma 3 de 3 · Sonando — Toma 14.03');
  });

  it('cada entrada llama a su flujo', () => {
    const a = acts();
    const items = clipMenuItems(ctx({ lanes: 2, clip: clip({ lane: 1, muted: true }) }), a);
    for (const item of items) item.action?.();
    for (const fn of Object.values(a)) expect(fn).toHaveBeenCalledTimes(1);
  });

  it('el tooltip de afinar nombra la tonalidad del tema si la hay', () => {
    const items = clipMenuItems(ctx({ keyLabel: 'La menor natural' }), acts());
    expect(items.find((i) => i.label === 'Afinar al tema…')!.title).toContain('La menor natural');
  });

  it('un clip que no es audio no tiene este menú', () => {
    expect(clipMenuItems(ctx({ clip: clip({ kind: 'pattern' }) }), acts())).toEqual([]);
  });
});

describe('Playlist.tsx: cómo se llega al menú y a qué llama', () => {
  const src = readSource('editors/playlist/Playlist.tsx');

  it('Shift+clic derecho abre el menú; el clic derecho a secas sigue borrando', () => {
    expect(src).toMatch(/if \(e\.button === 2 && e\.shiftKey && hit\?\.clip\.kind === 'audio'\) \{\s*setClipMenu\(/);
    expect(src.indexOf("e.button === 2 && e.shiftKey")).toBeLessThan(src.indexOf("drag.current = { mode: 'erase', ids, x, y };"));
  });

  it('los flujos se llaman con el id del clip (los nombres acordados con H e I)', () => {
    expect(src).toContain('tuneToSong: () => openTuneToSong(menuClip.id)');
    expect(src).toContain('matchToProject: () => void matchClipToProject(menuClip.id)');
    expect(src).toContain('adoptTempo: () => void adoptTempoFromClip(menuClip.id)');
  });

  it('«Usar esta toma» va por el bus con chooseTakePatches, igual que el menú de la cabecera', () => {
    expect(src).toMatch(/useTake: \(\) => \{\s*const patches = chooseTakePatches\(trackClips, menuClip\.id\)/);
  });
});
