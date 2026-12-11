/**
 * Enchufa el medidor de afinación del motor (`engine.watchTune` +
 * `MeterFrame.tune`) al historial que pinta el panel del Autotune.
 *
 * Los puntos los reparte `state/app.ts`, en el mismo gancho `engine.onMeters`
 * que el resto de medidores, llamando a `ingestTuneFrame` en cada frame. Antes
 * este módulo se ENCADENABA a ese gancho mientras había un panel abierto; con
 * los dos caminos a la vez los puntos entrarían dos veces, así que el
 * encadenado se quitó: el reparto vive en un solo sitio.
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
/** Hay un panel vigilando: solo entonces se acumulan puntos. */
let watching = false;

/**
 * Los puntos de afinación de un frame de medidores (lo llama `state/app.ts`).
 * Sin panel abierto no hace nada: el kernel tampoco los manda.
 */
export function ingestTuneFrame(frame: Pick<MeterFrame, 'tune' | 'tuneLatency'>, nowMs = performance.now()): void {
  if (!watching) return;
  tuneHistory.ingest(frame.tune, nowMs, frame.tuneLatency);
}

/** Empieza a vigilar `slotId`. Devuelve la función que lo para. */
export function startTuneWatch(slotId: string): () => void {
  const mine = ++token;
  tuneHistory.clear();
  watching = true;
  engine.watchTune(slotId);
  return () => {
    if (mine !== token) return;
    engine.watchTune(null);
    watching = false;
    tuneHistory.clear();
  };
}

/** ¿Hay un panel vigilando ahora? (para los tests del reparto). */
export function isTuneWatching(): boolean {
  return watching;
}

/** Frecuencia de muestreo del motor, para pasar la latencia a ms. */
export function engineSampleRate(): number {
  return engine.sampleRate;
}
