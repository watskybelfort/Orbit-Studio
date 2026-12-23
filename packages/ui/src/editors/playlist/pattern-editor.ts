/**
 * Qué editor abre el doble clic en un clip de patrón, y en qué canal (crítica 91
 * §2.1). Como en FL: el Piano Roll si hay notas y el Channel Rack si solo hay
 * pasos.
 */

import type { Id, Note, Project } from '@orbit/core';
import { isMelodic } from '../rack/steps';

export interface PatternEditor {
  window: 'pianoRoll' | 'channelRack';
  /** El canal que se enseña; falta si el patrón está vacío y no había ninguno elegido. */
  channelId: Id | undefined;
}

/**
 * ¿Caben en los pasos del rack? Solo si duran un paso y son siempre la misma
 * tecla: el rack no enseña la altura, y un arpegio de semicorcheas se vería como
 * una fila de golpes iguales.
 */
function onlySteps(notes: readonly Note[]): boolean {
  return notes.every((n) => !isMelodic(n) && n.key === notes[0]!.key);
}

/** Con `other` (Alt), el editor que no tocaría. */
export function editorForPattern(project: Project, patternId: Id, current: Id | null, other = false): PatternEditor {
  const notes = project.patterns[patternId]?.notes ?? {};
  const used = project.channelOrder.filter((id) => (notes[id]?.length ?? 0) > 0);
  const melodic = used.filter((id) => !onlySteps(notes[id]!));
  const worth = melodic.length > 0 ? melodic : used;
  return {
    window: (melodic.length > 0) !== other ? 'pianoRoll' : 'channelRack',
    channelId: worth.find((id) => id === current) ?? worth[0] ?? current ?? undefined,
  };
}
