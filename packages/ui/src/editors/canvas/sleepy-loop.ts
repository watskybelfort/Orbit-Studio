/**
 * Un bucle de dibujo que se duerme.
 *
 * Una vista en vivo pide un cuadro tras otro mientras haya algo moviéndose. Con el Mixer
 * abierto y la canción parada, sus bucles daban 120 vueltas por segundo para no pintar
 * nada (REN-08). Aquí, tras unos cuantos cuadros sin novedad se deja de pedir; lo reanuda
 * `wake()`, que llama quien sabe que hay algo nuevo: una señal, el proyecto, el tema o un
 * cambio de tamaño.
 *
 * Y no pinta más rápido de lo que se ve: en un monitor de 240 Hz, cuatro de cada cinco
 * vueltas solo hacían trabajar a la gráfica, porque cada lienzo que cambia recompone la
 * ventana entera. Todos pintan en los mismos cuadros (`liveSlot`), para que diez vistas a la
 * vez cuesten una recomposición y no diez.
 *
 * Los cuadros se le piden a la ventana del lienzo, que puede ser una suelta: la principal
 * deja de darlos si está minimizada.
 */

/** Lo que hace falta de una `Window`. */
export interface FrameView {
  requestAnimationFrame(callback: (now: number) => void): number;
  cancelAnimationFrame(handle: number): void;
}

export interface SleepyLoop {
  /** Sigue, si estaba dormido. Barato: se puede llamar en cada aviso. */
  wake(): void;
  /** Se acabó: ya no despierta. */
  stop(): void;
}

/** Cuadros sin novedad que aguanta despierto si no se le dice otra cosa. */
export const QUIET_FRAMES = 10;

/** Lo que dura un cuadro de lo vivo: unos 70 por segundo a 240 Hz, y todos a 60 Hz. */
const LIVE_SLOT_MS = 14;

/** En qué cuadro de lo vivo cae ese instante. Si no ha cambiado desde el último dibujo, no toca pintar. */
export function liveSlot(now: number): number {
  return Math.floor(now / LIVE_SLOT_MS);
}

/** `draw` pinta lo que toque y dice si este cuadro trajo algo nuevo. */
export function sleepyLoop(view: () => FrameView, draw: (now: number) => boolean, quietFrames = QUIET_FRAMES): SleepyLoop {
  let handle = 0;
  let owner: FrameView | null = null;
  let quiet = 0;
  let stopped = false;
  let slot = -1;

  const request = () => {
    owner = view();
    handle = owner.requestAnimationFrame(tick);
  };
  const tick = (now: number) => {
    handle = 0;
    if (liveSlot(now) === slot) {
      if (!stopped) request();
      return;
    }
    slot = liveSlot(now);
    quiet = draw(now) ? 0 : quiet + 1;
    if (quiet < quietFrames && handle === 0 && !stopped) request();
  };

  return {
    wake() {
      quiet = 0;
      if (handle === 0 && !stopped) request();
    },
    stop() {
      stopped = true;
      if (handle !== 0) owner?.cancelAnimationFrame(handle);
      handle = 0;
    },
  };
}
