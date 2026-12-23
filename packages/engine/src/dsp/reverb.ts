/** Reverb estéreo tipo Freeverb: 8 combs LP + 4 allpass por canal. */

const COMB_TUNING = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASS_TUNING = [556, 441, 341, 225];
const STEREO_SPREAD = 23;
const REF_SR = 44100;

// Flush de denormales: cuando la cola decae hacia cero sin llegar nunca, el
// estado entra en rango denormal y cada operación de punto flotante cuesta un
// orden de magnitud más — justo cuando la música PARA y menos se espera que
// suba la CPU. Con 8 combs por canal por reverb (16 en total) el costo se
// nota. Un DC de ~1e-20 sumado al estado recursivo lo mantiene siempre muy
// por encima del umbral denormal (float32 ~1.18e-38, float64 ~2.2e-308) y muy
// por debajo de cualquier piso de ruido audible (24 bits ≈ 6e-8): el punto
// fijo al que converge (eps / (1 - damp) en el comb, eps / (1 - 0.5) en el
// allpass) sigue siendo silencio a todo efecto práctico, pero nunca denormal.
const ANTI_DENORMAL = 1e-20;

// Buffers de trabajo de `Reverb.processBlock`: la entrada al banco de combs y
// la salida de cada canal. `Float64Array` para que entre etapas el valor siga
// siendo el double de `tick` (sin redondear a float32). Del módulo: un solo
// hilo y cada `processBlock` los usa enteros antes de volver.
const RV_CHUNK = 128;
const RV_IN = new Float64Array(RV_CHUNK);
/** La del banco derecho, con la entrada en estéreo. */
const RV_IN_R = new Float64Array(RV_CHUNK);
const RV_L = new Float64Array(RV_CHUNK);
const RV_R = new Float64Array(RV_CHUNK);

class Comb {
  private buf: Float32Array;
  private idx = 0;
  private filterStore = 0;
  feedback = 0.84;
  damp = 0.2;

  constructor(size: number) {
    this.buf = new Float32Array(size);
  }

  tick(x: number): number {
    const out = this.buf[this.idx]!;
    this.filterStore = out * (1 - this.damp) + this.filterStore * this.damp + ANTI_DENORMAL;
    this.buf[this.idx] = x + this.filterStore * this.feedback;
    this.idx = (this.idx + 1) % this.buf.length;
    return out;
  }

  /** `out[j] += tick(input[j])` para j en `0..n`, con el estado en locales. */
  addBlock(input: Float64Array, out: Float64Array, n: number): void {
    const buf = this.buf;
    const len = buf.length;
    const damp = this.damp;
    const feedback = this.feedback;
    let idx = this.idx;
    let filterStore = this.filterStore;
    for (let j = 0; j < n; j++) {
      const o = buf[idx]!;
      filterStore = o * (1 - damp) + filterStore * damp + ANTI_DENORMAL;
      buf[idx] = input[j]! + filterStore * feedback;
      idx = (idx + 1) % len;
      out[j]! += o;
    }
    this.idx = idx;
    this.filterStore = filterStore;
  }

  clear(): void {
    this.buf.fill(0);
    this.filterStore = 0;
  }
}

class AllpassFV {
  private buf: Float32Array;
  private idx = 0;

  constructor(size: number) {
    this.buf = new Float32Array(size);
  }

  tick(x: number): number {
    const bufOut = this.buf[this.idx]!;
    const out = bufOut - x;
    this.buf[this.idx] = x + bufOut * 0.5 + ANTI_DENORMAL;
    this.idx = (this.idx + 1) % this.buf.length;
    return out;
  }

  /** `io[j] = tick(io[j])` para j en `0..n`, en sitio y con el índice en local. */
  processBlock(io: Float64Array, n: number): void {
    const buf = this.buf;
    const len = buf.length;
    let idx = this.idx;
    for (let j = 0; j < n; j++) {
      const x = io[j]!;
      const bufOut = buf[idx]!;
      buf[idx] = x + bufOut * 0.5 + ANTI_DENORMAL;
      idx = (idx + 1) % len;
      io[j] = bufOut - x;
    }
    this.idx = idx;
  }

  clear(): void {
    this.buf.fill(0);
  }
}

export class Reverb {
  private combsL: Comb[];
  private combsR: Comb[];
  private apL: AllpassFV[];
  private apR: AllpassFV[];
  private preDelayL: Float32Array;
  private preDelayR: Float32Array;
  private preIdx = 0;
  private preSamples = 0;
  width = 1;
  /** Cuánto de los lados entra (DSP-19): 0, la suma de siempre; 1, estéreo. Por dónde va y adónde. */
  private readonly side = new Float64Array(2);

  constructor(sr: number) {
    const scale = sr / REF_SR;
    this.combsL = COMB_TUNING.map((n) => new Comb(Math.round(n * scale)));
    this.combsR = COMB_TUNING.map((n) => new Comb(Math.round((n + STEREO_SPREAD) * scale)));
    this.apL = ALLPASS_TUNING.map((n) => new AllpassFV(Math.round(n * scale)));
    this.apR = ALLPASS_TUNING.map((n) => new AllpassFV(Math.round((n + STEREO_SPREAD) * scale)));
    const maxPre = Math.ceil(0.25 * sr);
    this.preDelayL = new Float32Array(maxPre);
    this.preDelayR = new Float32Array(maxPre);
  }

