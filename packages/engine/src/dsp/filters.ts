/** Filtros: SVF TPT (Zavalishin) para sintes y biquads RBJ para EQ. */

// Tiempo de suavizado de coeficientes al automatizar (curva de corte, LFO
// sobre un EQ, la perilla girando). Sin esto cada `set()`/recálculo aplica el
// coeficiente nuevo de golpe, y como el kernel llama a `setParams` una vez por
// bloque (hasta 128 samples, ver MAX_BLOCK en kernel-core.ts), ese salto es
// una discontinuidad real en la respuesta del filtro: zipper noise. 5 ms es
// bastante rápido para seguir un barrido de mano y sobra para tapar el
// escalón de un bloque (~2.9 ms a 44.1 kHz); es el mismo orden que ya usan
// AutofilterUnit/GateUnit para su ataque (timeCoef(0.005, sr) en effects.ts).
export const COEF_SMOOTH_SECONDS = 0.005;

/**
 * De dónde viene el valor nuevo de un coeficiente. Son DOS clases de llamante
 * con necesidades OPUESTAS, y por eso hay que declararlo al construir el
 * filtro en vez de decidirlo llamada a llamada:
 *
 * - `'per-block'` (por defecto) — el kernel empuja `setParams()` UNA vez por
 *   bloque (MAX_BLOCK = 128 muestras): automatización, LFO sobre un EQ, la
 *   perilla girando. Lo que llega es una escalera, y el suavizado de arriba es
 *   el que rellena los escalones. Sin él: zipper noise. Aquí el suavizado NO
 *   se toca.
 * - `'per-sample'` — el llamante ya calcula el valor muestra a muestra desde
 *   algo continuo (el ADSR de filtro de SynthVoice/PrismaVoice, el LFO + el
 *   seguidor de envolvente de AutofilterUnit). No hay escalón que rellenar: lo
 *   único que aporta el one-pole de 5 ms es RETRASO, apilado encima de una
 *   envolvente cuyo ataque por defecto también son 5 ms. Es lo que le comía el
 *   punch al pluck del Orbit Synth: medido a 44,1 kHz, el corte llegaba al
 *   90 % del brillo en 6,37 ms en vez de los 3,42 ms de la referencia sin
 *   suavizar, y en el render del fixture `inst-synth-sweep` en 8,03 ms en vez
 *   de 5,42 (ver `test/dsp-per-sample-smoothing.test.ts`, que lo mide con
 *   estas mismas clases).
 *
 * Ojo, y es la parte que se pierde si no queda escrita: un filtro
 * `'per-sample'` deja de amortiguar a SU llamante, así que el llamante se hace
 * cargo de suavizar los parámetros que SÍ le llegan por bloque. SynthVoice y
 * PrismaVoice no tienen ninguno (su cutoff/resonancia se fijan al nacer la voz
 * y no se vuelven a tocar: `pushInstrumentParams` de kernel-core.ts solo
 * alcanza a PluginVoice), pero AutofilterUnit sí —su `cutoff`/`resonance`
 * salen de `setParams()`— y por eso desliza esos dos él mismo antes de
 * multiplicarlos por su modulación. Ver `AutofilterUnit.process` en effects.ts.
 *
 * Lo que NO es esto: la guarda de umbral del 0,2 % que rodea a esas llamadas.
 * Esa ahorra CPU cuando el corte está quieto y está bien puesta, pero está
 * medido que durante un ataque de 5 ms el corte se mueve más del 0,2 % en
 * casi todas las muestras, así que no quitaba ni un microsegundo de retraso.
 * Son cosas distintas y las dos siguen ahí.
 *
 * El mecanismo, a propósito, es que `smoothCoef` se quede en 0: la línea de
 * `tick()` que desliza (`v = target + coef * (v - target)`) pasa a ser la
 * identidad `v = target`, sin ramas nuevas en el bucle de audio ni una
 * segunda copia de las fórmulas de coeficientes que mantener en sincronía.
 *
 * Quién lo pide hoy: los tres SVF de SynthVoice, PrismaVoice y AutofilterUnit.
 * `Biquad` acepta el modo por simetría y porque el próximo llamante por
 * muestra no tiene por qué redescubrir esto, pero HOY no lo usa nadie, y no es
 * un descuido: los dos biquads que parecen candidatos no lo son. Los del
 * `FormantOsc` de prisma-voice.ts reciben la vocal cuantizada a 1/64 —una
 * escalera, justo lo que el suavizado rellena— y los `Allpass1` del phaser los
 * mueve un LFO de ~1 s, donde 5 ms de retraso sobre la muesca no se oyen
 * mientras que `depth`/`stages` sí llegan por bloque.
 */
export type CoefSource = 'per-block' | 'per-sample';

