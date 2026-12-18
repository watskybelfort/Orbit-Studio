/**
 * Contrato entre el hilo de UI y el worker del analizador.
 *
 * Se transfiere MONO ya mezclado: el tempo vive por debajo de 40 Hz y la
 * tonalidad por debajo de 4 kHz, así que el canal derecho no aporta nada que el
 * izquierdo no tenga y duplicaría la memoria del viaje.
 */

import type { AudioAnalysis } from '@orbit/engine';

export interface AnalysisWorkerRequest {
  mono: Float32Array;
  sampleRate: number;
  /**
   * Tempo del proyecto donde entra el audio: elige entre la mitad y el doble
   * de la misma rejilla (un beat de 70/140 en un proyecto a 140 se lee a 140).
   */
  contextBpm?: number;
}

export type AnalysisWorkerResponse =
  | { ok: true; analysis: AudioAnalysis }
  | { ok: false; error: string };
