/**
 * La lista de efectos con el teclado: qué hace cada tecla con el foco en una
 * fila. Puro; los gestos los ejecuta `FxChain.tsx`.
 *
 * Intro no sale aquí porque no hay que hacer nada: la fila es un botón y lo
 * pulsa el navegador.
 */

export type RowKeyAction =
  | 'up' | 'down' | 'first' | 'last' | 'toggle' | 'remove'
  | 'moveUp' | 'moveDown' | 'duplicate' | 'copy' | 'cut' | 'paste';

export interface RowKey {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

const WITH_CTRL: Readonly<Record<string, RowKeyAction>> = { d: 'duplicate', c: 'copy', x: 'cut', v: 'paste' };

export function rowKeyAction(e: RowKey): RowKeyAction | null {
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.altKey && !ctrl && !e.shiftKey) return e.key === 'ArrowUp' ? 'moveUp' : e.key === 'ArrowDown' ? 'moveDown' : null;
  if (ctrl && !e.altKey && !e.shiftKey) return WITH_CTRL[e.key.toLowerCase()] ?? null;
  // Con cualquier otra mezcla la tecla es de otro (Ctrl+Mayús+Supr borra el patrón).
  if (ctrl || e.altKey || e.shiftKey) return null;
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

/** A qué fila va el foco, o null si la tecla no lo mueve. No da la vuelta: en una lista corta, el final se nota. */
export function rowAfter(action: RowKeyAction, row: number, count: number): number | null {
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
      return null;
  }
}

/**
 * Delante de quién queda una fila que sube o baja un puesto (null = la última), o
 * `undefined` si ya está en ese extremo.
 */
export function beforeAfterMove(ids: readonly string[], id: string, step: 'moveUp' | 'moveDown'): string | null | undefined {
  const i = ids.indexOf(id);
  if (i < 0) return undefined;
  if (step === 'moveUp') return i > 0 ? ids[i - 1] : undefined;
  return i < ids.length - 1 ? (ids[i + 2] ?? null) : undefined;
}
