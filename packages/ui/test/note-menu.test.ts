/** El menú de las notas: lo que no se puede hacer no sale (MEN-23). */
import { describe, expect, it, vi } from 'vitest';
import type { Note } from '@orbit/core';
import { hasChords, noteMenu, type NoteMenuFacts } from '../src/editors/pianoroll/note-menu';

const note = (id: string, start: number, extra: Partial<Note> = {}): Note => ({ id, start, duration: 1, key: 60, velocity: 0.8, pan: 0, slide: false, ...extra });
const act = { run: vi.fn(), chord: vi.fn(), duplicate: vi.fn(), remove: vi.fn() };
const menu = (facts: Partial<NoteMenuFacts>) =>
  noteMenu({ notes: [note('a', 0)], picked: true, chords: [{ label: 'Menor', index: 2 }], chord: 2, canQuantize: true, ...facts }, act);
const labels = (facts: Partial<NoteMenuFacts>) => menu(facts).filter((i) => !i.separator).map((i) => i.label);

describe('menú de las notas', () => {
  it('una nota elegida: acorde, arpegiador, trocear, redoble, cuantizar, humanizar y borrar; strum no, que no hay acorde', () => {
    const got = labels({});
    expect(got[0]).toBe('1 nota');
    for (const label of ['Acorde', 'Arpegiador…', 'Trocear…', 'Redoble…', 'Slide', 'Cuantizar', 'Humanizar', 'Borrar']) expect(got).toContain(label);
    expect(got).not.toContain('Strum…');
    expect(labels({ notes: [note('a', 0), note('b', 0, { key: 64 })] })).toContain('Strum…');
  });

  it('sin nada elegido habla de todo el patrón y no ofrece borrarlo ni duplicarlo', () => {
    const got = labels({ picked: false, notes: [note('a', 0), note('b', 1)] });
    expect(got[0]).toBe('Todo el patrón · 2 notas');
    for (const label of ['Borrar', 'Duplicar', 'Slide']) expect(got).not.toContain(label);
  });

  it('en una batería no hay acordes; sin rejilla no se cuantiza; un slide no lleva redoble', () => {
    expect(labels({ chords: [] })).not.toContain('Acorde');
    expect(labels({ canQuantize: false })).not.toContain('Cuantizar');
    const slides = menu({ notes: [note('a', 0, { slide: true })] });
    expect(slides.some((i) => i.label === 'Redoble…')).toBe(false);
    expect(slides.find((i) => i.label === 'Slide')!.checked).toBe(true);
  });

  it('el acorde se elige ahí mismo', () => {
    menu({}).find((i) => i.label === 'Acorde')!.submenu![0]!.action!();
    expect(act.chord).toHaveBeenCalledWith(2);
  });

  it('sin notas no hay menú', () => {
    expect(menu({ notes: [] })).toEqual([]);
  });

  it('dos notas seguidas no son un acorde', () => {
    expect(hasChords([note('a', 0), note('b', 1)])).toBe(false);
  });
});
