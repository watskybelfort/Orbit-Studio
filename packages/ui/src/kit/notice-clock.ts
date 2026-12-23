/**
 * Cuánto le queda a un aviso. Con el puntero o el foco encima no corre: se está
 * leyendo, o yendo a su botón. Al salir quedan al menos unos segundos.
 */

/** Lo que dura uno a la vista. Los errores no se van solos. */
export const NOTICE_MS = 4000;
/** Lo menos que queda tras apartarse de él. */
export const NOTICE_GRACE_MS = 1500;

export class NoticeClock {
  private left: number;
  private since: number | null = null;

  constructor(lasts: number) {
    this.left = lasts;
  }

  /** Echa a correr; devuelve en cuántos ms se va. */
  run(now: number): number {
    this.since ??= now;
    return this.left;
  }

  /** Se para donde está. */
  hold(now: number): void {
    if (this.since === null) return;
    this.left = Math.max(NOTICE_GRACE_MS, this.left - (now - this.since));
    this.since = null;
  }
}
