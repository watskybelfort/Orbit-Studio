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
 * Un solo medidor a la vez (el kernel solo vigila un slot): manda el ÚLTIMO
 * panel abierto, y al cerrarlo la vigilancia vuelve al que quedaba debajo. Con
 * «Escucharme en vivo» y el panel del mixer abiertos a la vez, cerrar uno
 * dejaba al otro mudo: ya no.
 */

import type { MeterFrame } from '@orbit/engine';
import { engine } from '../../state/app';
import { TuneHistory } from './tune-history';

/** El historial compartido (≈10 s a un punto cada 2.5 ms). */
export const tuneHistory = new TuneHistory(4096);

/** Los paneles abiertos que miran un Autotune, del primero al último. */
const watchers: { slotId: string }[] = [];
/** El slot que vigila el motor ahora (null = ninguno: no se acumulan puntos). */
let watched: string | null = null;

function follow(): void {
  const next = watchers.at(-1)?.slotId ?? null;
  // El mismo Autotune visto por dos paneles: no hay que volver a empezar.
  if (next === watched) return;
  watched = next;
  tuneHistory.clear();
  engine.watchTune(next);
}

/**
 * Los puntos de afinación de un frame de medidores (lo llama `state/app.ts`).
 * Sin panel abierto no hace nada: el kernel tampoco los manda.
 */
export function ingestTuneFrame(frame: Pick<MeterFrame, 'tune' | 'tuneLatency'>, nowMs = performance.now()): void {
  if (watched === null) return;
  tuneHistory.ingest(frame.tune, nowMs, frame.tuneLatency);
}

/** Empieza a vigilar `slotId`. Devuelve la función que lo para. */
export function startTuneWatch(slotId: string): () => void {
  const mine = { slotId };
  watchers.push(mine);
  follow();
  return () => {
    const at = watchers.indexOf(mine);
    if (at < 0) return;
    watchers.splice(at, 1);
    follow();
  };
}

/** ¿Hay un panel vigilando ahora? (para los tests del reparto). */
export function isTuneWatching(): boolean {
  return watched !== null;
}

/** Frecuencia de muestreo del motor, para pasar la latencia a ms. */
export function engineSampleRate(): number {
  return engine.sampleRate;
}
