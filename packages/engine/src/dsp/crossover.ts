/**
 * Cruce de dos bandas de 24 dB por octava (Linkwitz-Riley, 07 C2), en estéreo.
 *
 * Las dos bandas suman la entrada con su nivel exacto y la fase girada: quien las use escala decibelios de cada una, y
 * no mezcla el resultado con el sonido sin cruzar, porque en el corte se cancelarían.
 */
export class Crossover {
  private readonly c = new Float64Array(3);
  private readonly z = new Float64Array(8);

  constructor(private readonly sr: number) {}

  reset(): void {
    this.z.fill(0);
  }

  /** `hz[at]`: en un array, porque un número con decimales que cruza la llamada se empaqueta. */
  tune(hz: Float64Array, at: number): void {
    const g = Math.tan((Math.PI * Math.min(hz[at]!, this.sr * 0.45)) / this.sr);
    this.c[0] = 1 / (1 + g * (g + Math.SQRT2));
    this.c[1] = g * this.c[0]!;
    this.c[2] = g * this.c[1]!;
  }

  divide(
    xL: Float64Array, xR: Float64Array, n: number,
    lowL: Float64Array, lowR: Float64Array, highL: Float64Array, highR: Float64Array,
  ): void {
    this.side(xL, n, lowL, highL, 0);
    this.side(xR, n, lowR, highR, 4);
  }

  private side(x: Float64Array, n: number, low: Float64Array, high: Float64Array, at: number): void {
    const { z } = this;
    const a1 = this.c[0]!;
    const a2 = this.c[1]!;
    const a3 = this.c[2]!;
    let i1 = z[at]!;
    let i2 = z[at + 1]!;
    let j1 = z[at + 2]!;
    let j2 = z[at + 3]!;
    for (let i = 0; i < n; i++) {
      const v = x[i]!;
      const v3 = v - i2;
      const v1 = a1 * i1 + a2 * v3;
      const v2 = i2 + a2 * i1 + a3 * v3;
      i1 = 2 * v1 - i1 + 1e-20;
      i2 = 2 * v2 - i2;
      const w3 = v2 - j2;
      const w1 = a1 * j1 + a2 * w3;
      const w2 = j2 + a2 * j1 + a3 * w3;
      j1 = 2 * w1 - j1 + 1e-20;
      j2 = 2 * w2 - j2;
      low[i] = w2;
      // Las dos bandas suman un pasatodo: la aguda es lo que le falta a la grave.
      high[i] = v - 2 * Math.SQRT2 * v1 - w2;
    }
    z[at] = i1;
    z[at + 1] = i2;
    z[at + 2] = j1;
    z[at + 3] = j2;
  }
}
