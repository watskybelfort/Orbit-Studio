/**
 * FFT radix-2 (Cooley-Tukey) iterativa e in-place.
 * El motor no tiene dependencias externas y la convolución particionada
 * transforma varios bloques por cada 128 muestras: las tablas de twiddles y la
 * permutación de bits se calculan UNA vez por tamaño para que `transform()` no
 * llame a `Math.sin` ni asigne nada.
 */

export class Fft {
  readonly n: number = 0;
  /** Twiddles en doble precisión: cuestan lo mismo y no arrastran error. */
  private readonly cosTab: Float64Array;
  private readonly sinTab: Float64Array;
  private readonly rev: Uint32Array;
  /** log2(n) impar: sobra una pasada al agruparlas de dos en dos. */
  private readonly oddStages: boolean = false;

  constructor(n: number) {
    if (n < 2 || (n & (n - 1)) !== 0) throw new Error(`Fft: ${n} no es potencia de 2`);
    this.n = n;
    const half = n >> 1;
    this.cosTab = new Float64Array(half);
    this.sinTab = new Float64Array(half);
    for (let i = 0; i < half; i++) {
      this.cosTab[i] = Math.cos((2 * Math.PI * i) / n);
      this.sinTab[i] = Math.sin((2 * Math.PI * i) / n);
    }
    let bits = 0;
    while (1 << bits < n) bits++;
    this.oddStages = (bits & 1) === 1;
    this.rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let x = i;
      let r = 0;
      for (let b = 0; b < bits; b++) {
        r = (r << 1) | (x & 1);
        x >>= 1;
      }
      this.rev[i] = r >>> 0;
    }
  }

  /** DFT directa in-place (convenio e^{-i2πkn/N}). */
  forward(re: Float32Array, im: Float32Array): void {
    this.transform(re, im);
  }

  /**
   * DFT inversa in-place, ya escalada por 1/N.
   * Truco del intercambio: swap(DFT(swap(X))) = N·x, así reusamos la directa
   * sin duplicar el bucle de mariposas.
   */
  inverse(re: Float32Array, im: Float32Array): void {
    this.transform(im, re);
    const inv = 1 / this.n;
    for (let i = 0; i < this.n; i++) {
      re[i] = re[i]! * inv;
      im[i] = im[i]! * inv;
    }
  }

  /**
   * DFT inversa SIN escalar: deja `N·x` en `re` (e `im`). Para quien aplica
   * el 1/N él mismo en una pasada que ya hace (el overlap-add del Convolver),
   * y solo sobre lo que va a usar. Escalar después con `Math.fround(v * (1/N))`
   * da exactamente los mismos bits que `inverse`.
   */
  inverseUnscaled(re: Float32Array, im: Float32Array): void {
    this.transform(im, re);
  }

  private transform(re: Float32Array, im: Float32Array): void {
    const n = this.n;
    const rev = this.rev;
    for (let i = 0; i < n; i++) {
      const j = rev[i]!;
      if (j > i) {
        const tr = re[i]!;
        re[i] = re[j]!;
        re[j] = tr;
        const ti = im[i]!;
        im[i] = im[j]!;
        im[j] = ti;
      }
    }
    const cosTab = this.cosTab;
    const sinTab = this.sinTab;
    let size = 2;
    if (this.oddStages) {
      // Número impar de pasadas: la primera va sola y el resto por parejas.
      const c = cosTab[0]!;
      const s = -sinTab[0]!;
      for (let j = 0; j < n; j += 2) {
        const pr = re[j + 1]!;
        const pi = im[j + 1]!;
        const tr = pr * c - pi * s;
        const ti = pr * s + pi * c;
        const ar = re[j]!;
        const ai = im[j]!;
        re[j + 1] = ar - tr;
        im[j + 1] = ai - ti;
        re[j] = ar + tr;
        im[j] = ai + ti;
      }
      size = 4;
    }
    // Las pasadas van DE DOS EN DOS: cada grupo de cuatro puntos hace las dos
    // mariposas de la pasada `size` y las dos de la `2·size` antes de volver a
    // memoria, así que se lee y se escribe la mitad de veces. No es otro
    // algoritmo: son las mismas operaciones en el mismo orden, y `fround` pone
    // entre pasada y pasada el redondeo a float32 que antes ponía el array,
    // así que los bits salen iguales (test/fft-bitexact.test.ts).
    for (; size < n; size <<= 2) {
      const half = size >> 1;
      const span = size << 1;
      const step1 = n / size;
      const step2 = n / span;
      const quarter = half * step2;
      for (let k = 0; k < half; k++) {
        const k2 = k * step2;
        const c1 = cosTab[k * step1]!;
        const s1 = -sinTab[k * step1]!;
        const c2 = cosTab[k2]!;
        const s2 = -sinTab[k2]!;
        const c3 = cosTab[k2 + quarter]!;
        const s3 = -sinTab[k2 + quarter]!;
        for (let a = k; a < n; a += span) {
          const b = a + half;
          const c = b + half;
          const d = c + half;
          const br = re[b]!;
          const bi = im[b]!;
          const dr = re[d]!;
          const di = im[d]!;
          const ar = re[a]!;
          const ai = im[a]!;
          const cr = re[c]!;
          const ci = im[c]!;
          // Pasada `size`: (a, b) y (c, d).
          let tr = br * c1 - bi * s1;
          let ti = br * s1 + bi * c1;
          const ar1 = Math.fround(ar + tr);
          const ai1 = Math.fround(ai + ti);
          const br1 = Math.fround(ar - tr);
          const bi1 = Math.fround(ai - ti);
          tr = dr * c1 - di * s1;
          ti = dr * s1 + di * c1;
          const cr1 = Math.fround(cr + tr);
          const ci1 = Math.fround(ci + ti);
          const dr1 = Math.fround(cr - tr);
          const di1 = Math.fround(ci - ti);
          // Pasada `2·size`: (a, c) y (b, d).
          tr = cr1 * c2 - ci1 * s2;
          ti = cr1 * s2 + ci1 * c2;
          re[a] = ar1 + tr;
          im[a] = ai1 + ti;
          re[c] = ar1 - tr;
          im[c] = ai1 - ti;
          tr = dr1 * c3 - di1 * s3;
          ti = dr1 * s3 + di1 * c3;
          re[b] = br1 + tr;
          im[b] = bi1 + ti;
          re[d] = br1 - tr;
          im[d] = bi1 - ti;
        }
      }
    }
  }
}
