/**
 * Retardo estéreo de la compensación de latencia (02-H3) y del seco de un
 * efecto que va tarde: un anillo, en sitio sobre el bloque. Con `delay` 0
 * devuelve lo mismo que entra.
 *
 * Cambiar `delay` con el audio sonando era saltar de un punto de la señal a
 * otro: encender un limitador en una pista CALLADA daba un clic de −9 dB en
 * todas las demás (DSP-13). Ahora la línea espera a tener escrito lo que va a
 * leer y funde de una lectura a la otra en `fade` muestras. La curva y las
 * muestras son las del efecto que lo provoca (`FxSlot`): una línea que crece
 * espera lo que crece, que es la latencia de ese efecto. Así las pistas siguen
 * alineadas entre sí también mientras dura el cambio.
 */
export class PdcDelay {
  private readonly l: Float32Array;
  private readonly r: Float32Array;
  private readonly mask: number;
  private w = 0;
  /** Muestras escritas desde que echó a andar (hasta el tamaño del anillo). */
  private filled = 0;
  /** El retardo que suena y, con un cambio en marcha, al que se va. */
  private from = 0;
  private to = 0;
  /** Por dónde va el fundido (0 = no ha empezado) y lo que le falta para empezar. */
  private k = 0;
  private wait = 0;
  /** El retardo pedido. Con un fundido en marcha, el cambio espera a que acabe. */
  delay = 0;

  constructor(maxDelay: number, private readonly fade: number) {
    let size = 1;
    while (size <= maxDelay) size <<= 1;
    this.l = new Float32Array(size);
    this.r = new Float32Array(size);
    this.mask = size - 1;
  }

  /** El mayor retardo que cabe. */
  get capacity(): number {
    return this.mask;
  }

  /** El retardo que suena ahora (con un fundido en marcha, el de partida). */
  get current(): number {
    return this.from;
  }

  /** Quieta en 0: pasarle el audio no cambiaría nada. */
  get idle(): boolean {
    return this.delay === 0 && this.from === 0 && this.k === 0;
  }

  /**
   * Pone `delay` de una y con la línea vacía, como si no hubiera entrado nada
   * antes: para lo que todavía no ha sonado.
   */
  settle(delay: number): void {
    this.l.fill(0);
    this.r.fill(0);
    this.filled = 0;
    this.delay = delay;
    this.from = delay;
    this.to = delay;
    this.k = 0;
  }

  /** Una línea donde quepa `maxDelay` y que sigue sonando donde iba esta. */
  grown(maxDelay: number): PdcDelay {
    const out = new PdcDelay(maxDelay, this.fade);
    for (let i = 1; i <= this.mask; i++) {
      out.l[(out.w - i) & out.mask] = this.l[(this.w - i) & this.mask]!;
      out.r[(out.w - i) & out.mask] = this.r[(this.w - i) & this.mask]!;
    }
    out.filled = Math.min(this.filled, this.mask);
    out.delay = this.delay;
    out.from = this.from;
    out.to = this.to;
    out.k = this.k;
    out.wait = this.wait;
    return out;
  }

  process(bl: Float32Array, br: Float32Array, n: number): void {
    if (this.delay !== this.from || this.k !== 0) {
      this.glide(bl, br, n);
    } else {
      this.to = this.from;
      const l = this.l;
      const r = this.r;
      const mask = this.mask;
      const d = this.delay;
      let w = this.w;
      for (let i = 0; i < n; i++) {
        l[w] = bl[i]!;
        r[w] = br[i]!;
        const rd = (w - d) & mask;
        bl[i] = l[rd]!;
        br[i] = r[rd]!;
        w = (w + 1) & mask;
      }
      this.w = w;
      this.filled += n;
    }
    // Parada, la próxima vez empieza sin historia; en marcha, el contador no
    // puede crecer sin fin.
    if (this.idle) this.filled = 0;
    else if (this.filled > this.mask) this.filled = this.mask + 1;
  }

  /** El bloque con el retardo cambiando (o a la espera de tener historia para cambiar). */
  private glide(bl: Float32Array, br: Float32Array, n: number): void {
    const l = this.l;
    const r = this.r;
    const mask = this.mask;
    const fade = this.fade;
    let { w, from, to, k, wait, filled } = this;
    for (let i = 0; i < n; i++) {
      l[w] = bl[i]!;
      r[w] = br[i]!;
      if (k === 0 && to !== this.delay) {
        to = this.delay;
        wait = to - from;
      }
      const a = (w - from) & mask;
      let x = l[a]!;
      let y = r[a]!;
      if (wait > 0) {
        wait--;
      } else if (to !== from && filled >= to && filled >= from) {
        const b = (w - to) & mask;
        const q = ++k / fade;
        const h = q * q * (3 - 2 * q);
        x += (l[b]! - x) * h;
        y += (r[b]! - y) * h;
        if (k >= fade) {
          from = to;
          k = 0;
        }
      }
      bl[i] = x;
      br[i] = y;
      w = (w + 1) & mask;
      filled++;
    }
    this.w = w;
    this.from = from;
    this.to = to;
    this.k = k;
    this.wait = wait;
    this.filled = filled;
  }
}