// Flush de denormales (mismo mecanismo que reverb.ts, y por la misma razón:
// el estado recursivo de estos tres filtros decae hacia cero sin llegar
// nunca cuando la nota suelta o el efecto se queda en silencio). Biquad es
// StripEq (kernel-core.ts:2469-2499) y corre en CADA canal del mixer todo el
// tiempo — el peor caso aquí no es un efecto ocasional, es el EQ por
// defecto de cada pista. Medido (ver packages/engine/test/dsp-denormal.test.ts
// y el benchmark aparte): un Biquad resonante (Q=8) sin flush, tras soltar la
// señal, no solo pasa por denormal — con dos polos complejos el estado
// entra en un CICLO LÍMITE dentro del rango subnormal de float64 y se queda
// ahí para siempre (jamás llega a 0 exacto), costando ~5-9x el ns/muestra
// base de forma indefinida. Con esta DC el punto fijo al que converge —
// eps/(1+a1+a2) en Biquad, eps/(2g) en SVF, eps/(1+a) en Allpass1— se midió
// numéricamente contra el rango real de frecuencia/Q del motor: el peor caso
// encontrado (highShelf a 1 Hz con -18 dB, muy por fuera de lo que expone la
// UI) da ~1.6e-12, 27 000 veces por debajo del piso de 24 bits (~6e-8).
const ANTI_DENORMAL = 1e-20;

/** La resonancia que leen `SVF.processGuarded` y `processSetAtPair`. Un solo hilo: se escribe justo antes de llamarlos. */
export const GUARDED_RES = new Float64Array(1);

export class SVF {
  private ic1eq = 0;
  private ic2eq = 0;
  // g y k son los parámetros TPT (frecuencia prewarpeada y 1/Q), no
  // coeficientes crudos de un biquad de forma directa: la estructura TPT de
  // Zavalishin es incondicionalmente estable para cualquier g,k > 0 (viene de
  // integrar un prototipo analógico pasivo por trapecio), así que deslizar g
  // y k linealmente jamás cruza un estado inestable — no hay "hueco" que
  // evitar, a diferencia de un biquad de forma directa.
  private g = 0;
  private k = 1;
  private gTarget = 0;
  private kTarget = 1;
  private smoothCoef = 0;
  private primed = false;
  /**
   * Denominador `1 + g·(g + k)` de `tick()` y los g/k con los que se calculó.
   * Con el corte quieto (lo normal entre dos `set()`, y siempre una vez
   * terminado el deslizamiento) g y k no cambian, y recalcularlo por muestra
   * era una multiplicación, una suma y —lo caro— nada que ganar. Se guarda la
   * MISMA expresión, no su inverso: dividir por `den` da el mismo bit que
   * dividir por la expresión en línea; multiplicar por `1/den`, no.
   */
  private den = 1;
  private denG = 0;
  private denK = 1;
  /** Último corte que pasó la guarda de `processGuarded` (-1 = ninguno). */
  private guardCut = -1;
  /** Ver `CoefSource`: false = el llamante ya modula por muestra, no suavizar. */
  private readonly smooths: boolean;

  constructor(source: CoefSource = 'per-block') {
    this.smooths = source !== 'per-sample';
  }

  /** res 0..1 → Q 0.5..10. */
  set(cutoff: number, res: number, sr: number): void {
    const fc = Math.min(cutoff, sr * 0.49);
    this.gTarget = Math.tan(Math.PI * (fc / sr));
    const q = 0.5 + res * 9.5;
    this.kTarget = 1 / q;
    // Con un llamante por muestra `smoothCoef` se queda en 0 y `tick()` copia
    // el objetivo tal cual; de paso se ahorra este `Math.exp` por MUESTRA, que
    // es justo el que la guarda del 0,2 % venía esquivando a duras penas.
    if (!this.smooths) return;
    this.smoothCoef = timeCoef(COEF_SMOOTH_SECONDS, sr);
    // La primera vez que se configura, aplica de una: no hay "antes" del que
    // deslizar, y así un filtro recién creado responde desde la muestra 0
    // (nada de fundido de entrada en cada nota o en un one-shot de medición).
    if (!this.primed) {
      this.g = this.gTarget;
      this.k = this.kTarget;
      this.primed = true;
    }
  }

  reset(): void {
    this.ic1eq = 0;
    this.ic2eq = 0;
  }

  /** El próximo `processGuarded` recalcula aunque el corte siga donde estaba: lo que cambió es la resonancia. */
  forgetGuard(): void {
    this.guardCut = -1;
  }

  /** Vacío y ya en sus coeficientes de ahora: sin historia no hay desde dónde deslizarse. */
  restart(): void {
    this.reset();
    this.g = this.gTarget;
    this.k = this.kTarget;
  }

  /** type: 0 LP, 1 HP, 2 BP, 3 notch. */
  tick(x: number, type: number): number {
    // `smoothCoef` = 0 (llamante por muestra) deja estas dos líneas en la
    // identidad: g = gTarget, k = kTarget.
    //
    // Si g y k YA están en su objetivo, el deslizamiento da exactamente el
    // mismo valor (gT + c·0 = gT), así que se salta: es el caso de casi todas
    // las muestras. Saltarlo no cambia ni un bit, y el test
    // `prisma-bitexact.test.ts` + el golden lo vigilan.
    let g = this.g;
    let k = this.k;
    if (g !== this.gTarget || k !== this.kTarget) {
      g = this.g = this.gTarget + this.smoothCoef * (g - this.gTarget);
      k = this.k = this.kTarget + this.smoothCoef * (k - this.kTarget);
    }
    if (g !== this.denG || k !== this.denK) {
      this.den = 1 + g * (g + k);
      this.denG = g;
      this.denK = k;
    }
    const v1 = (this.ic1eq + g * (x - this.ic2eq)) / this.den;
    const v2 = this.ic2eq + g * v1;
    this.ic1eq = 2 * v1 - this.ic1eq + ANTI_DENORMAL;
    this.ic2eq = 2 * v2 - this.ic2eq;
    switch (type | 0) {
      case 1: return x - k * v1 - v2;
      case 2: return v1;
      // Notch = LP + HP = x - k·v1. El BP (v1) tiene ganancia Q en resonancia,
      // así que restar v1 CRUDO amplificaba la banda en vez de vaciarla (a res
      // alta salía un pico de +19 dB donde debía haber una muesca).
      case 3: return x - k * v1;
      default: return v2;
    }
  }

