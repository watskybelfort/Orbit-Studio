/**
 * Un solo diálogo nativo de archivo a la vez (crítico C-25).
 *
 * Los diálogos de archivo son modales a la ventana, pero el renderer sigue
 * recibiendo teclas: con «Guardar audio» abierto, Ctrl+I abría ENCIMA un
 * segundo diálogo «Abrir». Con dos modales es fácil confirmar el que no es (al
 * crítico le salió un «¿Reemplazar?» de un export que creía cerrado).
 *
 * El main los serializa: mientras uno está abierto, el segundo NO se abre ni
 * se encola (aparecer después, cuando ya nadie lo espera, sería otra trampa).
 * Se resuelve como «cancelado» —el mismo valor que si el usuario cerrara el
 * diálogo, que todos los llamadores ya saben manejar— y el llamador avisa como
 * avisa Windows al tocar una ventana bloqueada por un modal: pitido y foco al
 * diálogo que ya está abierto. Módulo puro, sin Electron.
 */

export interface DialogLock {
  /** Hay un diálogo de archivo abierto. */
  readonly busy: boolean;
  /**
   * Corre `open` si no hay otro diálogo abierto; si lo hay, no lo abre, llama a
   * `onBusy` (el aviso) y devuelve `cancelled`.
   */
  run<T, C>(open: () => Promise<T>, cancelled: C, onBusy?: () => void): Promise<T | C>;
}

export function createDialogLock(): DialogLock {
  let busy = false;
  return {
    get busy() {
      return busy;
    },
    async run(open, cancelled, onBusy) {
      if (busy) {
        onBusy?.();
        return cancelled;
      }
      busy = true;
      try {
        return await open();
      } finally {
        busy = false;
      }
    },
  };
}
