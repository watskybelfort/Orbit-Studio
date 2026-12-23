/**
 * «Apartarse» (DSP-18): el eco o la reverb bajan mientras suena lo que entra, y vuelven en los huecos.
 *
 * `measure` antes de procesar, que es cuando la entrada sigue ahí; `apply` después, sobre lo mojado. Por debajo de −40 dB
 * no se aparta nada, y de −20 para arriba, todo.
 */

import { timeCoef } from './filters';

/** Un bloque entero, de sobra: el kernel da 128 muestras. */
const MAX = 2048;
/** Cada cuántas muestras se calcula la ganancia; en medio va recta. */
const STEP = 16;
const ATTACK_SECONDS = 0.01;
/** Al mover la perilla, lo que tarda en ir de nada a los 24 dB. */
const MOVE_SECONDS = 0.04;
const DEEPEST = 24;
const GAIN = new Float64Array(MAX);

export class Ducker {
  /** Cuánto baja, en dB: por dónde va y adónde. Envolvente, ganancia y los coeficientes de subir y bajar. */
  private readonly s = new Float64Array([0, 0, 0, 1, 0, 0]);
  private fresh = true;
  /** A 0 dB y ya en su sitio: ni mide ni toca nada. */
  private off = true;

  constructor(private readonly sr: number) {
    this.s[4] = timeCoef(ATTACK_SECONDS, sr);
    this.set(0, 0.25);
  }

  set(db: number, release: number): void {
    this.s[1] = db;
    this.s[5] = timeCoef(release, this.sr);
    if (this.fresh) this.s[0] = db;
  }

  reset(): void {
    this.s[0] = this.s[1]!;
    this.s[2] = 0;
    this.s[3] = 1;
    this.fresh = true;
  }

  measure(l: Float32Array, r: Float32Array, n: number): void {
    const s = this.s;
    this.fresh = false;
    this.off = s[0] === 0 && s[1] === 0;
    if (this.off) return;
    const up = s[4]!;
    const down = s[5]!;
    const to = s[1]!;
    const step = DEEPEST / (MOVE_SECONDS * this.sr);
    let depth = s[0]!;
    let env = s[2]!;
    let gain = s[3]!;
    for (let from = 0; from < n; from += STEP) {
      const m = Math.min(STEP, n - from);
      for (let i = from; i < from + m; i++) {
        const x = Math.max(Math.abs(l[i]!), Math.abs(r[i]!));
        env = x + (x > env ? up : down) * (env - x);
      }
      depth = depth < to ? Math.min(to, depth + step * m) : Math.max(to, depth - step * m);
      const h = Math.min(1, Math.max(0, (20 * Math.log10(env + 1e-9) + 40) / 20));
      const target = Math.pow(10, (-depth * h * h * (3 - 2 * h)) / 20);
      const slope = (target - gain) / m;
      for (let i = from; i < from + m; i++) {
        gain += slope;
        GAIN[i] = gain;
      }
      gain = target;
    }
    s[0] = depth;
    s[2] = env;
    s[3] = gain;
  }

  apply(l: Float32Array, r: Float32Array, n: number): void {
    if (this.off) return;
    for (let i = 0; i < n; i++) {
      l[i]! *= GAIN[i]!;
      r[i]! *= GAIN[i]!;
    }
  }
}
