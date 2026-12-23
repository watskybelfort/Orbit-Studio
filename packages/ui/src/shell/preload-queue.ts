/**
 * Pide el código de los paneles cuando el equipo está libre: de uno en uno y
 * nunca mientras suena o se graba. Leer y compilar uno ocupa el hilo principal,
 * y en mitad de una toma no hay prisa que lo justifique.
 */

export interface PreloadClock {
  /** ¿Suena algo o se está grabando? */
  busy(): boolean;
  /** Llama cuando el hilo principal quede libre. */
  idle(run: () => void): void;
  /** Llama dentro de un rato. */
  later(run: () => void): void;
}

export function preloadInIdle(tasks: readonly (() => Promise<unknown>)[], { busy, idle, later }: PreloadClock): void {
  const rest = [...tasks];
  const next = (): void => {
    if (rest.length === 0) return;
    if (busy()) {
      later(() => idle(next));
      return;
    }
    // Uno que falla no para la cola: ya lo dirá su ventana si se abre.
    void rest.shift()!()
      .catch(() => undefined)
      .then(() => idle(next));
  };
  idle(next);
}