  /** `now`: sin recorrido, antes de la primera muestra. */
  setStereoIn(on: boolean, now: boolean): void {
    this.side[1] = on ? 1 : 0;
    if (now) this.side[0] = this.side[1]!;
  }

  /** size/damp/width 0..1, predelay en segundos. */
  set(size: number, damp: number, width: number, predelay: number, sr: number): void {
    const feedback = 0.7 + size * 0.28;
    const d = damp * 0.8;
    for (const c of this.combsL) { c.feedback = feedback; c.damp = d; }
    for (const c of this.combsR) { c.feedback = feedback; c.damp = d; }
    this.width = width;
    this.preSamples = Math.min(this.preDelayL.length - 1, Math.floor(predelay * sr));
  }

  /** Procesa un sample; devuelve [wetL, wetR] en `out`. */
  tick(inL: number, inR: number, out: [number, number]): void {
    // Pre-delay: se ESCRIBE antes de leer. Al revés, con predelay = 0 el índice
    // de lectura coincide con el de escritura y se leía la muestra de hace una
    // vuelta entera del anillo — 250 ms de retardo donde no se pidió ninguno.
    const n = this.preDelayL.length;
    this.preDelayL[this.preIdx] = inL;
    this.preDelayR[this.preIdx] = inR;
    const readIdx = (this.preIdx - this.preSamples + n) % n;
    const dl = this.preDelayL[readIdx]!;
    const dr = this.preDelayR[readIdx]!;
    this.preIdx = (this.preIdx + 1) % n;

    const input = (dl + dr) * 0.015;
    let outL = 0;
    let outR = 0;
    for (let i = 0; i < 8; i++) {
      outL += this.combsL[i]!.tick(input);
      outR += this.combsR[i]!.tick(input);
    }
    for (let i = 0; i < 4; i++) {
      outL = this.apL[i]!.tick(outL);
      outR = this.apR[i]!.tick(outR);
    }
    const wet1 = this.width / 2 + 0.5;
    const wet2 = (1 - this.width) / 2;
    out[0] = outL * wet1 + outR * wet2;
    out[1] = outR * wet1 + outL * wet2;
  }

  /**
   * `tick` para todo el bloque, en sitio sobre `l`/`r`: las mismas cuentas en
   * el mismo orden por muestra, pero cada comb y cada allpass recorren el trozo
   * dentro de su clase. Con `tick` por muestra, 24 llamadas que devuelven un
   * double por muestra, y un double que cruza una llamada sin inlinear sale
   * empaquetado (ver `alloc-dsp-heap-v1.test.ts`). Los combs no comparten
   * estado entre sí, y los allpass van en serie: pasar el trozo entero por el
   * primero y luego por el segundo da, muestra a muestra, lo mismo.
   */
  processBlock(l: Float32Array, r: Float32Array, n: number): void {
    const len = this.preDelayL.length;
    const preL = this.preDelayL;
    const preR = this.preDelayR;
    const wet1 = this.width / 2 + 0.5;
    const wet2 = (1 - this.width) / 2;
    const stereo = this.side[0] !== 0 || this.side[1] !== 0;
    const right = stereo ? RV_IN_R : RV_IN;
    let side = this.side[0]!;
    const sideStep = (this.side[1]! - side) / n;
    this.side[0] = this.side[1]!;
    for (let start = 0; start < n; start += RV_CHUNK) {
      const m = Math.min(RV_CHUNK, n - start);
      let preIdx = this.preIdx;
      const preSamples = this.preSamples;
      for (let j = 0; j < m; j++) {
        // Pre-delay: se ESCRIBE antes de leer (ver `tick`).
        preL[preIdx] = l[start + j]!;
        preR[preIdx] = r[start + j]!;
        const readIdx = (preIdx - preSamples + len) % len;
        const mid = (preL[readIdx]! + preR[readIdx]!) * 0.015;
        if (stereo) {
          // 0,7 de la suma: los dos bancos ya no van a la par y suman por energía.
          side += sideStep;
          const s = (preL[readIdx]! - preR[readIdx]!) * 0.0105 * side;
          RV_IN[j] = mid + s;
          RV_IN_R[j] = mid - s;
        } else {
          RV_IN[j] = mid;
        }
        preIdx = (preIdx + 1) % len;
        RV_L[j] = 0;
        RV_R[j] = 0;
      }
      this.preIdx = preIdx;
      for (let i = 0; i < 8; i++) {
        this.combsL[i]!.addBlock(RV_IN, RV_L, m);
        this.combsR[i]!.addBlock(right, RV_R, m);
      }
      for (let i = 0; i < 4; i++) {
        this.apL[i]!.processBlock(RV_L, m);
        this.apR[i]!.processBlock(RV_R, m);
      }
      for (let j = 0; j < m; j++) {
        const outL = RV_L[j]!;
        const outR = RV_R[j]!;
        l[start + j] = outL * wet1 + outR * wet2;
        r[start + j] = outR * wet1 + outL * wet2;
      }
    }
  }

  clear(): void {
    for (const c of this.combsL) c.clear();
    for (const c of this.combsR) c.clear();
    for (const a of this.apL) a.clear();
    for (const a of this.apR) a.clear();
    this.preDelayL.fill(0);
    this.preDelayR.fill(0);
  }
}
