/**
 * Enchufa el medidor de afinación del motor (`engine.watchTune` +
 * `MeterFrame.tune`) al historial que pinta el panel del Autotune.
 *
 * `engine.onMeters` es un solo gancho y lo ocupa `state/app.ts` (medidores de
 * la UI, capturas). Para no tocar ese archivo, mientras hay un panel abierto se
 * ENCADENA: el gancho nuevo llama al que había y luego acumula los puntos. Al
 * cerrar se devuelve el original, pero solo si nadie lo cambió entretanto (si
 * alguien lo reasignó, desmontar no le pisa el suyo).
 *
 * Un solo medidor a la vez (el kernel solo vigila un slot): abrir un segundo
 * panel cambia la vigilancia al suyo, y cerrar el primero ya no la apaga.
 */

import type { MeterFrame } from '@orbit/engine';
import { engine } from '../../state/app';
import { TuneHistory } from './tune-history';

/** El historial compartido (≈10 s a un punto cada 2.5 ms). */
export const tuneHistory = new TuneHistory(4096);

let token = 0;
let chained: ((frame: MeterFrame) => void) | null = null;
let previous: ((frame: MeterFrame) => void) | null = null;

/** Empieza a vigilar `slotId`. Devuelve la función que lo para. */
export function startTuneWatch(slotId: string): () => void {
  const mine = ++token;
  tuneHistory.clear();
  if (chained === null) {
    previous = engine.onMeters;
    const hook = (frame: MeterFrame) => {
      previous?.(frame);
      tuneHistory.ingest(frame.tune, performance.now(), frame.tuneLatency);
    };
    chained = hook;
    engine.onMeters = hook;
  }
  engine.watchTune(slotId);
  return () => {
    if (mine !== token) return;
    engine.watchTune(null);
    if (chained !== null && engine.onMeters === chained) engine.onMeters = previous;
    chained = null;
    previous = null;
    tuneHistory.clear();
  };
}

/** Frecuencia de muestreo del motor, para pasar la latencia a ms. */
export function engineSampleRate(): number {
  return engine.sampleRate;
}
