/**
 * «Salir sin guardar» de verdad (crítico #9).
 *
 * El autosave deja `autosave/pending.orbit` mientras haya cambios sin guardar,
 * y al arrancar el renderer lo ofrece como recuperación. Eso es justo lo que se
 * quiere tras un cuelgue, pero NO tras elegir «Salir sin guardar» en el aviso de
 * cierre: el usuario ya dijo que no lo quería, y al volver a abrir Orbit le
 * salía otra vez «Hay trabajo sin guardar».
 *
 * Lo que se hace al elegir esa opción:
 *
 * 1. `pending.orbit` se RENOMBRA a `discarded-on-exit.orbit` (no se borra: si
 *    fue un clic equivocado, el último estado sigue en disco, a mano, hasta la
 *    próxima vez que se descarte algo). El nombre no es el que mira
 *    `autosave:check`, así que no se ofrece.
 * 2. La compuerta se cierra: un `autosave:write` que llegue en los
 *    milisegundos que tarda la ventana en irse no vuelve a crear
 *    `pending.orbit`. Si ya estaba escribiendo cuando se cerró, al terminar se
 *    vuelve a apartar.
 *
 * Se abre de nuevo al crear otra ventana (macOS deja la app viva sin ventanas).
 * Síncrono a propósito: el handler de `close` no puede esperar a una promesa.
 */

import { renameSync } from 'node:fs';
import { join } from 'node:path';

export const PENDING_AUTOSAVE = 'pending.orbit';
export const DISCARDED_ON_EXIT = 'discarded-on-exit.orbit';

/** Lo mínimo de `node:fs` que hace falta (los tests pasan uno propio para forzar fallos). */
export interface DiscardFs {
  renameSync(from: string, to: string): void;
}

export interface AutosaveExitGate {
  /** ¿Se descartó al salir? Mientras lo esté, el autosave no escribe. */
  readonly discarded: boolean;
  /** «Salir sin guardar»: aparta el pendiente y cierra la compuerta. */
  discard(): void;
  /** Una ventana nueva vuelve a guardar con normalidad. */
  reopen(): void;
  /** Tras una escritura que empezó antes del descarte: vuelve a apartar lo escrito. */
  afterWrite(): void;
}

/**
 * Aparta `pending.orbit` a `discarded-on-exit.orbit` (pisando el apartado
 * anterior). false si no había nada que apartar o no se pudo.
 */
export function discardPendingAutosave(dir: string, fs: DiscardFs = { renameSync }): boolean {
  try {
    fs.renameSync(join(dir, PENDING_AUTOSAVE), join(dir, DISCARDED_ON_EXIT));
    return true;
  } catch {
    // No había pendiente (ENOENT) o el disco no deja: nada más que hacer al salir.
    return false;
  }
}

export function createAutosaveExitGate(dir: () => string, fs: DiscardFs = { renameSync }): AutosaveExitGate {
  let discarded = false;
  return {
    get discarded() {
      return discarded;
    },
    discard() {
      discarded = true;
      discardPendingAutosave(dir(), fs);
    },
    reopen() {
      discarded = false;
    },
    afterWrite() {
      if (discarded) discardPendingAutosave(dir(), fs);
    },
  };
}