  /**
   * `buf[j] = tick(buf[j], type)` para UNA muestra, sin que cruce un double la
   * llamada (ver `Biquad.tickAt`). Para el llamante que tiene que intercalar
   * un `set()` entre muestras con una lógica que no es la de
   * `processGuarded`/`processSetAt` (AutofilterUnit). Mismas cuentas que `tick`.
   */
  tickAt(buf: Float64Array, j: number, type: number): void {
    let g = this.g;
    let k = this.k;
    if (g !== this.gTarget || k !== this.kTarget) {
      g = this.g = this.gTarget + this.smoothCoef * (g - this.gTarget);
      k = this.k = this.kTarget + this.smoothCoef * (k - this.kTarget);
    }
    if (g !== this.denG || k !== this.denK) {
      this.den = 1 + g * (g + k);
      this.denG = g;
      this.denK = k;
    }
    const x = buf[j]!;
    const v1 = (this.ic1eq + g * (x - this.ic2eq)) / this.den;
    const v2 = this.ic2eq + g * v1;
    this.ic1eq = 2 * v1 - this.ic1eq + ANTI_DENORMAL;
    this.ic2eq = 2 * v2 - this.ic2eq;
    const t = type | 0;
    buf[j] = t === 1 ? x - k * v1 - v2 : t === 2 ? v1 : t === 3 ? x - k * v1 : v2;
  }

  /**
   * `set(cut[j], res, sr)` cuando `cut[j]` no es NaN, y luego
   * `buf[j] = tick(buf[j], type)`, para cada j de `from..to`. Para el
   * llamante que ya decidió él (con su propia guarda) en qué muestras se
   * mueve el corte: PrismaVoice, que lleva el mismo corte a dos filtros.
   * Mismo orden de operaciones que `set` + `tick` a mano, sin que cruce un
   * double la llamada por muestra.
   */
  processSetAt(
    buf: Float64Array,
    cut: Float64Array,
    from: number,
    to: number,
    type: number,
    res: number,
    sr: number,
  ): void {
    const t = type | 0;
    let gT = this.gTarget;
    let kT = this.kTarget;
    let c = this.smoothCoef;
    let g = this.g;
    let k = this.k;
    let den = this.den;
    let denG = this.denG;
    let denK = this.denK;
    let ic1eq = this.ic1eq;
    let ic2eq = this.ic2eq;
    for (let j = from; j < to; j++) {
      const want = cut[j]!;
      if (!Number.isNaN(want)) {
        // El `set()` de verdad, como en `processGuarded` (y por lo mismo).
        this.g = g;
        this.k = k;
        this.set(want, res, sr);
        gT = this.gTarget;
        kT = this.kTarget;
        c = this.smoothCoef;
        g = this.g;
        k = this.k;
      }
      // = tick(buf[j], type)
      if (g !== gT || k !== kT) {
        g = gT + c * (g - gT);
        k = kT + c * (k - kT);
      }
      if (g !== denG || k !== denK) {
        den = 1 + g * (g + k);
        denG = g;
        denK = k;
      }
      const x = buf[j]!;
      const v1 = (ic1eq + g * (x - ic2eq)) / den;
      const v2 = ic2eq + g * v1;
      ic1eq = 2 * v1 - ic1eq + ANTI_DENORMAL;
      ic2eq = 2 * v2 - ic2eq;
      buf[j] = t === 1 ? x - k * v1 - v2 : t === 2 ? v1 : t === 3 ? x - k * v1 : v2;
    }
    this.gTarget = gT;
    this.kTarget = kT;
    this.smoothCoef = c;
    this.g = g;
    this.k = k;
    this.den = den;
    this.denG = denG;
    this.denK = denK;
    this.ic1eq = ic1eq;
    this.ic2eq = ic2eq;
  }

