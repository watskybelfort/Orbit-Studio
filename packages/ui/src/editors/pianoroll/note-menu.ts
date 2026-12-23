/**
 * El menú de las notas del Piano Roll (MEN-23), como datos: la tecla de menú,
 * Mayús+clic derecho, «Más» en la cápsula y «Todo el patrón» en la barra. El clic
 * derecho a secas sigue borrando.
 */

import { tr, type Note } from '@orbit/core';
import { tidy } from '../../kit/overlay/entries';
import type { MenuItem } from '../../shell/menu-model';
import type { RollKey } from './roll-keys';

/** «3 notas». */
export const noteCount = (n: number): string => tr(`${n} ${n === 1 ? 'nota' : 'notas'}`, `${n} ${n === 1 ? 'note' : 'notes'}`);

export interface NoteMenuFacts {
  /** Las notas sobre las que caerá: las elegidas o, sin ninguna, todas. */
  notes: readonly Note[];
  /** Hay notas elegidas. */
  picked: boolean;
  /** Los acordes que hay, y el elegido en la barra. En una batería no hay. */
  chords: readonly { label: string; index: number }[];
  chord: number;
  /** La rejilla tiene un paso al que cuantizar. */
  canQuantize: boolean;
}

export interface NoteMenuDo {
  run: (key: RollKey) => void;
  chord: (index: number) => void;
  duplicate: () => void;
  remove: () => void;
}

/** Hay dos notas que empiezan a la vez. */
export const hasChords = (notes: readonly Note[]): boolean => new Set(notes.map((n) => n.start.toFixed(6))).size < notes.length;

export function noteMenu({ notes, picked, chords, chord, canQuantize }: NoteMenuFacts, act: NoteMenuDo): MenuItem[] {
  if (notes.length === 0) return [];
  const line: MenuItem = { label: '', separator: true };
  const item = (key: RollKey, label: string, shortcut: string): MenuItem => ({ label, shortcut, action: () => act.run(key) });
  const items: MenuItem[] = [{ label: picked ? noteCount(notes.length) : tr(`Todo el patrón · ${noteCount(notes.length)}`, `Whole pattern · ${noteCount(notes.length)}`), heading: true }];
  if (chords.length > 0) items.push({
    label: tr('Acorde', 'Chord'),
    submenu: chords.map((c) => ({ label: c.label, ...(c.index === chord ? { shortcut: 'Alt+C' } : null), action: () => act.chord(c.index) })),
  });
  items.push(item('arp', tr('Arpegiador…', 'Arpeggiator…'), 'Alt+A'));
  if (hasChords(notes)) items.push(item('strum', 'Strum…', 'Alt+S'));
  items.push(line, item('chop', tr('Trocear…', 'Chop…'), 'Alt+U'));
  if (notes.some((n) => !n.slide)) items.push(item('repeat', tr('Redoble…', 'Roll…'), 'Shift+Alt+U'));
  if (picked) items.push({ ...item('slide', 'Slide', 'S'), checked: notes.every((n) => n.slide) });
  items.push(line);
  if (canQuantize) items.push(item('quantize', tr('Cuantizar', 'Quantize'), 'Ctrl+Q'));
  items.push(
    item('humanize', tr('Humanizar', 'Humanize'), 'Alt+R'),
    item('legato', 'Legato', 'Ctrl+L'),
    item('glue', tr('Pegar las seguidas', 'Glue adjacent'), 'Ctrl+G'),
    item('flam', 'Flam', 'Alt+F'),
    line,
    item('octave-up', tr('Subir una octava', 'Octave up'), 'Ctrl+Shift+↑'),
    item('octave-down', tr('Bajar una octava', 'Octave down'), 'Ctrl+Shift+↓'),
  );
  if (picked) items.push(
    line,
    { label: tr('Duplicar', 'Duplicate'), shortcut: 'Ctrl+B', action: act.duplicate },
    { label: tr('Borrar', 'Delete'), shortcut: tr('Supr', 'Del'), danger: true, action: act.remove },
  );
  return tidy(items);
}
