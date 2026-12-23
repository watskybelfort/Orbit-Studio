/**
 * Una herramienta de notas con su panel abierto (arpegiar, strum, trocear): cada
 * cambio se aplica ya sobre las notas de verdad, y cancelar las devuelve.
 *
 * Lo delicado es saber qué hay en el proyecto antes de la pasada siguiente. Que
 * nuestra entrada del historial no esté arriba puede ser que siga aplicada debajo
 * de otro cambio, o que un Ctrl+Z la haya deshecho; leer las dos cosas igual
 * duplicaba las notas al cancelar. Por eso `toolEntryState` las distingue.
 *
 * Recibe el mínimo del store, para probar la secuencia entera contra uno de verdad.
 */

import type { Command, DispatchOptions, HistoryView, Id, Note } from '@orbit/core';
import { tr } from '@orbit/core';

export interface ToolSession {
  /** Dónde se abrió: elegir otro canal con el panel abierto no cambia de quién son las notas. */
  readonly patternId: Id;
  readonly channelId: Id;
  /** Las notas tal como estaban al abrir, con sus ids. */
  readonly base: Note[];
  /** Ids de lo que hay escrito ahora de esta pasada. */
  currentIds: string[];
  /** La entrada del historial que puso la pasada, si hay alguna. */
  entryId: string | null;
}

export type ToolEntryState =
  /** Nunca se aplicó una pasada. */
  | 'none'
  /** La pasada es la última entrada aplicada. */
  | 'top'
  /** Sigue aplicada, pero debajo de otro cambio. */
  | 'applied'
  /** Se deshizo: está en el futuro, rehacible, y el proyecto tiene las de partida. */
  | 'undone'
  /** Cayó del historial (tope de 500) y ya no es recuperable. */
  | 'lost';

/** `done` separa aplicada de deshecha; `present - 1`, la de arriba de la enterrada. */
export function toolEntryState(view: HistoryView, entryId: string | null): ToolEntryState {
  if (entryId === null) return 'none';
  const index = view.entries.findIndex((e) => e.id === entryId);
  if (index < 0) return 'lost';
  if (!view.entries[index]!.done) return 'undone';
  return index === view.present - 1 ? 'top' : 'applied';
}

/** Lo que la sesión usa del `ProjectStore`. */
export interface ToolHost {
  historyView(): HistoryView;
  undo(): boolean;
  dispatch(cmd: Command, opts?: DispatchOptions): void;
}

export function openToolSession(patternId: Id, channelId: Id, notes: readonly Note[]): ToolSession {
  const base = notes.map((n) => ({ ...n }));
  return { patternId, channelId, base, currentIds: base.map((n) => n.id), entryId: null };
}

/**
 * Aplica una pasada en lugar de la anterior. Devuelve los ids de lo que queda, o
 * null si la herramienta no dio notas (entonces no se toca el proyecto).
 *
 * La anterior se deshace solo si es lo último aplicado; si está debajo de otro
 * cambio se quitan sus notas a mano, que deshacer se llevaría también ese cambio.
 * Arriba (tras deshacerla) o ya deshecha, las que hay son las de partida.
 */
export function previewToolSession(
  host: ToolHost,
  session: ToolSession,
  label: string,
  transform: (base: Note[]) => Note[],
): string[] | null {
  const { patternId, channelId, base } = session;
  const state = toolEntryState(host.historyView(), session.entryId);
  if (state === 'top') host.undo();
  const noteIds = state === 'top' || state === 'undone' ? base.map((n) => n.id) : session.currentIds;
  session.entryId = null;

  const notes = transform(base);
  if (notes.length === 0) return null;
  host.dispatch(
    {
      type: 'batch',
      label,
      commands: [
        { type: 'removeNotes', patternId, channelId, noteIds },
        { type: 'addNotes', patternId, channelId, notes },
      ],
    },
    { label },
  );
  const { entries, present } = host.historyView();
  session.entryId = entries[present - 1]?.id ?? null;
  session.currentIds = notes.map((n) => n.id);
  return session.currentIds;
}

/**
 * Cancela: quedan las notas de partida, con sus ids. Si la pasada es lo último, se
 * deshace; si está debajo de otro cambio, se repone a mano; si ya se deshizo o no
 * hubo ninguna, no hay nada que reponer.
 */
export function cancelToolSession(host: ToolHost, session: ToolSession): void {
  const state = toolEntryState(host.historyView(), session.entryId);
  if (state === 'none' || state === 'undone') return;
  if (state === 'top') {
    host.undo();
    return;
  }
  const { patternId, channelId, base, currentIds } = session;
  const label = tr('Dejar las notas como estaban', 'Leave the notes as they were');
  host.dispatch(
    {
      type: 'batch',
      label,
      commands: [
        { type: 'removeNotes', patternId, channelId, noteIds: currentIds },
        { type: 'addNotes', patternId, channelId, notes: base },
      ],
    },
    { label },
  );
}
