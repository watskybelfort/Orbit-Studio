/**
 * Sobremuestreo ×2, ×4 y ×8 para los efectos que deforman (07 §4, C1).
 *
 * Una curva inventa armónicos, y los que pasan de Nyquist vuelven doblados como notas falsas. Trabajando a más
 * frecuencia se quedan arriba y el filtro de bajada los quita.
 *
 * FIR de media banda en cascada y de FASE LINEAL: el hueco del efecto mezcla seco y mojado, y retrasa el seco una
 * latencia entera; con fase lineal esa mezcla no hace peine. ±0,003 dB hasta 20 kHz en ×2 y ×4.
 *
 * Nada se reserva fuera del constructor.
 */

/** Muestras base que acepta de una vez. */
export const OS_BLOCK = 128;

export type OversampleFactor = 1 | 2 | 4 | 8;

/** Lo que tarda subir y bajar, en muestras base: entero en los cuatro. */
export const OS_LATENCY: Readonly<Record<OversampleFactor, number>> = { 1: 0, 2: 31, 4: 36, 8: 37 };

/** Bessel modificada de orden 0, para la ventana de Kaiser. */
function bessel0(x: number): number {
  let sum = 1;
  let term = 1;
  for (let k = 1; k < 40; k++) {
    term *= (x / (2 * k)) * (x / (2 * k));
    sum += term;
    if (term < 1e-18 * sum) break;
  }
  return sum;
}

/** Los `2k + 2` coeficientes de índice par de un media banda de `4k + 3`. El central vale 0,5 y los demás, 0. */
function halfBand(k: number, attenuation: number): Float64Array {
  const length = 4 * k + 3;
  const centre = 2 * k + 1;
  const h = new Float64Array(2 * k + 2);
  const beta = 0.1102 * (attenuation - 8.7);
  let sum = 0;
  for (let j = 0; j < h.length; j++) {
    const n = 2 * j;
    const d = n - centre;
    const r = (2 * n) / (length - 1) - 1;
    const window = bessel0(beta * Math.sqrt(Math.max(0, 1 - r * r))) / bessel0(beta);
    h[j] = (Math.sin((Math.PI * d) / 2) / (Math.PI * d)) * window;
    sum += h[j]!;
  }
  // Ganancia exacta en continua: lo que no se deforma sale con su nivel.
  for (let j = 0; j < h.length; j++) h[j]! *= 0.5 / sum;
  return h;
}

/** Una etapa ×2, de ida y de vuelta. La historia va delante del bloque, en el mismo array. */
class Stage {
  private readonly h: Float64Array;
  private readonly upL: Float64Array;
  private readonly upR: Float64Array;
  private readonly evenL: Float64Array;
  private readonly evenR: Float64Array;
  private readonly oddL: Float64Array;
  private readonly oddR: Float64Array;

  constructor(private readonly k: number, attenuation: number, maxIn: number) {
    this.h = halfBand(k, attenuation);
    const history = this.h.length - 1 + maxIn;
    this.upL = new Float64Array(history);
    this.upR = new Float64Array(history);
    this.evenL = new Float64Array(history);
    this.evenR = new Float64Array(history);
    this.oddL = new Float64Array(k + 1 + maxIn);
    this.oddR = new Float64Array(k + 1 + maxIn);
  }

  reset(): void {
    this.upL.fill(0);
    this.upR.fill(0);
    this.evenL.fill(0);
    this.evenR.fill(0);
    this.oddL.fill(0);
    this.oddR.fill(0);
  }

  up(inL: Float64Array, inR: Float64Array, n: number, outL: Float64Array, outR: Float64Array): void {
    const { h, k, upL, upR } = this;
    const last = h.length - 1;
    const half = h.length >> 1;
    for (let i = 0; i < n; i++) {
      upL[last + i] = inL[i]!;
      upR[last + i] = inR[i]!;
    }
    for (let i = 0; i < n; i++) {
      const p = last + i;
      let a = 0;
      let b = 0;
      for (let j = 0; j < half; j++) {
        const c = h[j]!;
        a += c * (upL[p - j]! + upL[i + j]!);
        b += c * (upR[p - j]! + upR[i + j]!);
      }
      outL[2 * i] = 2 * a;
      outR[2 * i] = 2 * b;
      outL[2 * i + 1] = upL[p - k]!;
      outR[2 * i + 1] = upR[p - k]!;
    }
    upL.copyWithin(0, n, n + last);
    upR.copyWithin(0, n, n + last);
  }