  /**
   * Para el llamante que mueve el corte por muestra (el ADSR de filtro del
   * synth): `cut[j]` es el corte que pide en la muestra j. Hace, en este orden
   * y dentro del mismo bucle, lo que el llamante hacía a mano con `set` y
   * `tick`:
   *
   *   si cut[j] se movió más de un 0,2 % desde el último que pasó → set(cut[j], res, sr)
   *   buf[j] = tick(buf[j], type)
   *
   * La guarda del 0,2 % es la de voices.ts/prisma-voice.ts/AutofilterUnit y
   * ahora vive aquí, con su `-1` inicial. `cut[j]` NaN no pasa nunca la guarda
   * (sirve para «este no toca»). Las cuentas de `tick` van escritas en el
   * bucle para que no cruce ningún double una llamada por muestra; `res` se deja
   * en `GUARDED_RES[0]` para que tampoco cruce ninguno por bloque.
   */
  processGuarded(
    buf: Float64Array,
    cut: Float64Array,
    from: number,
    to: number,
    type: number,
    sr: number,
  ): void {
    const res = GUARDED_RES[0]!;
    const t = type | 0;
    let guard = this.guardCut;
    let gT = this.gTarget;
    let kT = this.kTarget;
    let c = this.smoothCoef;
    let g = this.g;
    let k = this.k;
    let den = this.den;
    let denG = this.denG;
    let denK = this.denK;
    let ic1eq = this.ic1eq;
    let ic2eq = this.ic2eq;
    for (let j = from; j < to; j++) {
      const want = cut[j]!;
      if (want > guard * 1.002 || want < guard * 0.998) {
        guard = want;
        // El `set()` de verdad (y no sus cuentas copiadas aquí): así quien
        // vigila `SVF.prototype.set` —dsp-per-sample-smoothing.test.ts cuenta
        // cuántas veces salta la guarda— lo sigue viendo. Es pequeño y aquí
        // monomórfico, así que el JIT lo inlinea. `set` puede tocar g/k (al
        // cebarse), por eso se sincronizan antes y después.
        this.g = g;
        this.k = k;
        this.set(want, res, sr);
        gT = this.gTarget;
        kT = this.kTarget;
        c = this.smoothCoef;
        g = this.g;
        k = this.k;
      }
      // = tick(buf[j], type)
      if (g !== gT || k !== kT) {
        g = gT + c * (g - gT);
        k = kT + c * (k - kT);
      }
      if (g !== denG || k !== denK) {
        den = 1 + g * (g + k);
        denG = g;
        denK = k;
      }
      const x = buf[j]!;
      const v1 = (ic1eq + g * (x - ic2eq)) / den;
      const v2 = ic2eq + g * v1;
      ic1eq = 2 * v1 - ic1eq + ANTI_DENORMAL;
      ic2eq = 2 * v2 - ic2eq;
      buf[j] = t === 1 ? x - k * v1 - v2 : t === 2 ? v1 : t === 3 ? x - k * v1 : v2;
    }
    this.guardCut = guard;
    this.gTarget = gT;
    this.kTarget = kT;
    this.smoothCoef = c;
    this.g = g;
    this.k = k;
    this.den = den;
    this.denG = denG;
    this.denK = denK;
    this.ic1eq = ic1eq;
    this.ic2eq = ic2eq;
  }

  /**
   * `tick(buf[j], type)` para cada muestra de `buf[from..to)`, en sitio y con el
   * cuerpo escrito dentro del bucle (ver `Biquad.processBlock`: es por la
   * basura de doubles empaquetados). Solo para llamantes que no tocan el
   * corte dentro del bloque; el que lo mueve por muestra usa `tick`.
   */
  processBlock(buf: Float64Array, from: number, to: number, type: number): void {
    const gT = this.gTarget;
    const kT = this.kTarget;
    const c = this.smoothCoef;
    const t = type | 0;
    let g = this.g;
    let k = this.k;
    let den = this.den;
    let denG = this.denG;
    let denK = this.denK;
    let ic1eq = this.ic1eq;
    let ic2eq = this.ic2eq;
    for (let j = from; j < to; j++) {
      if (g !== gT || k !== kT) {
        g = gT + c * (g - gT);
        k = kT + c * (k - kT);
      }
      if (g !== denG || k !== denK) {
        den = 1 + g * (g + k);
        denG = g;
        denK = k;
      }
      const x = buf[j]!;
      const v1 = (ic1eq + g * (x - ic2eq)) / den;
      const v2 = ic2eq + g * v1;
      ic1eq = 2 * v1 - ic1eq + ANTI_DENORMAL;
      ic2eq = 2 * v2 - ic2eq;
      buf[j] = t === 1 ? x - k * v1 - v2 : t === 2 ? v1 : t === 3 ? x - k * v1 : v2;
    }
    this.g = g;
    this.k = k;
    this.den = den;
    this.denG = denG;
    this.denK = denK;
    this.ic1eq = ic1eq;
    this.ic2eq = ic2eq;
  }

  /** ¿`o` está en el mismo punto que este (coeficientes, objetivo y rampa)? */
  private inStep(o: SVF): boolean {
    return (
      this.g === o.g && this.k === o.k && this.gTarget === o.gTarget && this.kTarget === o.kTarget &&
      this.smoothCoef === o.smoothCoef && this.smooths === o.smooths && this.primed === o.primed &&
      this.den === o.den && this.denG === o.denG && this.denK === o.denK
    );
  }

  /** Deja en `o` los coeficientes de este (no su señal). */
  private shareCoefs(o: SVF): void {
    o.g = this.g;
    o.k = this.k;
    o.gTarget = this.gTarget;
    o.kTarget = this.kTarget;
    o.smoothCoef = this.smoothCoef;
    o.primed = this.primed;
    o.den = this.den;
    o.denG = this.denG;
    o.denK = this.denK;
  }

