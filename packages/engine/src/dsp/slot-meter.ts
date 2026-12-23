/**
 * Lo que hace cada efecto vigilado (PLG-13): cuánto le entra, cuánto le sale y cuánto baja. Un punto por bloque, hasta
 * cuatro huecos a la vez, y de uno de ellos además el audio de antes y de después, para dibujar su espectro.
 *
 * Todo se reserva al crear el motor. Mientras nadie mira, a cada hueco le cuesta una comparación por bloque.
 */

import { SLOT_POINTS, SLOT_POINT_STRIDE, SLOT_TAP, type SlotTap } from '../protocol';
import type { EffectUnit } from './effects';

/** El mayor valor absoluto de los dos lados, en `out[at]` si supera lo que hay. Directo al array: una variable que mezcla dos orígenes se empaqueta. */
function peakInto(out: Float64Array, at: number, l: Float32Array, r: Float32Array, n: number): void {
  for (let i = 0; i < n; i++) {
    const a = Math.abs(l[i]!);
    const b = Math.abs(r[i]!);
    if (a > out[at]!) out[at] = a;
    if (b > out[at]!) out[at] = b;
  }
}

export class SlotMeter {
  /** El bloque en curso: [picoEntrada, picoSalida, gananciaMín, auxiliar]. */
  private readonly now = new Float64Array(SLOT_POINT_STRIDE);
  /** Los puntos desde el último cuadro, en anillo: si se llena, se pierden los más viejos. */
  private readonly ring = new Float32Array(SLOT_POINTS * SLOT_POINT_STRIDE);
  private head = 0;
  private count = 0;
  private readonly tapA = new Float32Array(SLOT_TAP);
  private readonly tapB = new Float32Array(SLOT_TAP);
  private tapPos = 0;
  private tap: SlotTap = 0;

  constructor() {
    this.now[2] = 1;
  }

  /** Empieza de cero: los puntos de otro efecto no son de esta gráfica. */
  restart(tap: SlotTap): void {
    this.tap = tap;
    this.head = 0;
    this.count = 0;
    this.tapPos = 0;
    this.tapA.fill(0);
    this.tapB.fill(0);
    this.now.fill(0);
    this.now[2] = 1;
  }

  /** Lo que entra al hueco. */
  before(l: Float32Array, r: Float32Array, n: number): void {
    peakInto(this.now, 0, l, r, n);
    if (this.tap !== 1) return;
    const out = this.tapA;
    let w = this.tapPos;
    for (let i = 0; i < n; i++) {
      out[w] = (l[i]! + r[i]!) * 0.5;
      w = (w + 1) & (SLOT_TAP - 1);
    }
  }

  /** Lo que sale, con la mezcla puesta. `unit` null = apagado: ni baja ni tiene nada que contar. */
  after(l: Float32Array, r: Float32Array, n: number, unit: EffectUnit | null): void {
    peakInto(this.now, 1, l, r, n);
    if (unit !== null && unit.readMeter !== undefined) unit.readMeter(this.now, 2);
    if (this.tap === 0) return;
    const a = this.tapA;
    const b = this.tapB;
    let w = this.tapPos;
    if (this.tap === 1) {
      for (let i = 0; i < n; i++) {
        b[w] = (l[i]! + r[i]!) * 0.5;
        w = (w + 1) & (SLOT_TAP - 1);
      }
    } else {
      for (let i = 0; i < n; i++) {
        a[w] = l[i]!;
        b[w] = r[i]!;
        w = (w + 1) & (SLOT_TAP - 1);
      }
    }
    this.tapPos = w;
  }

  /** Cierra el bloque. Se llama siempre, haya pasado audio por el hueco o no: así los puntos de todos van a la vez. */
  commit(): void {
    if (this.count === SLOT_POINTS) {
      this.head = (this.head + 1) % SLOT_POINTS;
      this.count--;
    }
    const at = ((this.head + this.count) % SLOT_POINTS) * SLOT_POINT_STRIDE;
    const now = this.now;
    const ring = this.ring;
    for (let j = 0; j < SLOT_POINT_STRIDE; j++) {
      ring[at + j] = now[j]!;
      now[j] = j === 2 ? 1 : 0;
    }
    this.count++;
  }

  /** Vuelca los puntos en `out` desde `at`, el más antiguo primero, y empieza otra vez. Devuelve cuántos. */
  drainPoints(out: Float32Array, at: number): number {
    const count = this.count;
    for (let k = 0; k < count; k++) {
      const from = ((this.head + k) % SLOT_POINTS) * SLOT_POINT_STRIDE;
      for (let j = 0; j < SLOT_POINT_STRIDE; j++) out[at + k * SLOT_POINT_STRIDE + j] = this.ring[from + j]!;
    }
    this.head = 0;
    this.count = 0;
    return count;
  }

  /** Los dos audios, de lo más antiguo a lo más nuevo. */
  readTaps(a: Float32Array, b: Float32Array): void {
    for (let i = 0; i < SLOT_TAP; i++) {
      const from = (this.tapPos + i) & (SLOT_TAP - 1);
      a[i] = this.tapA[from]!;
      b[i] = this.tapB[from]!;
    }
  }
}
