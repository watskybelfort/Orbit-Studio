/**
 * La ganancia de un limitador sin escalones (07, A.3). La usan el final de Orbit Clip y el modo «Suave» del limitador.
 *
 * Entra lo que pide cada muestra, `min(1, techo/pico)`, y sale lo que hay que aplicarle a la señal retrasada `look`:
 * el mínimo de la ventana, una soltada doble (rápida tras un golpe, lenta tras un tramo fuerte) y dos medias seguidas,
 * que la hacen llegar en rampa y justo a tiempo. Bajar de golpe es lo que deforma un 808.
 */
export class LimiterGain {
  private readonly window: number;
  private readonly size: number;
  /** Cola monótona del mínimo: valor y momento. */
  private readonly value: Float64Array;
  private readonly at: Int32Array;
  private readonly mean1: Float64Array;
  private readonly mean2: Float64Array;
  /** Rápida, lenta y la suma de cada media. */
  private readonly s = new Float64Array(4);
  private head = 0;
  private count = 0;
  private time = 0;
  private pos = 0;
  /** Coeficientes: soltada rápida, y ataque y soltada de la lenta (1 y 1 = sin lenta). */
  readonly coefs = new Float64Array([0, 1, 1]);

  constructor(look: number, hold: number, private readonly box = look >> 1) {
    this.window = look + hold;
    this.size = this.window + 2;
    this.value = new Float64Array(this.size);
    this.at = new Int32Array(this.size);
    this.mean1 = new Float64Array(box);
    this.mean2 = new Float64Array(box);
    this.reset();
  }

  reset(): void {
    this.mean1.fill(1);
    this.mean2.fill(1);
    this.s[0] = 1;
    this.s[1] = 1;
    this.s[2] = this.box;
    this.s[3] = this.box;
    this.head = 0;
    this.count = 0;
    this.time = 0;
    this.pos = 0;
  }

  /** `g` en sitio: de lo que pide cada muestra a lo que hay que aplicar. */
  run(g: Float64Array, n: number): void {
    const { value, at, mean1, mean2, s, box, window, size } = this;
    const release = this.coefs[0]!;
    const slowAttack = this.coefs[1]!;
    const slowRelease = this.coefs[2]!;
    let head = this.head;
    let count = this.count;
    let time = this.time;
    let pos = this.pos;
    let fast = s[0]!;
    let slow = s[1]!;
    let sum1 = s[2]!;
    let sum2 = s[3]!;
    for (let i = 0; i < n; i++) {
      const wanted = g[i]!;
      // Fuera de la cola lo que ya no puede ser el mínimo, y lo caducado.
      while (count > 0) {
        let k = head + count - 1;
        if (k >= size) k -= size;
        if (value[k]! < wanted) break;
        count--;
      }
      let w = head + count;
      if (w >= size) w -= size;
      value[w] = wanted;
      at[w] = time;
      count++;
      while (((time - at[head]!) | 0) > window) {
        head = head + 1 === size ? 0 : head + 1;
        count--;
      }
      const min = value[head]!;
      // Manda la que más reduce.
      fast = min < fast ? min : min + release * (fast - min);
      slow = min + (min < slow ? slowAttack : slowRelease) * (slow - min);
      if (fast > 1 - 1e-9) fast = 1;
      if (slow > 1 - 1e-9) slow = 1;
      const x = slow < fast ? slow : fast;
      sum1 += x - mean1[pos]!;
      mean1[pos] = x;
      const a = sum1 / box;
      sum2 += a - mean2[pos]!;
      mean2[pos] = a;
      pos = pos + 1 === box ? 0 : pos + 1;
      g[i] = sum2 / box;
      time = (time + 1) | 0; // da la vuelta sin problema: solo se usan diferencias
    }
    s[0] = fast;
    s[1] = slow;
    s[2] = sum1;
    s[3] = sum2;
    this.head = head;
    this.count = count;
    this.time = time;
    this.pos = pos;
  }
}
