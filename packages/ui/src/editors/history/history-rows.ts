/** Cómo se cuenta el historial: por ratos, con un dibujo por clase de cambio. Sin React. */

import { tr, type Command, type HistoryItem } from '@orbit/core';
import { clockTime } from '../../history/branch-rows';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** El rato en que pasó, a saltos: una lista que cambia de título cada minuto no se lee. */
export function whenGroup(at: number, now: number): string {
  const ago = now - at;
  if (ago < 2 * MINUTE) return tr('Ahora', 'Now');
  for (const min of [5, 10, 20, 30, 45]) if (ago < (min + 2) * MINUTE) return tr(`Hace ${min} min`, `${min} min ago`);
  if (ago < 6 * HOUR) {
    const hours = Math.max(1, Math.round(ago / HOUR));
    return tr(`Hace ${hours} h`, `${hours} h ago`);
  }
  return clockTime(at);
}

export interface HistoryGroup {
  title: string;
  items: HistoryItem[];
}

/**
 * Los tramos seguidos del mismo rato. No reordena: la lista va en el orden en que se
 * deshace, y con varias personas la hora puede ir a saltos.
 */
export function groupByTime(items: readonly HistoryItem[], now: number): HistoryGroup[] {
  const groups: HistoryGroup[] = [];
  for (const item of items) {
    const title = whenGroup(item.at, now);
    const last = groups[groups.length - 1];
    if (last?.title === title) last.items.push(item);
    else groups.push({ title, items: [item] });
  }
  return groups;
}

/** «1 clip(s)» → «1 clip»; «3 sección(es)» → «3 secciones». */
export function tidyCount(label: string): string {
  return label.replace(/(\d+) (\p{L}+)\((e?s)\)/gu, (_, n: string, word: string, plural: string) =>
    n === '1' ? `1 ${word}` : `${n} ${(plural === 'es' ? word.replace(/ó(?=n$)/, 'o') : word) + plural}`,
  );
}

export type ChangeIcon = 'notes' | 'clip' | 'automation' | 'channel' | 'pattern' | 'track' | 'mixer' | 'effect' | 'lfo' | 'sample' | 'lyrics' | 'tempo' | 'project' | 'several';

/** De qué va un cambio. Lo mira por el nombre del comando: uno nuevo cae donde le toca o en «proyecto». */
export function changeIcon(type: Command['type'], label = ''): ChangeIcon {
  if (/automatiza|automat(e|ion)/i.test(label)) return 'automation';
  if (type === 'batch') return 'several';
  if (/Note/.test(type)) return type === 'patchTunedNote' ? 'lyrics' : 'notes';
  if (/Clip/.test(type)) return 'clip';
  if (/Effect/.test(type)) return 'effect';
  if (/Lfo/.test(type)) return 'lfo';
  if (/Sample/.test(type)) return 'sample';
  if (/Transcript|Prompter|Vocal|PrintedTake/.test(type)) return 'lyrics';
  if (/Channel/.test(type)) return 'channel';
  if (/Pattern/.test(type)) return 'pattern';
  if (/PlaylistTrack|Arrangement|Section|Marker/.test(type)) return 'track';
  if (/Mixer|Send|Route/.test(type)) return 'mixer';
  if (/Tempo|Swing|TimeSig/.test(type)) return 'tempo';
  return 'project';
}
