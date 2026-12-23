/**
 * Los cuadros de medidores del motor, para quien los usa fuera de React: el lienzo de
 * los medidores, los espectros del Mixer y el LUFS en vivo.
 *
 * `engine.onMeters` es un gancho de UN dueño, `state/app.ts`, que reparte desde aquí. Llegan
 * unos 22 por segundo desde que arranca el audio, también con la canción parada.
 */

import type { MeterFrame } from '@orbit/engine';

const listeners = new Set<(frame: MeterFrame) => void>();

/** Avisa con cada cuadro. Devuelve la baja. */
export function onMeterFrame(listener: (frame: MeterFrame) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function publishMeterFrame(frame: MeterFrame): void {
  for (const listener of listeners) listener(frame);
}
