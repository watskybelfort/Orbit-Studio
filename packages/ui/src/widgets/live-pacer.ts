/**
 * Un gesto, aplicado a la velocidad a la que se ve.
 *
 * Un ratón a 240 Hz mandaba 240 cambios por segundo al proyecto, y React repintaba en cada
 * uno: arrastrar un fader ocupaba tres cuartas partes del hilo principal. Aquí el primer
 * cambio de cada cuadro entra en el acto, así que no se nota retraso, y los que llegan
 * dentro del mismo cuadro esperan al siguiente: solo cuenta el último.
 *
 * Quien lo usa llama a `flush()` al soltar: el valor donde se soltó nunca se pierde.
 */

import { liveSlot } from '../editors/canvas/sleepy-loop';

export interface Pacer {
  offer(run: () => void): void;
  flush(): void;
}

/** Lo que se usa de la ventana, para probarlo sin DOM. */
export interface PacerClock {
  now(): number;
  request(callback: () => void): number;
  cancel(handle: number): void;
}

const REAL: PacerClock = {
  now: () => performance.now(),
  request: (callback) => requestAnimationFrame(callback),
  cancel: (handle) => cancelAnimationFrame(handle),
};

export function livePacer(clock: PacerClock = REAL): Pacer {
  let slot = -1;
  let waiting: (() => void) | null = null;
  let handle = 0;

  const run = (job: () => void): void => {
    slot = liveSlot(clock.now());
    waiting = null;
    job();
  };
  const retry = (): void => {
    handle = 0;
    if (!waiting) return;
    if (liveSlot(clock.now()) === slot) handle = clock.request(retry);
    else run(waiting);
  };

  return {
    offer(job) {
      if (liveSlot(clock.now()) !== slot) run(job);
      else {
        waiting = job;
        if (handle === 0) handle = clock.request(retry);
      }
    },
    flush() {
      if (handle !== 0) clock.cancel(handle);
      handle = 0;
      if (waiting) run(waiting);
    },
  };
}