  /**
   * `processSetAt` del par L/R en UN bucle: `this` filtra `bufL` y `right`
   * `bufR`, con los mismos cortes. Los dos canales no se tocan entre sí, así
   * que el resultado es el de las dos pasadas, bit a bit; lo que cambia es la
   * espera. Cada muestra depende de la anterior (con una división en medio) y
   * la CPU se pasaba el bucle esperándola: con L y R a la vez, esa espera la
   * llena el otro canal. Medido: 24 → 12 ns por muestra estéreo. De paso los
   * coeficientes, que son los mismos, se calculan una vez.
   */
  processSetAtPair(
    right: SVF,
    bufL: Float64Array,
    bufR: Float64Array,
    cut: Float64Array,
    from: number,
    to: number,
    type: number,
    sr: number,
  ): void {
    const res = GUARDED_RES[0]!;
    if (!this.inStep(right)) {
      this.processSetAt(bufL, cut, from, to, type, res, sr);
      right.processSetAt(bufR, cut, from, to, type, res, sr);
      return;
    }
    const t = type | 0;
    let gT = this.gTarget;
    let kT = this.kTarget;
    let c = this.smoothCoef;
    let g = this.g;
    let k = this.k;
    let den = this.den;
    let denG = this.denG;
    let denK = this.denK;
    let l1 = this.ic1eq;
    let l2 = this.ic2eq;
    let r1 = right.ic1eq;
    let r2 = right.ic2eq;
    for (let j = from; j < to; j++) {
      const want = cut[j]!;
      if (!Number.isNaN(want)) {
        this.g = g;
        this.k = k;
        this.set(want, res, sr);
        gT = this.gTarget;
        kT = this.kTarget;
        c = this.smoothCoef;
        g = this.g;
        k = this.k;
      }
      if (g !== gT || k !== kT) {
        g = gT + c * (g - gT);
        k = kT + c * (k - kT);
      }
      if (g !== denG || k !== denK) {
        den = 1 + g * (g + k);
        denG = g;
        denK = k;
      }
      const x = bufL[j]!;
      const y = bufR[j]!;
      const v1 = (l1 + g * (x - l2)) / den;
      const w1 = (r1 + g * (y - r2)) / den;
      const v2 = l2 + g * v1;
      const w2 = r2 + g * w1;
      l1 = 2 * v1 - l1 + ANTI_DENORMAL;
      r1 = 2 * w1 - r1 + ANTI_DENORMAL;
      l2 = 2 * v2 - l2;
      r2 = 2 * w2 - r2;
      if (t === 0) {
        bufL[j] = v2;
        bufR[j] = w2;
      } else {
        bufL[j] = t === 1 ? x - k * v1 - v2 : t === 2 ? v1 : t === 3 ? x - k * v1 : v2;
        bufR[j] = t === 1 ? y - k * w1 - w2 : t === 2 ? w1 : t === 3 ? y - k * w1 : w2;
      }
    }
    this.gTarget = gT;
    this.kTarget = kT;
    this.smoothCoef = c;
    this.g = g;
    this.k = k;
    this.den = den;
    this.denG = denG;
    this.denK = denK;
    this.shareCoefs(right);
    this.ic1eq = l1;
    this.ic2eq = l2;
    right.ic1eq = r1;
    right.ic2eq = r2;
  }

  /** `processBlock` del par L/R en un bucle. Mismo porqué que `processSetAtPair`. */
  processPair(right: SVF, bufL: Float64Array, bufR: Float64Array, from: number, to: number, type: number): void {
    const g = this.g;
    const k = this.k;
    // Corte quieto y los dos a la par: es casi siempre. Si no, por separado.
    if (g !== this.gTarget || k !== this.kTarget || !this.inStep(right)) {
      this.processBlock(bufL, from, to, type);
      right.processBlock(bufR, from, to, type);
      return;
    }
    // El primer bloque de una voz llega con `den` sin calcular: se calcula
    // aquí, y no en el camino de arriba, que por raro corre sin optimizar.
    if (g !== this.denG || k !== this.denK) {
      this.den = 1 + g * (g + k);
      this.denG = g;
      this.denK = k;
      this.shareCoefs(right);
    }
    const den = this.den;
    const t = type | 0;
    let l1 = this.ic1eq;
    let l2 = this.ic2eq;
    let r1 = right.ic1eq;
    let r2 = right.ic2eq;
    for (let j = from; j < to; j++) {
      const x = bufL[j]!;
      const y = bufR[j]!;
      const v1 = (l1 + g * (x - l2)) / den;
      const w1 = (r1 + g * (y - r2)) / den;
      const v2 = l2 + g * v1;
      const w2 = r2 + g * w1;
      l1 = 2 * v1 - l1 + ANTI_DENORMAL;
      r1 = 2 * w1 - r1 + ANTI_DENORMAL;
      l2 = 2 * v2 - l2;
      r2 = 2 * w2 - r2;
      bufL[j] = t === 1 ? x - k * v1 - v2 : t === 2 ? v1 : t === 3 ? x - k * v1 : v2;
      bufR[j] = t === 1 ? y - k * w1 - w2 : t === 2 ? w1 : t === 3 ? y - k * w1 : w2;
    }
    this.ic1eq = l1;
    this.ic2eq = l2;
    right.ic1eq = r1;
    right.ic2eq = r2;
  }
}