  down(inL: Float64Array, inR: Float64Array, n: number, outL: Float64Array, outR: Float64Array): void {
    const { h, k, evenL, evenR, oddL, oddR } = this;
    const last = h.length - 1;
    const half = h.length >> 1;
    for (let i = 0; i < n; i++) {
      evenL[last + i] = inL[2 * i]!;
      evenR[last + i] = inR[2 * i]!;
      oddL[k + 1 + i] = inL[2 * i + 1]!;
      oddR[k + 1 + i] = inR[2 * i + 1]!;
    }
    for (let i = 0; i < n; i++) {
      const p = last + i;
      let a = 0;
      let b = 0;
      for (let j = 0; j < half; j++) {
        const c = h[j]!;
        a += c * (evenL[p - j]! + evenL[i + j]!);
        b += c * (evenR[p - j]! + evenR[i + j]!);
      }
      outL[i] = a + 0.5 * oddL[i]!;
      outR[i] = b + 0.5 * oddR[i]!;
    }
    evenL.copyWithin(0, n, n + last);
    evenR.copyWithin(0, n, n + last);
    oddL.copyWithin(0, n, n + k + 1);
    oddR.copyWithin(0, n, n + k + 1);
  }
}

/** Una muestra de retardo, en sitio: la que hace entera la latencia de ×4 y ×8. */
function delayOne(l: Float64Array, r: Float64Array, n: number, z: Float64Array): void {
  const lastL = l[n - 1]!;
  const lastR = r[n - 1]!;
  l.copyWithin(1, 0, n - 1);
  r.copyWithin(1, 0, n - 1);
  l[0] = z[0]!;
  r[0] = z[1]!;
  z[0] = lastL;
  z[1] = lastR;
}

export class Oversampler {
  /** El bloque a la frecuencia alta (`n · factor` muestras): aquí trabaja la curva, entre `up` y `down`. */
  readonly xL = new Float64Array(OS_BLOCK * 8);
  readonly xR = new Float64Array(OS_BLOCK * 8);

  private readonly s1 = new Stage(15, 80, OS_BLOCK);
  private readonly s2 = new Stage(4, 80, OS_BLOCK * 2);
  private readonly s3 = new Stage(2, 65, OS_BLOCK * 4);
  private readonly l2 = new Float64Array(OS_BLOCK * 2);
  private readonly r2 = new Float64Array(OS_BLOCK * 2);
  private readonly l4 = new Float64Array(OS_BLOCK * 4);
  private readonly r4 = new Float64Array(OS_BLOCK * 4);
  private readonly z2 = new Float64Array(2);
  private readonly z4 = new Float64Array(2);

  reset(): void {
    this.s1.reset();
    this.s2.reset();
    this.s3.reset();
    this.z2.fill(0);
    this.z4.fill(0);
  }

  /** De `l`/`r` (hasta `OS_BLOCK` muestras) a `xL`/`xR`. */
  up(l: Float64Array, r: Float64Array, n: number, factor: OversampleFactor): void {
    if (factor === 1) {
      for (let i = 0; i < n; i++) {
        this.xL[i] = l[i]!;
        this.xR[i] = r[i]!;
      }
    } else if (factor === 2) {
      this.s1.up(l, r, n, this.xL, this.xR);
    } else {
      this.s1.up(l, r, n, this.l2, this.r2);
      if (factor === 4) {
        this.s2.up(this.l2, this.r2, 2 * n, this.xL, this.xR);
      } else {
        this.s2.up(this.l2, this.r2, 2 * n, this.l4, this.r4);
        this.s3.up(this.l4, this.r4, 4 * n, this.xL, this.xR);
      }
    }
  }

  /** De `xL`/`xR` a `l`/`r`. */
  down(l: Float64Array, r: Float64Array, n: number, factor: OversampleFactor): void {
    if (factor === 1) {
      for (let i = 0; i < n; i++) {
        l[i] = this.xL[i]!;
        r[i] = this.xR[i]!;
      }
      return;
    }
    if (factor === 2) {
      this.s1.down(this.xL, this.xR, n, l, r);
      return;
    }
    if (factor === 4) {
      this.s2.down(this.xL, this.xR, 2 * n, this.l2, this.r2);
      delayOne(this.l2, this.r2, 2 * n, this.z2);
    } else {
      this.s3.down(this.xL, this.xR, 4 * n, this.l4, this.r4);
      delayOne(this.l4, this.r4, 4 * n, this.z4);
      this.s2.down(this.l4, this.r4, 2 * n, this.l2, this.r2);
    }
    this.s1.down(this.l2, this.r2, n, l, r);
  }
}
