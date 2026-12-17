/** Línea de retardo circular con lectura fraccional (interp lineal). */

export class DelayLine {
  private buf: Float32Array;
  private mask: number = 0;
  private w = 0;

  constructor(maxSamples: number) {
    let size = 1;
    while (size < maxSamples) size <<= 1;
    this.buf = new Float32Array(size);
    this.mask = size - 1;
  }

  write(x: number): void {
    this.buf[this.w] = x;
    this.w = (this.w + 1) & this.mask;
  }

  /** Lee `delay` samples atrás (fraccional). Llamar ANTES de write del sample actual. */
  read(delay: number): number {
    const d = Math.max(1, delay);
    const i = Math.floor(d);
    const frac = d - i;
    const r0 = (this.w - i + this.buf.length) & this.mask;
    const r1 = (r0 - 1 + this.buf.length) & this.mask;
    return this.buf[r0]! * (1 - frac) + this.buf[r1]! * frac;
  }

  /**
   * `read(delay)` para las muestras `from..to` de un bloque cuyo primer
   * `write` aún no se hizo: la muestra j lee como si ya se hubieran escrito
   * las j anteriores del bloque. Solo vale si el bloque no es más largo que
   * `floor(max(1, delay))`: entonces ninguna lectura alcanza algo escrito
   * dentro del propio bloque, y da exactamente lo que daría leer y escribir
   * muestra a muestra. Existe por la basura (ver `Biquad.processBlock`).
   */
  readBlock(out: Float64Array, from: number, to: number, delay: number): void {
    const d = Math.max(1, delay);
    const i = Math.floor(d);
    const frac = d - i;
    const len = this.buf.length;
    const buf = this.buf;
    const mask = this.mask;
    let w = this.w;
    for (let j = from; j < to; j++) {
      const r0 = (w - i + len) & mask;
      const r1 = (r0 - 1 + len) & mask;
      out[j] = buf[r0]! * (1 - frac) + buf[r1]! * frac;
      w = (w + 1) & mask;
    }
  }

  /** `write(src[j])` para j en `from..to`, en orden. */
  writeBlock(src: Float64Array, from: number, to: number): void {
    const buf = this.buf;
    const mask = this.mask;
    let w = this.w;
    for (let j = from; j < to; j++) {
      buf[w] = src[j]!;
      w = (w + 1) & mask;
    }
    this.w = w;
  }

  clear(): void {
    this.buf.fill(0);
  }
}