/**
 * Biquad transposed direct form II.
 *
 * Los coeficientes vivos (b0..a2, públicos) se deslizan hacia el objetivo
 * calculado por cada diseño (lowpass/highpass/peaking/…) en vez de aplicarse
 * de golpe. Es seguro interpolarlos EN CRUDO —sin pasar por frecuencia/Q—
 * porque la región de estabilidad de un biquad normalizado (a0=1) es el
 * triángulo clásico |a2|<1, |a1|<1+a2, y un triángulo es convexo: cualquier
 * combinación lineal entre dos coeficientes estables cae dentro del mismo
 * triángulo, nunca fuera. Como las fórmulas RBJ (Q>0) siempre producen un
 * punto estable, deslizar linealmente entre dos diseños válidos no puede
 * pasar por un estado inestable en ningún punto del camino.
 */
export class Biquad {
  b0 = 1; b1 = 0; b2 = 0; a1 = 0; a2 = 0;
  private b0T = 1; private b1T = 0; private b2T = 0; private a1T = 0; private a2T = 0;
  private z1 = 0;
  private z2 = 0;
  private smoothCoef = 0;
  private primed = false;
  /** Ver `CoefSource`: false = el llamante ya modula por muestra, no suavizar. */
  private readonly smooths: boolean;

  constructor(source: CoefSource = 'per-block') {
    this.smooths = source !== 'per-sample';
  }

  reset(): void {
    this.z1 = 0;
    this.z2 = 0;
  }

  /** Vacío y ya en sus coeficientes de ahora: sin historia no hay desde dónde deslizarse. */
  restart(): void {
    this.reset();
    this.b0 = this.b0T; this.b1 = this.b1T; this.b2 = this.b2T;
    this.a1 = this.a1T; this.a2 = this.a2T;
  }

  tick(x: number): number {
    // c = 0 (llamante por muestra) deja las cinco líneas de abajo en la
    // identidad: el coeficiente vivo ES el objetivo.
    //
    // Con los cinco ya en su objetivo —un EQ quieto, que es casi siempre: el
    // deslizamiento llega al objetivo EXACTO en unos miles de muestras y ahí
    // se queda— el deslizamiento devuelve lo mismo (T + c·0 = T), así que se
    // salta. No cambia ni un bit; lo vigilan el golden y
    // `prisma-bitexact.test.ts`.
    if (
      this.b0 !== this.b0T ||
      this.b1 !== this.b1T ||
      this.b2 !== this.b2T ||
      this.a1 !== this.a1T ||
      this.a2 !== this.a2T
    ) {
      const c = this.smoothCoef;
      this.b0 = this.b0T + c * (this.b0 - this.b0T);
      this.b1 = this.b1T + c * (this.b1 - this.b1T);
      this.b2 = this.b2T + c * (this.b2 - this.b2T);
      this.a1 = this.a1T + c * (this.a1 - this.a1T);
      this.a2 = this.a2T + c * (this.a2 - this.a2T);
    }
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2 + ANTI_DENORMAL;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }

  /**
   * `tick` sobre `buf[from..to)`, en sitio, con el cuerpo de `tick` escrito dentro
   * del bucle: las MISMAS operaciones en el mismo orden, con coeficientes y
   * estado en variables locales y guardados al final.
   *
   * Existe por la basura, no por la velocidad. Un `tick(x)` que el JIT no
   * inlinea —y en un bucle con cuatro o diez filtros (EQ, vinilo, tono de
   * Prisma) no los inlinea todos: se acaba el presupuesto— empaqueta `x` y
   * el valor de vuelta en un HeapNumber nuevo por muestra. Medido con el
   * perfilador de heap (`alloc-dsp-heap-v1.test.ts`): ~3 MB/s por cada par
   * L/R de biquads. Aquí no cruza ningún double una llamada. El buffer es
   * `Float64Array` a propósito: entre dos etapas el valor no se redondea a
   * float32, igual que cuando iba en una variable local.
   */
  processBlock(buf: Float64Array, from: number, to: number): void {
    const c = this.smoothCoef;
    const b0T = this.b0T, b1T = this.b1T, b2T = this.b2T, a1T = this.a1T, a2T = this.a2T;
    let b0 = this.b0, b1 = this.b1, b2 = this.b2, a1 = this.a1, a2 = this.a2;
    let z1 = this.z1;
    let z2 = this.z2;
    for (let j = from; j < to; j++) {
      if (b0 !== b0T || b1 !== b1T || b2 !== b2T || a1 !== a1T || a2 !== a2T) {
        b0 = b0T + c * (b0 - b0T);
        b1 = b1T + c * (b1 - b1T);
        b2 = b2T + c * (b2 - b2T);
        a1 = a1T + c * (a1 - a1T);
        a2 = a2T + c * (a2 - a2T);
      }
      const x = buf[j]!;
      const y = b0 * x + z1;
      z1 = b1 * x - a1 * y + z2 + ANTI_DENORMAL;
      z2 = b2 * x - a2 * y;
      buf[j] = y;
    }
    this.b0 = b0; this.b1 = b1; this.b2 = b2; this.a1 = a1; this.a2 = a2;
    this.z1 = z1;
    this.z2 = z2;
  }

  /** ¿Coeficientes vivos ya en su objetivo? (Un EQ quieto: casi siempre.) */
  get settled(): boolean {
    return (
      this.b0 === this.b0T && this.b1 === this.b1T && this.b2 === this.b2T &&
      this.a1 === this.a1T && this.a2 === this.a2T
    );
  }

