import { noteEditCommands, type Id, type Note } from '@orbit/core';
import { store } from './app';

/**
 * Deja las notas `before` como `after`, en un solo deshacer y tocando solo lo que
 * cambió. Con `mergeKey`, las pulsaciones seguidas se deshacen juntas. False si no
 * cambia nada: entonces tampoco se apunta en el historial.
 */
export function editNotes(
  at: { patternId: Id; channelId: Id },
  before: readonly Note[],
  after: readonly Note[],
  label: string,
  mergeKey?: string,
): boolean {
  const commands = noteEditCommands(at.patternId, at.channelId, before, after);
  if (commands.length === 0) return false;
  store.dispatch(commands.length === 1 ? commands[0]! : { type: 'batch', label, commands }, { label, ...(mergeKey ? { mergeKey } : {}) });
  return true;
}
