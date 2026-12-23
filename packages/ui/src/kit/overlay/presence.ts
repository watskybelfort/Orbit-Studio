/**
 * Abrir y cerrar algo que tarda en irse, sin React ni DOM.
 *
 * Cada apertura y cada cierre llevan un número de turno: un «ya terminé de
 * salir» que llega tarde no puede cerrar lo que se volvió a abrir.
 */

export type Phase = 'closed' | 'open' | 'closing';

/** Por qué se cierra: `toggle` es su propio botón; `program`, el código. */
export type CloseReason = 'select' | 'escape' | 'outside' | 'toggle' | 'blur' | 'program';

export interface Presence {
  phase: Phase;
  turn: number;
}

export type PresenceEvent = { type: 'open' } | { type: 'close' } | { type: 'exited'; turn: number };

export const CLOSED: Presence = { phase: 'closed', turn: 0 };

export function presence(state: Presence, event: PresenceEvent): Presence {
  switch (event.type) {
    case 'open':
      return state.phase === 'open' ? state : { phase: 'open', turn: state.turn + 1 };
    case 'close':
      return state.phase === 'open' ? { phase: 'closing', turn: state.turn + 1 } : state;
    case 'exited':
      return state.phase === 'closing' && event.turn === state.turn ? { phase: 'closed', turn: state.turn } : state;
  }
}