  /**
   * `processBlock` del par L/R en UN bucle: `this` filtra `bufL` y `right`
   * `bufR`. Bit a bit lo mismo que las dos pasadas (los canales no se tocan);
   * con los dos a la vez la CPU aprovecha la espera de la recursión de uno
   * para calcular el otro: 6,5 → 4 ns por muestra estéreo. Con los
   * coeficientes en rampa o distintos entre lados, las dos pasadas de siempre.
   */
  processPair(right: Biquad, bufL: Float64Array, bufR: Float64Array, from: number, to: number): void {
    const b0 = this.b0, b1 = this.b1, b2 = this.b2, a1 = this.a1, a2 = this.a2;
    if (
      !this.settled || !right.settled ||
      b0 !== right.b0 || b1 !== right.b1 || b2 !== right.b2 || a1 !== right.a1 || a2 !== right.a2
    ) {
      this.processBlock(bufL, from, to);
      right.processBlock(bufR, from, to);
      return;
    }
    let l1 = this.z1;
    let l2 = this.z2;
    let r1 = right.z1;
    let r2 = right.z2;
    for (let j = from; j < to; j++) {
      const x = bufL[j]!;
      const u = bufR[j]!;
      const y = b0 * x + l1;
      const v = b0 * u + r1;
      l1 = b1 * x - a1 * y + l2 + ANTI_DENORMAL;
      r1 = b1 * u - a1 * v + r2 + ANTI_DENORMAL;
      l2 = b2 * x - a2 * y;
      r2 = b2 * u - a2 * v;
      bufL[j] = y;
      bufR[j] = v;
    }
    this.z1 = l1;
    this.z2 = l2;
    right.z1 = r1;
    right.z2 = r2;
  }

  /**
   * `buf[j] = tick(buf[j])`, con el cuerpo de `tick` dentro. Para el llamante
   * que NO puede ir por bloques porque intercala otra cosa entre muestra y
   * muestra (el autotune, que detecta tono a mitad de bucle): el valor entra
   * y sale por el buffer, así que aunque esta llamada no se inlinee no se
   * empaqueta ningún double (ver `processBlock`).
   */
  tickAt(buf: Float64Array, j: number): void {
    if (
      this.b0 !== this.b0T ||
      this.b1 !== this.b1T ||
      this.b2 !== this.b2T ||
      this.a1 !== this.a1T ||
      this.a2 !== this.a2T
    ) {
      const c = this.smoothCoef;
      this.b0 = this.b0T + c * (this.b0 - this.b0T);
      this.b1 = this.b1T + c * (this.b1 - this.b1T);
      this.b2 = this.b2T + c * (this.b2 - this.b2T);
      this.a1 = this.a1T + c * (this.a1 - this.a1T);
      this.a2 = this.a2T + c * (this.a2 - this.a2T);
    }
    const x = buf[j]!;
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2 + ANTI_DENORMAL;
    this.z2 = this.b2 * x - this.a2 * y;
    buf[j] = y;
  }

  /** Fija el objetivo (y, la primera vez, el valor vivo) y arma el deslizamiento. */
  private commit(sr: number): this {
    if (!this.smooths) return this;
    this.smoothCoef = timeCoef(COEF_SMOOTH_SECONDS, sr);
    if (!this.primed) {
      this.b0 = this.b0T; this.b1 = this.b1T; this.b2 = this.b2T;
      this.a1 = this.a1T; this.a2 = this.a2T;
      this.primed = true;
    }
    return this;
  }

  /** Copia el objetivo (y el vivo, y el ritmo de deslizamiento) de `o`, para
   * mantener un par L/R en el mismo punto exacto de la rampa. */
  copyFrom(o: Biquad): void {
    this.b0 = o.b0; this.b1 = o.b1; this.b2 = o.b2;
    this.a1 = o.a1; this.a2 = o.a2;
    this.b0T = o.b0T; this.b1T = o.b1T; this.b2T = o.b2T;
    this.a1T = o.a1T; this.a2T = o.a2T;
    // El ritmo de deslizamiento SÍ se copia, pero no el permiso: si este
    // biquad se declaró `'per-sample'`, copiar el `smoothCoef` de un hermano
    // por bloque le devolvería el suavizado por la puerta de atrás.
    this.smoothCoef = this.smooths ? o.smoothCoef : 0;
    this.primed = o.primed;
  }

  // ── Coeficientes RBJ (Audio EQ Cookbook) ──────────────────────────────────

  lowpass(f: number, q: number, sr: number): this {
    const w = (2 * Math.PI * Math.min(f, sr * 0.49)) / sr;
    const cw = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    this.b0T = ((1 - cw) / 2) / a0;
    this.b1T = (1 - cw) / a0;
    this.b2T = this.b0T;
    this.a1T = (-2 * cw) / a0;
    this.a2T = (1 - alpha) / a0;
    return this.commit(sr);
  }

  highpass(f: number, q: number, sr: number): this {
    const w = (2 * Math.PI * Math.min(f, sr * 0.49)) / sr;
    const cw = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    this.b0T = ((1 + cw) / 2) / a0;
    this.b1T = (-(1 + cw)) / a0;
    this.b2T = this.b0T;
    this.a1T = (-2 * cw) / a0;
    this.a2T = (1 - alpha) / a0;
    return this.commit(sr);
  }

