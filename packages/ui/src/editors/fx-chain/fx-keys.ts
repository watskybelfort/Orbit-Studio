/**
 * La lista de efectos con el teclado: qué hace cada tecla con el foco en una
 * fila. Puro; los gestos los ejecuta `FxChain.tsx`.
 *
 * Intro no sale aquí porque no hay que hacer nada: la fila es un botón y lo
 * pulsa el navegador.
 */

export type RowKeyAction = 'up' | 'down' | 'first' | 'last' | 'toggle' | 'remove';

export interface RowKey {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

export function rowKeyAction(e: RowKey): RowKeyAction | null {
  // Con un modificador puesto la tecla es de otro (Ctrl+Mayús+Supr borra el patrón).
  if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return null;
  switch (e.key) {
    case 'ArrowUp':
      return 'up';
    case 'ArrowDown':
      return 'down';
    case 'Home':
      return 'first';
    case 'End':
      return 'last';
    case ' ':
      return 'toggle';
    case 'Delete':
      return 'remove';
    default:
      return null;
  }
}

/** A qué fila va el foco. No da la vuelta: en una lista corta, el final se nota. */
export function rowAfter(action: RowKeyAction, row: number, count: number): number {
  switch (action) {
    case 'up':
      return Math.max(0, row - 1);
    case 'down':
      return Math.min(count - 1, row + 1);
    case 'first':
      return 0;
    case 'last':
      return count - 1;
    default:
      return row;
  }
}
