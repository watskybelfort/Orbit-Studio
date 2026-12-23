/**
 * Los últimos cuatro segundos de un efecto, punto a punto, para dibujarlos corriendo de
 * derecha a izquierda. Sin DOM y sin reservar nada al recibir.
 */

import { SLOT_POINT_STRIDE } from '@orbit/engine';

export const HISTORY_S = 4;
/** Los puntos llegan uno por bloque de 128 muestras. */
const BLOCK = 128;

export class History {
  /** Los puntos de cuatro segundos a esa frecuencia. */
  readonly size: number;
  /** Los que se guardan: unos cuantos más, porque se dibuja con una tanda de retraso. */
  readonly room: number;
  private readonly data: Float32Array;
  /** Cuántos han llegado en total. */
  total = 0;

  constructor(sampleRate: number) {
    this.size = Math.ceil((HISTORY_S * sampleRate) / BLOCK);
    this.room = this.size + 64;
    this.data = new Float32Array(this.room * SLOT_POINT_STRIDE);
  }

  push(points: Float32Array, count: number): void {
    for (let i = 0; i < count; i++) {
      const at = (this.total++ % this.room) * SLOT_POINT_STRIDE;
      for (let k = 0; k < SLOT_POINT_STRIDE; k++) this.data[at + k] = points[i * SLOT_POINT_STRIDE + k]!;
    }
  }

  /** El dato `k` del punto `ago` hacia atrás (0 = el último); `rest` si aún no hay tantos. */
  at(ago: number, k: number, rest: number): number {
    if (ago < 0 || ago >= Math.min(this.total, this.room)) return rest;
    return this.data[((this.total - 1 - ago) % this.room) * SLOT_POINT_STRIDE + k]!;
  }

  /**
   * El extremo de un tramo de `span` puntos que acaba en `ago`: el mayor nivel, o la
   * menor ganancia. Un pico de un bloque se ve aunque caiga entre dos columnas.
   */
  extreme(ago: number, span: number, k: number, rest: number, lowest: boolean): number {
    let out = this.at(ago, k, rest);
    for (let i = 1; i < span; i++) {
      const v = this.at(ago + i, k, rest);
      out = lowest ? Math.min(out, v) : Math.max(out, v);
    }
    return out;
  }
}