  peaking(f: number, db: number, q: number, sr: number): this {
    const A = Math.pow(10, db / 40);
    const w = (2 * Math.PI * Math.min(f, sr * 0.49)) / sr;
    const cw = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha / A;
    this.b0T = (1 + alpha * A) / a0;
    this.b1T = (-2 * cw) / a0;
    this.b2T = (1 - alpha * A) / a0;
    this.a1T = (-2 * cw) / a0;
    this.a2T = (1 - alpha / A) / a0;
    return this.commit(sr);
  }

  lowShelf(f: number, db: number, sr: number): this {
    const A = Math.pow(10, db / 40);
    const w = (2 * Math.PI * Math.min(f, sr * 0.49)) / sr;
    const cw = Math.cos(w);
    const sw = Math.sin(w);
    const S = 1;
    const alpha = (sw / 2) * Math.sqrt((A + 1 / A) * (1 / S - 1) + 2);
    const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
    const a0 = A + 1 + (A - 1) * cw + twoSqrtAAlpha;
    this.b0T = (A * (A + 1 - (A - 1) * cw + twoSqrtAAlpha)) / a0;
    this.b1T = (2 * A * (A - 1 - (A + 1) * cw)) / a0;
    this.b2T = (A * (A + 1 - (A - 1) * cw - twoSqrtAAlpha)) / a0;
    this.a1T = (-2 * (A - 1 + (A + 1) * cw)) / a0;
    this.a2T = (A + 1 + (A - 1) * cw - twoSqrtAAlpha) / a0;
    return this.commit(sr);
  }

  highShelf(f: number, db: number, sr: number): this {
    const A = Math.pow(10, db / 40);
    const w = (2 * Math.PI * Math.min(f, sr * 0.49)) / sr;
    const cw = Math.cos(w);
    const sw = Math.sin(w);
    const S = 1;
    const alpha = (sw / 2) * Math.sqrt((A + 1 / A) * (1 / S - 1) + 2);
    const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
    const a0 = A + 1 - (A - 1) * cw + twoSqrtAAlpha;
    this.b0T = (A * (A + 1 + (A - 1) * cw + twoSqrtAAlpha)) / a0;
    this.b1T = (-2 * A * (A - 1 + (A + 1) * cw)) / a0;
    this.b2T = (A * (A + 1 + (A - 1) * cw - twoSqrtAAlpha)) / a0;
    this.a1T = (2 * (A - 1 - (A + 1) * cw)) / a0;
    this.a2T = (A + 1 - (A - 1) * cw - twoSqrtAAlpha) / a0;
    return this.commit(sr);
  }
}

/**
 * Allpass de primer orden (phaser). El coeficiente `a` vive siempre en
 * (-1, 1) —es tan((0,π/2)) mapeado por (t-1)/(t+1)—, un intervalo convexo, así
 * que deslizarlo en crudo tampoco puede pasar por un valor inestable.
 */
export class Allpass1 {
  private z = 0;
  a = 0;
  private aTarget = 0;
  private smoothCoef = 0;
  private primed = false;

  set(f: number, sr: number): void {
    const t = Math.tan((Math.PI * Math.min(f, sr * 0.49)) / sr);
    this.aTarget = (t - 1) / (t + 1);
    // El coeficiente de suavizado solo depende de `sr`: el phaser lo llamaba
    // por muestra y por etapa (8 etapas × 2 canales), recalculando el mismo
    // `Math.exp` 768 000 veces por segundo a 48 kHz.
    if (this.smoothCoef === 0) this.smoothCoef = timeCoef(COEF_SMOOTH_SECONDS, sr);
    if (!this.primed) {
      this.a = this.aTarget;
      this.primed = true;
    }
  }

  tick(x: number): number {
    this.a = this.aTarget + this.smoothCoef * (this.a - this.aTarget);
    const y = this.a * x + this.z;
    this.z = x - this.a * y + ANTI_DENORMAL;
    return y;
  }
}

/** Seguidor de envolvente (detector peak con attack/release). */
export class EnvFollower {
  value = 0;

  tick(x: number, attackCoef: number, releaseCoef: number): number {
    const a = Math.abs(x);
    const coef = a > this.value ? attackCoef : releaseCoef;
    this.value = a + coef * (this.value - a);
    // Suelo: en silencio (a = 0) el valor decae a subnormal y se queda
    // atascado en 4,9e-324 —el compresor, la puerta y el autofiltro corren en
    // cada pista también cuando no suena nada—. Bajo 1e-30 no cambia nada de
    // lo que se decide con él: el compresor trata todo lo que esté bajo 1e-6
    // como −120 dB, el umbral de la puerta queda muchos órdenes por encima y
    // en el autofiltro `env·2` < 2e-30 no mueve `Math.pow(2, …)`.
    if (this.value < 1e-30) this.value = 0;
    return this.value;
  }
}

/** Coeficiente de suavizado one-pole a partir de un tiempo en segundos. */
export function timeCoef(seconds: number, sr: number): number {
  return Math.exp(-1 / (Math.max(0.0001, seconds) * sr));
}
