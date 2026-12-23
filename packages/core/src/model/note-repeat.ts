/**
 * Redobles (PRO-05): una nota que da varios golpes en lo que dura.
 *
 * El redoble vive DENTRO de la nota (`Note.repeat`) y se abre en golpes sueltos
 * al compilar y al exportar el .mid: el motor no sabe que existe. Ocupa lo que
 * dura la nota, así que estirarla lo estira: tres golpes en dos pasos es el
 * tresillo de semicorchea.
 *
 * Una sala o una app con la v3.24 aceptan la nota y la conservan, pero rechazan
 * un `patchNotes` con este campo: por eso cambiarlo es quitar la nota y ponerla
 * otra vez en su sitio, con el mismo id (`repeatCommands`).
 */

import type { Command } from '../commands';
import type { Id, Note, NoteRepeat } from './types';

/** Los golpes que da la rueda. Con 6 y 8 en un paso, a 140 BPM ya zumba: van los últimos. */
export const REPEAT_HITS = [1, 2, 3, 4, 6, 8] as const;
export const MAX_REPEAT_HITS = 32;
/** Lo más que sube o baja el tono de punta a punta, en semitonos. */
export const MAX_REPEAT_PITCH = 24;

const EPS = 1e-6;
const MIN_VELOCITY = 0.05;

/** El redoble que de verdad suena en esta nota, o `null`: un slide desliza, no redobla. */
export function repeatOf(note: Pick<Note, 'repeat' | 'slide'>): Required<NoteRepeat> | null {
  const r = note.repeat;
  if (!r || note.slide || !Number.isFinite(r.hits)) return null;
  const hits = Math.min(MAX_REPEAT_HITS, Math.round(r.hits));
  if (hits < 2) return null;
  const within = (v: number | undefined, max: number) => (v !== undefined && Number.isFinite(v) ? Math.min(max, Math.max(-max, v)) : 0);
  return { hits, ramp: within(r.ramp, 1), pitch: within(r.pitch, MAX_REPEAT_PITCH) };
}

/** Los golpes de la rueda siguientes a `hits`, hacia arriba o hacia abajo. */
export function nextRepeatHits(hits: number, dir: 1 | -1): number {
  const list: readonly number[] = REPEAT_HITS;
  return dir > 0 ? (list.find((n) => n > hits) ?? Math.max(hits, list[list.length - 1]!)) : Math.max(1, ...list.filter((n) => n < hits));
}

/**
 * Los golpes de un redoble, como notas sueltas y seguidas.
 *
 * El siguiente golpe escrito de la misma tecla manda: lo que caería encima o
 * detrás de él no suena, o dos golpes en el mismo sitio saldrían al doble.
 * `shift` es cuánto mueve el swing cada nota: el redoble arranca donde suena la
 * suya y sus golpes van a distancias iguales desde ahí.
 */
export function repeatHits(note: Note, around: readonly Note[], shift: (n: Note) => number = () => 0): Note[] {
  const r = repeatOf(note);
  if (!r) return [note];
  const { repeat: _, ...hit } = note;
  const gap = note.duration / r.hits;
  const mine = shift(note);
  let end = Infinity;
  for (const n of around) {
    if (n.key === note.key && n.start > note.start + EPS) end = Math.min(end, n.start + shift(n) - mine);
  }
  const out: Note[] = [];
  for (let i = 0; i < r.hits; i++) {
    const start = note.start + i * gap;
    if (i > 0 && start >= end - EPS) break;
    const along = i / (r.hits - 1);
    const fall = Math.abs(r.ramp) * (r.ramp > 0 ? 1 - along : along);
    out.push({
      ...hit,
      start,
      duration: Math.min(gap, Math.max(EPS, end - start)),
      key: Math.min(127, Math.max(0, Math.round(note.key + r.pitch * along))),
      velocity: fall === 0 ? note.velocity : Math.max(Math.min(MIN_VELOCITY, note.velocity), note.velocity * (1 - fall)),
    });
  }
  return out;
}

/** Lo que cambia de un redoble: sus golpes, lo que ocupa (en beats), la fuerza y el tono. */
export interface RepeatChange extends Partial<NoteRepeat> {
  duration?: number;
}

/** La nota con ese redoble. Un golpe es una nota normal: el campo desaparece. */
export function withRepeat(note: Note, change: RepeatChange): Note {
  const { duration = note.duration, ...rest } = change;
  const { repeat, ...plain } = note;
  const next: NoteRepeat = { hits: 1, ...repeat, ...rest };
  if (next.hits < 2) return { ...plain, duration };
  return {
    ...plain,
    duration,
    repeat: { hits: next.hits, ...(next.ramp ? { ramp: next.ramp } : {}), ...(next.pitch ? { pitch: next.pitch } : {}) },
  };
}

export function sameRepeat(a: NoteRepeat | undefined, b: NoteRepeat | undefined): boolean {
  return a === b || (a?.hits === b?.hits && (a?.ramp ?? 0) === (b?.ramp ?? 0) && (a?.pitch ?? 0) === (b?.pitch ?? 0));
}

/**
 * Las órdenes que dejan esas notas como `edit` diga, cada una en su sitio de la
 * lista (el orden desempata lo que suena a la vez). `notes` es la lista ENTERA
 * del canal. Repetidas con un `mergeKey`, se deshacen de una vez: siempre quitan
 * y ponen los mismos ids.
 */
export function repeatCommands(patternId: Id, channelId: Id, notes: readonly Note[], ids: ReadonlySet<Id>, edit: (n: Note) => Note): Command[] {
  const at: number[] = [];
  const next: Note[] = [];
  let changed = false;
  notes.forEach((n, i) => {
    if (!ids.has(n.id)) return;
    const after = edit(n);
    changed ||= after.duration !== n.duration || !sameRepeat(after.repeat, n.repeat);
    at.push(i);
    next.push(after);
  });
  if (!changed) return [];
  return [
    { type: 'removeNotes', patternId, channelId, noteIds: next.map((n) => n.id) },
    { type: 'restoreNotes', patternId, channelId, notes: next, at },
  ];
}
