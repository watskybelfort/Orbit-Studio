/**
 * Unidades de efecto del mixer. Procesan bloques L/R in-place.
 * El dry/wet (mix) lo aplica el kernel; el sidechain llega como buffers aparte.
 * Nada de alocaciones dentro de process().
 */

import type { EffectKind } from '@orbit/core';
import { AutotuneUnit } from './autotune';
import { choice } from './choice';
import { LimiterModes } from './smooth-limiter';
import { ClipUnit } from './clip';
import { DeEsserUnit } from './deesser';
import { PumpUnit } from './pump';
import { TimeFxUnit } from './time-fx';
import { DriveUnit } from './drive';
import { Ducker } from './ducker';
import { OrbitConvolver } from './convolver';
import { DelayLine } from './delayline';
import { Biquad, COEF_SMOOTH_SECONDS, EnvFollower, SVF, timeCoef } from './filters';
import { TWO_PI } from './osc';
import { Reverb } from './reverb';
import { Vinyl } from './vinyl';

export interface EffectUnit {
  /** Lo llama también una curva en cada bloque: sin alocar, y los selectores con `choice`. */
  setParams(params: Record<string, number>): void;
  setTempo?(bpm: number): void;
  /**
   * El reloj del tema, para quien va con él (DSP-22). Llega una vez, al crear la unidad, y es siempre el mismo buffer: el
   * kernel lo pone al día justo antes de cada `process`. Ver `FX_TRANSPORT`.
   */
  bindTransport?(t: Float64Array): void;
  /**
   * Una nota del canal `midiSource` del slot empieza en la muestra `at` del bloque que viene. Antes de su `process`, y ya
   * con el retraso con el que llega el audio al hueco.
   */
  hit?(at: number): void;
  /** Mezcla ella, de 0 a 1: el hueco no lo hace. Para quien gira la fase del seco. Antes de cada `process`. */
  blend?(mix: number): void;
  process(
    l: Float32Array,
    r: Float32Array,
    n: number,
    scL: Float32Array | null,
    scR: Float32Array | null,
  ): void;
  /**
   * Como recién creado con los params de ahora: sin colas, envolventes ni
   * filtros cargados. Lo llama el hilo de audio al acabar de apagarse el efecto
   * (`FxSlot.clean`): sin alocar.
   */
  reset(): void;
  /**
   * Solo los plugins de usuario, que no saben vaciarse: cambia por otra la
   * instancia que paró con algo dentro. Aloca, así que va entre bloques.
   */
  renew?(): void;
  /** Retardo que mete el efecto, en muestras. Constante mientras no cambien los params. */
  readonly latency?: number;
  /** El mayor que puede llegar a tener, si `latency` depende de los params. */
  readonly maxLatency?: number;
  /** Notas MIDI objetivo (modo MIDI): flags[0..127] = 1 si suena. Sin alocar. */
  setTargetNotes?(flags: Uint8Array): void;
  /**
   * Historial de tono desde la última llamada, en `out` (preasignado por quien
   * llama), de 4 en 4: [midiEntrada, midiObjetivo, midiSalida, sonoro(0|1)].
   * Devuelve cuántos puntos escribió (≤ out.length/4). Sin voz: midi = NaN.
   */
  readPitch?(out: Float32Array): number;
  /**
   * Lo que hizo en el último bloque: `out[at]`, la ganancia más baja (lineal, 1 = no bajó); `out[at + 1]`, su dato propio
   * (ver `MeterFrame.slotPoints`). Solo se llama si alguien mira. Sin alocar, y leyendo de un `Float64Array`: un campo con
   * decimales que se escribe en cada bloque se empaqueta.
   */
  readMeter?(out: Float64Array, at: number): void;
  /** Lo que no cabe en dos números, una vez por cuadro: hasta `SLOT_DETAIL` desde `out[at]`. Devuelve cuántos. */
  readDetail?(out: Float32Array, at: number): number;
}

/**
 * El reloj que ven los efectos: [beat de la muestra 0 del bloque, beats por muestra, 1 si el tema suena, inicio del loop,
 * largo del loop (0 = sin loop), beats por compás].
 *
 * El beat es el del AUDIO que le llega a ese hueco, que con un limitador o un Autotune por delante va tarde. Si el loop da
 * la vuelta dentro del bloque, el beat sigue de largo: quien pase de `inicio + largo` resta `largo`.
 */
export const FX_TRANSPORT = new Float64Array([0, 120 / 60 / 48000, 0, 0, 0, 4]);

const dbToLin = (db: number) => Math.pow(10, db / 20);

// Flush de denormales (mismo mecanismo que reverb.ts y filters.ts): DelayUnit,
// FlangerUnit y PhaserUnit tienen lazos de feedback estructuralmente idénticos
// a los combs de la reverb (línea de retardo + ganancia < 1 realimentada), así
// que la cola sin entrada tiene el mismo riesgo de quedarse rondando en rango
// denormal — o, peor, sin llegar nunca a 0 exacto (medido en Biquad: con dos
// estados acoplados el sistema puede caer en un ciclo límite DENTRO del rango
// subnormal que no converge solo, y se queda ahí para siempre en vez de
// decaer). DelayUnit y PhaserUnit ya heredan un piso no-nulo de su propio
// Biquad/Allpass1 en el lazo (filters.ts ya lo tapa), pero sumar aquí también
// deja el fix autocontenido en la línea de retardo misma —no depende de que
// el filtro de turno nunca cambie— y cubre a FlangerUnit, que no tiene ningún
// filtro en su lazo. El punto fijo (eps/(1-feedback), feedback máx. 0.95 en
// delay/0.9 en flanger/phaser por el ParamSpec) da ≤2e-19: muy por debajo del
// piso de 24 bits (~6e-8).
const ANTI_DENORMAL = 1e-20;

// Buffers de trabajo para los efectos que pasan la señal por varios filtros
// en cadena (EQ, delay, distorsión, tono del vinilo…). El filtro recorre el
// bloque dentro de su propia clase (`Biquad.processBlock`), así que ningún
// double cruza una llamada por muestra; en una cadena de `tick` sueltos el JIT
// no las inlineaba todas y cada una empaquetaba un HeapNumber nuevo (medido:
// ~3 MB/s por par L/R de biquads, `alloc-dsp-heap-v1.test.ts`). Son
// `Float64Array` para que entre dos etapas el valor siga siendo el double de
// antes y no se redondee a float32. Del módulo, no por efecto: los efectos se
// procesan uno detrás de otro en el mismo hilo y cada `process` los usa
// enteros antes de volver.
const FX_CHUNK = 128;
const FX_A = new Float64Array(FX_CHUNK);
const FX_B = new Float64Array(FX_CHUNK);
const FX_C = new Float64Array(FX_CHUNK);
const FX_D = new Float64Array(FX_CHUNK);
const FX_E = new Float64Array(FX_CHUNK);
const FX_F = new Float64Array(FX_CHUNK);

/*
 * Las ganancias no saltan. `setParams` llega una vez por bloque (la perilla, una
 * curva, un LFO), así que aplicar el valor nuevo de golpe es un escalón en la
 * señal: +1 dB son −18 dB del pico, un clic por bloque mientras la curva se
 * mueve. Cada unidad guarda por dónde va (`…Now`) y recorre en línea recta el
 * bloque siguiente. Quieta, el paso es 0 y las cuentas son las de siempre, bit a
 * bit. Mientras no haya procesado nada (`fresh`) no hay desde dónde ir: el valor
 * entra de una, o todo proyecto empezaría con una rampa.
 */

// ── EQ paramétrico ───────────────────────────────────────────────────────────

/**
 * Los Q de las secciones que, en cadena, dan un corte Butterworth de 12, 24, 36 y 48 dB/oct. El 0,707 del primero es el de
 * siempre: con la pendiente de fábrica el corte es el mismo, bit a bit.
 */
const CUT_Q: readonly (readonly number[])[] = [
  [0.707],
  [0.5412, 1.3066],
  [0.5176, 0.7071, 1.9319],
  [0.5098, 0.6013, 0.9, 2.5629],
];

/** Un corte de hasta cuatro secciones, para los dos canales. */
class CutFilter {
  private readonly l = CUT_Q[3]!.map(() => new Biquad());
  private readonly r = CUT_Q[3]!.map(() => new Biquad());
  private sections = 0;

  /** `slope`, de 0 a 3. `on` a falso, no filtra. */
  set(on: boolean, slope: number, hz: number, high: boolean, sr: number): void {
    const qs = CUT_Q[slope]!;
    const before = this.sections;
    this.sections = on ? qs.length : 0;
    for (let i = 0; i < this.sections; i++) {
      const l = this.l[i]!;
      if (high) l.highpass(hz, qs[i]!, sr);
      else l.lowpass(hz, qs[i]!, sr);
      this.r[i]!.copyFrom(l);
      // La primera entra como siempre; las de una pendiente que se acaba de elegir, sin lo que oyeron la última vez.
      if (i > 0 && i >= before) {
        l.restart();
        this.r[i]!.restart();
      }
    }
  }

  restart(): void {
    for (let i = 0; i < this.l.length; i++) {
      this.l[i]!.restart();
      this.r[i]!.restart();
    }
  }

  process(a: Float64Array, b: Float64Array, n: number): void {
    for (let i = 0; i < this.sections; i++) this.l[i]!.processPair(this.r[i]!, a, b, 0, n);
  }
}

class EqUnit implements EffectUnit {
  private readonly hp = new CutFilter();
  private lowL = new Biquad(); private lowR = new Biquad();
  private midL = new Biquad(); private midR = new Biquad();
  private highL = new Biquad(); private highR = new Biquad();
  private readonly lp = new CutFilter();
  /** Las bandas 6 y 7. A 0 dB no se procesan: un EQ de antes de que existieran no cambia ni un bit, ni cuesta más. */
  private mid2L = new Biquad(); private mid2R = new Biquad();
  private mid3L = new Biquad(); private mid3R = new Biquad();
  private use2 = false;
  private use3 = false;
  /** Lo que se le pide a cada sección y lo último que se le pidió, de tres en tres. */
  private readonly next = new Float64Array(21);
  private readonly seen = new Float64Array(21).fill(NaN);

  constructor(private sr: number) {}

  /**
   * ¿Cambió algo de la sección `at` desde la última vez? Un LFO mueve una perilla y aquí llega el juego entero, bloque a
   * bloque: con esto solo se recalcula lo que se movió. Pedir otra vez los mismos coeficientes daría los mismos.
   */
  private moved(at: number): boolean {
    const next = this.next;
    const seen = this.seen;
    let changed = false;
    for (let i = at; i < at + 3; i++) {
      if (next[i] === seen[i]) continue;
      seen[i] = next[i]!;
      changed = true;
    }
    return changed;
  }

  setParams(p: Record<string, number>): void {
    // A un buffer y no a locales: cada parámetro que cruza una llamada sale empaquetado, y son veintiuno por bloque.
    const v = this.next;
    v[0] = p['hpFreq'] ?? 20;
    v[1] = choice(p['hpSlope'], CUT_Q.length, 0);
    v[3] = p['lpFreq'] ?? 20000;
    v[4] = choice(p['lpSlope'], CUT_Q.length, 0);
    v[6] = p['lowFreq'] ?? 120;
    v[7] = p['lowGain'] ?? 0;
    v[9] = p['midFreq'] ?? 1000;
    v[10] = p['midGain'] ?? 0;
    v[11] = p['midQ'] ?? 1;
    v[12] = p['highFreq'] ?? 6000;
    v[13] = p['highGain'] ?? 0;
    v[15] = p['mid2Freq'] ?? 300;
    v[16] = p['mid2Gain'] ?? 0;
    v[17] = p['mid2Q'] ?? 1;
    v[18] = p['mid3Freq'] ?? 3000;
    v[19] = p['mid3Gain'] ?? 0;
    v[20] = p['mid3Q'] ?? 1;
    const sr = this.sr;
    if (this.moved(0)) this.hp.set(v[0]! > 22, v[1]!, v[0]!, true, sr);
    if (this.moved(3)) this.lp.set(v[3]! < 19500, v[4]!, v[3]!, false, sr);
    if (this.moved(6)) {
      this.lowL.lowShelf(v[6]!, v[7]!, sr);
      this.lowR.copyFrom(this.lowL);
    }
    if (this.moved(9)) {
      this.midL.peaking(v[9]!, v[10]!, v[11]!, sr);
      this.midR.copyFrom(this.midL);
    }
    if (this.moved(12)) {
      this.highL.highShelf(v[12]!, v[13]!, sr);
      this.highR.copyFrom(this.highL);
    }
    this.use2 = v[16] !== 0;
    if (this.moved(15)) {
      this.mid2L.peaking(v[15]!, v[16]!, v[17]!, sr);
      this.mid2R.copyFrom(this.mid2L);
    }
    this.use3 = v[19] !== 0;
    if (this.moved(18)) {
      this.mid3L.peaking(v[18]!, v[19]!, v[20]!, sr);
      this.mid3R.copyFrom(this.mid3L);
    }
  }

  reset(): void {
    this.hp.restart();
    this.lowL.restart(); this.lowR.restart();
    this.midL.restart(); this.midR.restart();
    this.highL.restart(); this.highR.restart();
    this.lp.restart();
    this.mid2L.restart(); this.mid2R.restart();
    this.mid3L.restart(); this.mid3R.restart();
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    // Etapa por etapa sobre el bloque: cada biquad ve sus muestras en el mismo
    // orden que en el bucle por muestra de antes, y la señal solo se
    // redondea a float32 al final, como antes.
    for (let start = 0; start < n; start += FX_CHUNK) {
      const m = Math.min(FX_CHUNK, n - start);
      for (let j = 0; j < m; j++) {
        FX_A[j] = l[start + j]!;
        FX_B[j] = r[start + j]!;
      }
      this.hp.process(FX_A, FX_B, m);
      this.lowL.processPair(this.lowR, FX_A, FX_B, 0, m);
      this.midL.processPair(this.midR, FX_A, FX_B, 0, m);
      this.highL.processPair(this.highR, FX_A, FX_B, 0, m);
      // Al volver a 0 dB sigue hasta que sus coeficientes llegan: cortarla antes sería un escalón.
      if (this.use2 || !this.mid2L.settled) this.mid2L.processPair(this.mid2R, FX_A, FX_B, 0, m);
      if (this.use3 || !this.mid3L.settled) this.mid3L.processPair(this.mid3R, FX_A, FX_B, 0, m);
      this.lp.process(FX_A, FX_B, m);
      for (let j = 0; j < m; j++) {
        l[start + j] = FX_A[j]!;
        r[start + j] = FX_B[j]!;
      }
    }
  }
}

// ── Compresor (con sidechain opcional) ───────────────────────────────────────

class CompressorUnit implements EffectUnit {
  private env = new EnvFollower();
  private attackCoef = 0;
  private releaseCoef = 0;
  private threshold = -18;
  private ratio = 4;
  private knee = 6;
  private makeupLin = 1;
  private makeupNow = 1;
  private fresh = true;
  /** El detector sin los graves (`scHp`). Filtra lo que se MIDE, nunca lo que suena. */
  private scL = new Biquad();
  private scR = new Biquad();
  private useSc = false;
  /**
   * Envolvente por debajo de la cual el compresor no toca nada: ahí `gr` es 0
   * y la ganancia es `makeupLin` EXACTA (`10^(0/20)` = 1), así que se salta
   * el `log10` y el `pow` de cada muestra. Es el umbral menos medio codo
   * pasado a lineal, con un margen relativo de 1e-9 (≈ 1e-8 dB, millones de
   * veces el error de redondeo de `log10`) para que el borde vaya siempre
   * por el camino largo. 0 = sin atajo (umbral por debajo de los −120 dB a los
   * que se planta una envolvente ≤ 1e-6).
   */
  private quietBelow = 0;
  /** Para `readMeter`: ganancia más baja del bloque y nivel más alto del detector. */
  private readonly meter = new Float64Array([1, 0]);

  constructor(private sr: number) {}

  setParams(p: Record<string, number>): void {
    this.attackCoef = timeCoef(p['attack'] ?? 0.01, this.sr);
    this.releaseCoef = timeCoef(p['release'] ?? 0.15, this.sr);
    this.threshold = p['threshold'] ?? -18;
    this.ratio = Math.max(1, p['ratio'] ?? 4);
    this.knee = p['knee'] ?? 6;
    // Sola, compensa el 70 % de lo que baja una señal a tope: del todo pasaría lo suave por encima de lo de antes.
    const auto = (p['autoGain'] ?? 0) >= 0.5 ? -0.7 * this.threshold * (1 - 1 / this.ratio) : 0;
    this.makeupLin = dbToLin((p['makeup'] ?? 0) + auto);
    const hp = p['scHp'] ?? 20;
    const useSc = hp > 20;
    if (useSc) {
      this.scL.highpass(hp, 0.7071, this.sr);
      this.scR.copyFrom(this.scL);
      if (!this.useSc) {
        this.scL.restart();
        this.scR.restart();
      }
    }
    this.useSc = useSc;
    if (this.fresh) this.makeupNow = this.makeupLin;
    // Sin compresión mientras `over <= -|knee|/2` (con codo negativo, la
    // primera rama ya actúa desde `-|knee|/2`).
    const quietDb = this.threshold - Math.abs(this.knee) / 2;
    this.quietBelow = quietDb > -119 ? dbToLin(quietDb) * (1 - 1e-9) : 0;
  }

  reset(): void {
    this.env.value = 0;
    this.scL.restart();
    this.scR.restart();
    this.makeupNow = this.makeupLin;
    this.fresh = true;
    this.meter[0] = 1;
    this.meter[1] = 0;
  }

  readMeter(out: Float64Array, at: number): void {
    out[at] = this.meter[0]!;
    out[at + 1] = this.meter[1]!;
  }

  process(l: Float32Array, r: Float32Array, n: number, scL: Float32Array | null, scR: Float32Array | null): void {
    const detL = scL ?? l;
    const detR = scR ?? r;
    const follower = this.env;
    const attackCoef = this.attackCoef;
    const releaseCoef = this.releaseCoef;
    const quietBelow = this.quietBelow;
    const useSc = this.useSc;
    let makeup = this.makeupNow;
    const makeupStep = (this.makeupLin - makeup) / n;
    this.fresh = false;
    this.makeupNow = this.makeupLin;
    let lowest = 1;
    let loudest = 0;
    for (let i = 0; i < n; i++) {
      makeup += makeupStep;
      const j = i % FX_CHUNK;
      if (useSc && j === 0) {
        const m = Math.min(FX_CHUNK, n - i);
        for (let k = 0; k < m; k++) {
          FX_A[k] = detL[i + k]!;
          FX_B[k] = detR[i + k]!;
        }
        this.scL.processPair(this.scR, FX_A, FX_B, 0, m);
      }
      const det = useSc
        ? Math.max(Math.abs(FX_A[j]!), Math.abs(FX_B[j]!))
        : Math.max(Math.abs(detL[i]!), Math.abs(detR[i]!));
      // `EnvFollower.tick` escrito aquí (mismas cuentas, mismo suelo), como en
      // AutofilterUnit: tres doubles de ida y uno de vuelta por muestra.
      const prevEnv = follower.value;
      const fcoef = det > prevEnv ? attackCoef : releaseCoef;
      let env = det + fcoef * (prevEnv - det);
      if (env < 1e-30) env = 0;
      follower.value = env;
      if (env > loudest) loudest = env;
      if (env < quietBelow) {
        // Bajo el umbral: la misma ganancia que da el camino largo, sin él.
        l[i]! *= makeup;
        r[i]! *= makeup;
        continue;
      }
      const envDb = env <= 1e-6 ? -120 : 20 * Math.log10(env);
      const over = envDb - this.threshold;
      let gr = 0;
      if (over > this.knee / 2) {
        gr = over * (1 / this.ratio - 1);
      } else if (over > -this.knee / 2) {
        const x = over + this.knee / 2;
        gr = ((1 / this.ratio - 1) * x * x) / (2 * this.knee);
      }
      const down = dbToLin(gr);
      if (down < lowest) lowest = down;
      const g = down * makeup;
      l[i]! *= g;
      r[i]! *= g;
    }
    this.meter[0] = lowest;
    this.meter[1] = loudest;
  }
}

// ── Limiter lookahead ────────────────────────────────────────────────────────

const LOOKAHEAD = 64;

/**
 * Detector de true peak (BS.1770-4, anexo 2): el pico ENTRE muestras se estima
 * sobremuestreando ×4 con un sinc de 8 coeficientes y ventana de Hann. Las tres
 * fases intermedias (¼, ½, ¾) se precalculan aquí, fuera del audio thread.
 */
const TP_TAPS = 8;
const TP_PHASES = [0.25, 0.5, 0.75] as const;
const TP_COEF: Float64Array = (() => {
  const c = new Float64Array(TP_PHASES.length * TP_TAPS);
  TP_PHASES.forEach((p, ph) => {
    let sum = 0;
    for (let j = 0; j < TP_TAPS; j++) {
      const d = j - (3 + p); // distancia al punto interpolado entre h[3] y h[4]
      const sinc = Math.abs(d) < 1e-9 ? 1 : Math.sin(Math.PI * d) / (Math.PI * d);
      const w = 0.5 * (1 + Math.cos((Math.PI * d) / 4));
      c[ph * TP_TAPS + j] = sinc * w;
      sum += sinc * w;
    }
    // Ganancia DC unidad: una señal constante no "crece" entre muestras.
    for (let j = 0; j < TP_TAPS; j++) c[ph * TP_TAPS + j]! /= sum;
  });
  return c;
})();

class LimiterUnit implements EffectUnit {
  /**
   * El lookahead: la salida va `LOOKAHEAD` muestras por detrás de la entrada.
   * Declararlo es lo que deja a quien encadena efectos compensarlo (hoy, la
   * cadena de entrada al alinear la toma impresa con la cruda).
   */
  readonly latency = LOOKAHEAD;
  private dl = new DelayLine(LOOKAHEAD + 4);
  private dr = new DelayLine(LOOKAHEAD + 4);
  private envGain = 1;
  private releaseCoef = 0;
  private gainIn = 1;
  private gainNow = 1;
  private fresh = true;
  private ceilingLin = dbToLin(-0.3);

  // Cola monótona creciente para el MÍNIMO de `target` sobre la ventana de
  // lookahead. Sin ella, la ganancia se calculaba con la muestra que ENTRA pero
  // se aplicaba a la que SALE (64 muestras después): el envolvente ya había
  // liberado hacia 1 y el pico salía por encima del techo (un click de +12 dB
  // clipeaba a +1.3 dBFS). Con el mínimo de la ventana, la ganancia ya está
  // baja cuando el pico llega a la salida.
  private static readonly DQ_CAP = LOOKAHEAD + 2;
  private dqVal = new Float64Array(LimiterUnit.DQ_CAP);
  private dqAt = new Int32Array(LimiterUnit.DQ_CAP);
  private dqHead = 0;
  private dqCount = 0;
  private sampleIdx = 0;
  // True peak (opcional): historia de 8 muestras por canal, preasignada.
  private truePeak = false;
  private histL = new Float64Array(TP_TAPS);
  private histR = new Float64Array(TP_TAPS);
  private histPos = 0;
  /** Para `readMeter`: ganancia más baja del bloque y pico más alto, ya con `gain`. */
  private readonly meter = new Float64Array([1, 0]);

  constructor(private sr: number) {}

  setParams(p: Record<string, number>): void {
    this.gainIn = dbToLin(p['gain'] ?? 0);
    if (this.fresh) this.gainNow = this.gainIn;
    this.ceilingLin = dbToLin(p['ceiling'] ?? -0.3);
    this.releaseCoef = timeCoef(p['release'] ?? 0.05, this.sr);
    this.truePeak = (p['truePeak'] ?? 0) >= 0.5;
  }

  reset(): void {
    this.dl.clear();
    this.dr.clear();
    this.envGain = 1;
    this.gainNow = this.gainIn;
    this.fresh = true;
    this.dqHead = 0;
    this.dqCount = 0;
    this.sampleIdx = 0;
    this.histL.fill(0);
    this.histR.fill(0);
    this.histPos = 0;
    this.meter[0] = 1;
    this.meter[1] = 0;
  }

  readMeter(out: Float64Array, at: number): void {
    out[at] = this.meter[0]!;
    out[at + 1] = this.meter[1]!;
  }

  /** Pico entre muestras del tramo que acaba de completar la historia (sobremuestreo ×4). */
  private interPeak(h: Float64Array): number {
    let peak = 0;
    for (let ph = 0; ph < TP_PHASES.length; ph++) {
      let y = 0;
      for (let j = 0; j < TP_TAPS; j++) y += h[(this.histPos + j) % TP_TAPS]! * TP_COEF[ph * TP_TAPS + j]!;
      const a = Math.abs(y);
      if (a > peak) peak = a;
    }
    return peak;
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const cap = LimiterUnit.DQ_CAP;
    // Rebase muy de tarde en tarde para que sampleIdx no desborde el Int32 (a
    // 48 kHz, ~12 h de audio continuo): los índices solo importan en relativo.
    if (this.sampleIdx >= 0x40000000) {
      for (let k = 0; k < this.dqCount; k++) {
        const s = (this.dqHead + k) % cap;
        this.dqAt[s]! -= this.sampleIdx;
      }
      this.sampleIdx = 0;
    }
    let gain = this.gainNow;
    const gainStep = (this.gainIn - gain) / n;
    this.fresh = false;
    this.gainNow = this.gainIn;
    let lowest = 1;
    let loudest = 0;
    for (let i = 0; i < n; i++) {
      gain += gainStep;
      const inL = l[i]! * gain;
      const inR = r[i]! * gain;
      let peak = Math.max(Math.abs(inL), Math.abs(inR), 1e-9);
      if (this.truePeak) {
        // La historia avanza con la muestra nueva; el tramo interpolado queda
        // 4 muestras atrás, que el lookahead de 64 cubre de sobra.
        this.histL[this.histPos] = inL;
        this.histR[this.histPos] = inR;
        this.histPos = (this.histPos + 1) % TP_TAPS;
        peak = Math.max(peak, this.interPeak(this.histL), this.interPeak(this.histR));
      }
      if (peak > loudest) loudest = peak;
      const target = Math.min(1, this.ceilingLin / peak);
      // Encolar por el back manteniendo la monotonía (el mínimo queda al frente).
      while (this.dqCount > 0) {
        const back = (this.dqHead + this.dqCount - 1) % cap;
        if (this.dqVal[back]! >= target) this.dqCount--;
        else break;
      }
      const slot = (this.dqHead + this.dqCount) % cap;
      this.dqVal[slot] = target;
      this.dqAt[slot] = this.sampleIdx;
      this.dqCount++;
      // Desencolar por el frente lo que ya salió de la ventana de lookahead.
      while (this.dqCount > 0 && this.dqAt[this.dqHead]! < this.sampleIdx - LOOKAHEAD) {
        this.dqHead = (this.dqHead + 1) % cap;
        this.dqCount--;
      }
      const windowMin = this.dqVal[this.dqHead]!;
      // Ataque anticipado (el mínimo baja en cuanto el pico ENTRA en la ventana);
      // la liberación solo actúa cuando el pico ya salió.
      if (windowMin < this.envGain) this.envGain = windowMin;
      else this.envGain = windowMin + (this.envGain - windowMin) * this.releaseCoef;
      if (this.envGain < lowest) lowest = this.envGain;
      const outL = this.dl.read(LOOKAHEAD);
      const outR = this.dr.read(LOOKAHEAD);
      this.dl.write(inL);
      this.dr.write(inR);
      l[i] = outL * this.envGain;
      r[i] = outR * this.envGain;
      this.sampleIdx++;
    }
    this.meter[0] = lowest;
    this.meter[1] = loudest;
  }
}

// ── Reverb ───────────────────────────────────────────────────────────────────

class ReverbUnit implements EffectUnit {
  private rv: Reverb;
  private fresh = true;

  constructor(private sr: number) {
    this.rv = new Reverb(sr);
  }

  setParams(p: Record<string, number>): void {
    this.rv.set(p['size'] ?? 0.6, p['damp'] ?? 0.4, p['width'] ?? 1, p['predelay'] ?? 0.02, this.sr);
    this.rv.setStereoIn(choice(p['stereoIn'], 2, 0) === 1, this.fresh);
  }

  reset(): void {
    this.rv.clear();
    this.fresh = true;
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    this.fresh = false;
    this.rv.processBlock(l, r, n);
  }
}

// ── Convolver (reverb por convolución con IR sintética) ──────────────────────

class ConvolverUnit implements EffectUnit {
  private cv: OrbitConvolver;

  constructor(sr: number) {
    this.cv = new OrbitConvolver(sr);
  }

  setParams(p: Record<string, number>): void {
    // La IR solo se regenera si cambia size/decay/damp (lo hace OrbitConvolver);
    // predelay y width son proceso, no cola.
    this.cv.set(
      p['size'] ?? 0.6,
      p['decay'] ?? 1.8,
      p['damp'] ?? 0.45,
      p['predelay'] ?? 0.02,
      p['width'] ?? 1,
    );
  }

  reset(): void {
    this.cv.clear();
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    this.cv.process(l, r, n);
  }
}

// ── Vinilo (lo-fi de disco) ──────────────────────────────────────────────────

class VinylUnit implements EffectUnit {
  private vy: Vinyl;

  constructor(sr: number) {
    this.vy = new Vinyl(sr);
  }

  setParams(p: Record<string, number>): void {
    this.vy.set(
      p['crackle'] ?? 0.35,
      p['noise'] ?? 0.3,
      p['wow'] ?? 0.3,
      p['flutter'] ?? 0.25,
      p['tone'] ?? 8000,
    );
  }

  reset(): void {
    this.vy.clear();
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    this.vy.process(l, r, n);
  }
}

// ── Delay sincronizado ───────────────────────────────────────────────────────

const DELAY_BEATS = [0.125, 0.25, 0.375, 0.5, 0.75, 1, 1.5, 2];

/** De un tiempo a otro sonando: dos lecturas y un fundido. De golpe, un clic (07 §6.1). */
const DELAY_MOVE_SECONDS = 0.03;

class DelayUnit implements EffectUnit {
  private dl: DelayLine;
  private dr: DelayLine;
  private fbFilterL = new Biquad();
  private fbFilterR = new Biquad();
  /** Quitar graves, dentro del lazo: cada vuelta se lleva más. */
  private fbLowL = new Biquad();
  private fbLowR = new Biquad();
  private lowCut = false;
  private readonly ducker: Ducker;
  /** Cuánto de los lados rebota (DSP-19): por dónde va y adónde. */
  private readonly side = new Float64Array(2);
  /** A qué distancia lee, a cuál va, y por dónde va el fundido entre las dos (1 = ha llegado). */
  private readonly tap = new Float64Array([12000, 12000, 1]);
  private delaySamples = 12000;
  private triplet = false;
  /** El tiempo en milisegundos, o 0 si va con el compás. */
  private ms = 0;
  private fresh = true;
  private feedback = 0.4;
  private pingpong = true;
  private bpm = 140;
  private timeIndex = 4;

  constructor(private sr: number) {
    /*
     * 6 s y no 4: el tempo mínimo son 20 BPM, y "1/2" son dos pulsos = 6 s.
     * Con 4 s el delay recortaba el valor en SILENCIO y el eco de 1/2 a 20 BPM
     * llegaba a los 4 s (medido: muestra 176 398 en vez de 264 600). Son 64 KB
     * más por unidad estéreo; el bug costaba la mitad de la cola.
     */
    this.dl = new DelayLine(sr * 6);
    this.dr = new DelayLine(sr * 6);
    this.ducker = new Ducker(sr);
  }

  setTempo(bpm: number): void {
    this.bpm = bpm;
    this.recalc();
  }

  private recalc(): void {
    const beats = this.triplet ? (DELAY_BEATS[this.timeIndex]! * 2) / 3 : DELAY_BEATS[this.timeIndex]!;
    this.delaySamples = Math.min(this.sr * 6 - 2, this.ms > 0 ? (this.ms / 1000) * this.sr : beats * (60 / this.bpm) * this.sr);
    if (this.fresh) this.land();
  }

  private land(): void {
    this.tap[0] = this.delaySamples;
    this.tap[1] = this.delaySamples;
    this.tap[2] = 1;
    this.side[0] = this.side[1]!;
  }

  setParams(p: Record<string, number>): void {
    this.timeIndex = choice(p['time'], DELAY_BEATS.length, 4);
    this.feedback = p['feedback'] ?? 0.4;
    this.pingpong = (p['pingpong'] ?? 1) >= 0.5;
    const f = p['filter'] ?? 3500;
    this.fbFilterL.lowpass(f, 0.707, this.sr);
    this.fbFilterR.copyFrom(this.fbFilterL);
    this.triplet = choice(p['triplet'], 2, 0) === 1;
    this.ms = choice(p['unit'], 2, 0) === 1 ? Math.max(1, p['ms'] ?? 250) : 0;
    const low = p['lowCut'] ?? 20;
    if (low > 20) {
      if (!this.lowCut) {
        this.fbLowL.restart();
        this.fbLowR.restart();
      }
      this.fbLowL.highpass(low, 0.707, this.sr);
      this.fbLowR.copyFrom(this.fbLowL);
    }
    this.lowCut = low > 20;
    this.side[1] = choice(p['stereoIn'], 2, 0);
    this.ducker.set(p['duck'] ?? 0, p['duckRelease'] ?? 0.25);
    this.recalc();
  }

  reset(): void {
    this.dl.clear();
    this.dr.clear();
    this.fbFilterL.restart();
    this.fbFilterR.restart();
    this.fbLowL.restart();
    this.fbLowR.restart();
    this.ducker.reset();
    this.fresh = true;
    this.land();
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    // Por tramos de como mucho `floor(delay)` muestras: en un tramo así
    // ninguna lectura alcanza lo que se escribe dentro del mismo tramo, así
    // que leer el tramo entero, filtrarlo y luego escribirlo da lo mismo que
    // leer-filtrar-escribir muestra a muestra (ver `DelayLine.readBlock`).
    const tap = this.tap;
    const fb = this.feedback;
    this.ducker.measure(l, r, n);
    this.fresh = false;
    let side = this.side[0]!;
    const sideStep = (this.side[1]! - side) / n;
    this.side[0] = this.side[1]!;
    for (let start = 0; start < n; ) {
      // Un cambio a mitad de fundido espera a que acabe.
      if (tap[2]! >= 1 && tap[0] !== this.delaySamples) {
        tap[1] = this.delaySamples;
        tap[2] = 0;
      }
      const moving = tap[2]! < 1;
      const d = tap[0]!;
      const span = Math.max(1, Math.floor(moving ? Math.min(d, tap[1]!) : d));
      const m = Math.min(FX_CHUNK, span, n - start);
      this.dl.readBlock(FX_A, 0, m, d);
      this.dr.readBlock(FX_B, 0, m, d);
      if (moving) this.moveTap(m);
      this.fbFilterL.processPair(this.fbFilterR, FX_A, FX_B, 0, m);
      if (this.lowCut) this.fbLowL.processPair(this.fbLowR, FX_A, FX_B, 0, m);
      for (let j = 0; j < m; j++) {
        const tapL = FX_A[j]!;
        const tapR = FX_B[j]!;
        const i = start + j;
        if (this.pingpong) {
          // Lo del centro rebota como siempre; lo de los lados pasa, repartido. Con una señal mono, cero.
          side += sideStep;
          const s = (l[i]! - r[i]!) * 0.3536 * side;
          FX_C[j] = l[i]! * 0.5 + r[i]! * 0.5 + tapR * fb + ANTI_DENORMAL + s;
          FX_D[j] = tapL * fb + ANTI_DENORMAL - s;
        } else {
          FX_C[j] = l[i]! + tapL * fb + ANTI_DENORMAL;
          FX_D[j] = r[i]! + tapR * fb + ANTI_DENORMAL;
        }
        l[i] = tapL;
        r[i] = tapR;
      }
      this.dl.writeBlock(FX_C, 0, m);
      this.dr.writeBlock(FX_D, 0, m);
      start += m;
    }
    this.ducker.apply(l, r, n);
  }

  /** De lo que se lee donde estaba a lo que se lee adonde va. */
  private moveTap(m: number): void {
    const tap = this.tap;
    const to = tap[1]!;
    this.dl.readBlock(FX_E, 0, m, to);
    this.dr.readBlock(FX_F, 0, m, to);
    const step = 1 / (DELAY_MOVE_SECONDS * this.sr);
    let at = tap[2]!;
    for (let j = 0; j < m; j++) {
      at = Math.min(1, at + step);
      FX_A[j]! += (FX_E[j]! - FX_A[j]!) * at;
      FX_B[j]! += (FX_F[j]! - FX_B[j]!) * at;
    }
    tap[2] = at;
    if (at >= 1) tap[0] = to;
  }
}

// ── Chorus / Flanger ─────────────────────────────────────────────────────────

class ChorusUnit implements EffectUnit {
  private lines: DelayLine[] = [];
  /** Fase del LFO de cada voz (en un `Float64Array`: se escribe por muestra). */
  private readonly phases = new Float64Array(6);
  /**
   * Ganancias de paneo de cada voz, que solo dependen de la voz y de cuántas
   * hay: se calculaban (dos `Math.sqrt`) por voz y por MUESTRA. Cada voz se
   * reparte por el campo estéreo con potencia constante, en vez de ir
   * alternando izquierda/derecha: alternando, con un número IMPAR de voces la
   * izquierda recibe un tap más que la derecha y la imagen se descentra. Con 3
   * voces —el valor por defecto— eran 2,35 dB a la izquierda.
   */
  private readonly panL = new Float64Array(6);
  private readonly panR = new Float64Array(6);
  /** Lo que cada voz lee de los lados (DSP-19), según su paneo: por dónde va el conjunto, adónde, y el de cada una. */
  private readonly side = new Float64Array(2);
  private readonly sides = new Float64Array(6);
  private fresh = true;
  private rate = 0.8;
  private depth = 0.5;
  private voices = 3;

  constructor(private sr: number) {
    for (let i = 0; i < 6; i++) this.lines.push(new DelayLine(Math.ceil(sr * 0.06)));
    this.reset();
    this.setPans();
  }

  reset(): void {
    for (let i = 0; i < 6; i++) {
      this.lines[i]!.clear();
      this.phases[i] = i / 6;
    }
    this.side[0] = this.side[1]!;
    this.fresh = true;
  }

  setParams(p: Record<string, number>): void {
    this.rate = p['rate'] ?? 0.8;
    this.depth = p['depth'] ?? 0.5;
    this.voices = Math.min(6, Math.max(2, Math.round(p['voices'] ?? 3)));
    this.side[1] = choice(p['stereoIn'], 2, 0);
    if (this.fresh) this.side[0] = this.side[1]!;
    this.setPans();
  }

  /** Las mismas cuentas que se hacían por muestra: el mismo double. */
  private setPans(): void {
    for (let v = 0; v < this.voices; v++) {
      const pan = this.voices === 1 ? 0 : (v / (this.voices - 1)) * 2 - 1;
      this.panL[v] = Math.sqrt((1 - pan) / 2);
      this.panR[v] = Math.sqrt((1 + pan) / 2);
      this.sides[v] = pan / 2;
    }
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const inc = this.rate / this.sr;
    const base = 0.014 * this.sr;
    const mod = 0.008 * this.sr * this.depth;
    const phases = this.phases;
    const panL = this.panL;
    const panR = this.panR;
    const sides = this.sides;
    let side = this.side[0]!;
    const sideStep = (this.side[1]! - side) / n;
    this.side[0] = this.side[1]!;
    this.fresh = false;
    for (let i = 0; i < n; i++) {
      const mono = (l[i]! + r[i]!) * 0.5;
      side += sideStep;
      const wide = (r[i]! - l[i]!) * side;
      let outL = 0;
      let outR = 0;
      for (let v = 0; v < this.voices; v++) {
        const line = this.lines[v]!;
        const ph = phases[v]!;
        const d = base + mod * Math.sin(TWO_PI * ph);
        const s = line.read(d);
        line.write(mono + wide * sides[v]!);
        outL += s * panL[v]!;
        outR += s * panR[v]!;
        phases[v] = (ph + inc * (1 + v * 0.07)) % 1;
      }
      const norm = 2 / this.voices;
      l[i] = outL * norm;
      r[i] = outR * norm;
    }
  }
}

class FlangerUnit implements EffectUnit {
  private dl: DelayLine;
  private dr: DelayLine;
  private phase = 0;
  private rate = 0.3;
  private depth = 0.6;
  private feedback = 0.5;
  private fbL = 0;
  private fbR = 0;

  constructor(private sr: number) {
    this.dl = new DelayLine(Math.ceil(sr * 0.02));
    this.dr = new DelayLine(Math.ceil(sr * 0.02));
  }

  setParams(p: Record<string, number>): void {
    this.rate = p['rate'] ?? 0.3;
    this.depth = p['depth'] ?? 0.6;
    this.feedback = p['feedback'] ?? 0.5;
  }

  reset(): void {
    this.dl.clear();
    this.dr.clear();
    this.phase = 0;
    this.fbL = 0;
    this.fbR = 0;
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const inc = this.rate / this.sr;
    for (let i = 0; i < n; i++) {
      const lfo = 0.5 + 0.5 * Math.sin(TWO_PI * this.phase);
      const d = (0.001 + 0.007 * this.depth * lfo) * this.sr;
      const tapL = this.dl.read(d);
      const tapR = this.dr.read(d * 1.02);
      this.dl.write(l[i]! + this.fbL * this.feedback + ANTI_DENORMAL);
      this.dr.write(r[i]! + this.fbR * this.feedback + ANTI_DENORMAL);
      this.fbL = tapL;
      this.fbR = tapR;
      l[i] = l[i]! + tapL;
      r[i] = r[i]! + tapR;
      this.phase = (this.phase + inc) % 1;
    }
  }
}

// ── Phaser ───────────────────────────────────────────────────────────────────

/** Etapas máximas del phaser (el `ParamSpec` llega a 8). */
const PH_STAGES = 8;

class PhaserUnit implements EffectUnit {
  /**
   * Las `2·PH_STAGES` allpass de primer orden (L en `0..7`, R en `8..15`),
   * con su estado en `Float64Array`: son exactamente `Allpass1` (mismo `set`,
   * mismo `tick`, mismo suavizado del coeficiente), escritas dentro del bucle
   * del phaser. Con un `Allpass1.set` y un `Allpass1.tick` por etapa, canal y
   * muestra, cada uno pasaba y devolvía doubles por una llamada (hasta 32 por
   * muestra) que el JIT no siempre inlineaba, y salían empaquetados. El
   * phaser tiene realimentación, así que no se puede pasar etapa por etapa
   * sobre el bloque: va por muestra, pero sin llamadas.
   */
  private readonly apZ = new Float64Array(2 * PH_STAGES);
  private readonly apA = new Float64Array(2 * PH_STAGES);
  private readonly apTarget = new Float64Array(2 * PH_STAGES);
  /** 1 = la etapa ya recibió su primer `set` (y aplicó de una). */
  private readonly apPrimed = new Uint8Array(2 * PH_STAGES);
  /** `timeCoef(COEF_SMOOTH_SECONDS, sr)`: el de `Allpass1`, igual para todas. */
  private readonly apSmooth: number = 0;
  private phase = 0;
  private rate = 0.4;
  private depth = 0.7;
  private stages = 4;
  private feedback = 0.3;
  private fbL = 0;
  private fbR = 0;

  constructor(private sr: number) {
    this.apSmooth = timeCoef(COEF_SMOOTH_SECONDS, sr);
  }

  setParams(p: Record<string, number>): void {
    this.rate = p['rate'] ?? 0.4;
    this.depth = p['depth'] ?? 0.7;
    this.stages = Math.min(8, Math.max(2, Math.round(p['stages'] ?? 4)));
    this.feedback = p['feedback'] ?? 0.3;
  }

  reset(): void {
    this.apZ.fill(0);
    this.apPrimed.fill(0);
    this.phase = 0;
    this.fbL = 0;
    this.fbR = 0;
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const inc = this.rate / this.sr;
    const sr = this.sr;
    const stages = this.stages;
    const depth = this.depth;
    const feedback = this.feedback;
    const z = this.apZ;
    const a1 = this.apA;
    const target = this.apTarget;
    const primed = this.apPrimed;
    const smooth = this.apSmooth;
    const fMax = sr * 0.49;
    let phase = this.phase;
    let fbL = this.fbL;
    let fbR = this.fbR;
    for (let i = 0; i < n; i++) {
      const lfo = 0.5 + 0.5 * Math.sin(TWO_PI * phase);
      const f = 300 * Math.pow(10, depth * lfo);
      // Estos allpass se quedan a propósito en el suavizado por bloque (ver
      // `CoefSource` en filters.ts). Sí, el LFO los mueve por muestra, pero
      // aquí el one-pole de 5 ms no le quita punch a nada: el barrido dura del
      // orden del segundo y 5 ms de retraso sobre la posición de la muesca no
      // se oyen, mientras que `depth`/`stages` sí llegan por bloque. Quitarlo
      // movería el sonido del phaser a cambio de nada.
      // = `Allpass1.set(fs, sr)` para cada etapa, L y luego R.
      for (let s = 0; s < stages; s++) {
        const fl = f * (1 + s * 0.15);
        const fr = f * (1 + s * 0.15) * 1.03;
        const tl = Math.tan((Math.PI * Math.min(fl, fMax)) / sr);
        target[s] = (tl - 1) / (tl + 1);
        if (primed[s] === 0) {
          a1[s] = target[s]!;
          primed[s] = 1;
        }
        const ri = PH_STAGES + s;
        const tr = Math.tan((Math.PI * Math.min(fr, fMax)) / sr);
        target[ri] = (tr - 1) / (tr + 1);
        if (primed[ri] === 0) {
          a1[ri] = target[ri]!;
          primed[ri] = 1;
        }
      }
      let a = l[i]! + fbL * feedback;
      let b = r[i]! + fbR * feedback;
      // = `Allpass1.tick` por etapa, L y luego R.
      for (let s = 0; s < stages; s++) {
        const ri = PH_STAGES + s;
        const tL = target[s]!;
        const aL = tL + smooth * (a1[s]! - tL);
        a1[s] = aL;
        const yL = aL * a + z[s]!;
        z[s] = a - aL * yL + ANTI_DENORMAL;
        a = yL;
        const tR = target[ri]!;
        const aR = tR + smooth * (a1[ri]! - tR);
        a1[ri] = aR;
        const yR = aR * b + z[ri]!;
        z[ri] = b - aR * yR + ANTI_DENORMAL;
        b = yR;
      }
      fbL = a + ANTI_DENORMAL;
      fbR = b + ANTI_DENORMAL;
      l[i] = l[i]! + a;
      r[i] = r[i]! + b;
      phase = (phase + inc) % 1;
    }
    this.phase = phase;
    this.fbL = fbL;
    this.fbR = fbR;
  }
}

// ── Bitcrush ────────────────────────────────────────────────────

class BitcrushUnit implements EffectUnit {
  private bits = 8;
  private down = 4;
  private counter = 0;
  private holdL = 0;
  private holdR = 0;

  setParams(p: Record<string, number>): void {
    this.bits = Math.max(2, Math.round(p['bits'] ?? 8));
    this.down = Math.max(1, Math.round(p['downsample'] ?? 4));
  }

  reset(): void {
    this.counter = 0;
    this.holdL = 0;
    this.holdR = 0;
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const levels = Math.pow(2, this.bits - 1);
    for (let i = 0; i < n; i++) {
      if (this.counter === 0) {
        this.holdL = Math.round(l[i]! * levels) / levels;
        this.holdR = Math.round(r[i]! * levels) / levels;
      }
      this.counter = (this.counter + 1) % this.down;
      l[i] = this.holdL;
      r[i] = this.holdR;
    }
  }
}

// ── Autofilter ───────────────────────────────────────────────────────────────

class AutofilterUnit implements EffectUnit {
  // 'per-sample': el corte lo mueven el LFO y el seguidor de envolvente
  // muestra a muestra, ya continuos. Ver `CoefSource` en filters.ts — y con
  // ello esta unidad se hace cargo de suavizar sus DOS parámetros por bloque
  // (`cutoffLive`/`resLive` más abajo), que es la otra mitad del trato.
  private svfL = new SVF('per-sample');
  private svfR = new SVF('per-sample');
  private follower = new EnvFollower();
  private phase = 0;
  private type = 0;
  private cutoff = 1200;
  private resonance = 0.4;
  private lfoRate = 2;
  private lfoAmount = 0;
  private envAmount = 0;
  private attackCoef: number = 0;
  private releaseCoef: number = 0;
  private lastCutoff = -1;
  private lastRes = -1;
  /**
   * `cutoff` y `resonance` llegan por `setParams()`, o sea una vez por bloque
   * (automatización, LFO de proyecto, la perilla girando): son una ESCALERA.
   * Antes esos escalones se los tragaba el suavizado interno del SVF; ahora
   * que el SVF aplica de una, el escalón hay que rellenarlo aquí o vuelve el
   * zipper por el único camino que de verdad lo tenía. Estos dos son la copia
   * VIVA, deslizada con el mismo tau de 5 ms; lo que se multiplica por la
   * modulación continua es la copia, no el objetivo.
   */
  private cutoffLive = -1;
  private resLive = -1;
  private readonly baseCoef: number = 0;
  /** Para `readMeter`: el corte de ahora. */
  private readonly meter = new Float64Array(1);

  constructor(private sr: number) {
    this.attackCoef = timeCoef(0.005, sr);
    this.releaseCoef = timeCoef(0.12, sr);
    this.baseCoef = timeCoef(COEF_SMOOTH_SECONDS, sr);
  }

  setParams(p: Record<string, number>): void {
    this.type = choice(p['type'], 3, 0);
    this.cutoff = p['cutoff'] ?? 1200;
    this.resonance = p['resonance'] ?? 0.4;
    this.lfoRate = p['lfoRate'] ?? 2;
    this.lfoAmount = p['lfoAmount'] ?? 0;
    this.envAmount = p['envAmount'] ?? 0;
    // El primer setParams() no es automatización: no hay "antes" del que
    // deslizar, y arrancar la copia viva desde -1 metería un barrido de
    // entrada en cada efecto recién creado.
    if (this.cutoffLive < 0) {
      this.cutoffLive = this.cutoff;
      this.resLive = this.resonance;
    }
  }

  reset(): void {
    this.svfL.restart();
    this.svfR.restart();
    this.follower.value = 0;
    this.phase = 0;
    this.lastCutoff = -1;
    this.lastRes = -1;
    this.cutoffLive = this.cutoff;
    this.resLive = this.resonance;
  }

  readMeter(out: Float64Array, at: number): void {
    out[at + 1] = this.meter[0]!;
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const inc = this.lfoRate / this.sr;
    const c = this.baseCoef;
    for (let i = 0; i < n; i++) {
      // Los dos parámetros por bloque, deslizados (ver `cutoffLive`). Cuando
      // nadie los mueve, `live === target` EXACTO y estas dos líneas son la
      // identidad: el preset por defecto sigue sin recalcular un coeficiente.
      this.cutoffLive = this.cutoff + c * (this.cutoffLive - this.cutoff);
      this.resLive = this.resonance + c * (this.resLive - this.resonance);
      const det = Math.max(Math.abs(l[i]!), Math.abs(r[i]!));
      // `EnvFollower.tick` escrito aquí (mismas cuentas, mismo suelo): con
      // tres doubles de ida y uno de vuelta, en este bucle el JIT no siempre
      // lo inlineaba y cada muestra dejaba cuatro HeapNumbers (medido).
      const follower = this.follower;
      const prevEnv = follower.value;
      const fcoef = det > prevEnv ? this.attackCoef : this.releaseCoef;
      let env = det + fcoef * (prevEnv - det);
      if (env < 1e-30) env = 0;
      follower.value = env;
      const lfo = Math.sin(TWO_PI * this.phase);
      // Modulación en octavas alrededor del cutoff base.
      const octaves = this.lfoAmount * 2 * lfo + this.envAmount * 3 * Math.min(1, env * 2);
      const fc = this.cutoffLive * Math.pow(2, octaves);
      const res = this.resLive;
      // Coeficientes solo cuando el punto de operación se mueve de verdad
      // (> 0.2 %), igual que voices.ts y prisma-voice.ts: `set()` cuesta un
      // `Math.tan`, y con lfoAmount=envAmount=0 (el preset por defecto) `fc`
      // es constante — sin esta guarda se repetiría ese cálculo en CADA
      // muestra sin necesidad. La RESONANCIA entra en la guarda por derecho
      // propio: mirando solo el corte, automatizarla con el corte quieto no
      // llegaba nunca al filtro.
      if (
        fc > this.lastCutoff * 1.002 || fc < this.lastCutoff * 0.998 ||
        res > this.lastRes * 1.002 || res < this.lastRes * 0.998
      ) {
        this.lastCutoff = fc;
        this.lastRes = res;
        this.svfL.set(fc, res, this.sr);
        this.svfR.set(fc, res, this.sr);
        this.meter[0] = fc;
      }
      // Por `tickAt` (la muestra en un `Float64Array`): con `tick(x, type)`
      // la muestra cruzaba la llamada de ida y de vuelta. Mismas cuentas.
      FX_A[0] = l[i]!;
      FX_A[1] = r[i]!;
      this.svfL.tickAt(FX_A, 0, this.type);
      this.svfR.tickAt(FX_A, 1, this.type);
      l[i] = FX_A[0]!;
      r[i] = FX_A[1]!;
      this.phase = (this.phase + inc) % 1;
    }
  }
}

// ── Gate ─────────────────────────────────────────────────────────────────────

class GateUnit implements EffectUnit {
  private follower = new EnvFollower();
  private gain = 1;
  private thresholdLin = dbToLin(-40);
  private attackCoef = 0;
  private releaseCoef = 0;
  private detCoefA: number = 0;
  private detCoefR: number = 0;
  /** Para `readMeter`: ganancia más baja del bloque y nivel más alto del detector. */
  private readonly meter = new Float64Array([1, 0]);

  constructor(private sr: number) {
    this.detCoefA = timeCoef(0.0005, sr);
    this.detCoefR = timeCoef(0.05, sr);
    this.attackCoef = timeCoef(0.002, sr);
    this.releaseCoef = timeCoef(0.1, sr);
  }

  setParams(p: Record<string, number>): void {
    this.thresholdLin = dbToLin(p['threshold'] ?? -40);
    this.attackCoef = timeCoef(p['attack'] ?? 0.002, this.sr);
    this.releaseCoef = timeCoef(p['release'] ?? 0.1, this.sr);
  }

  reset(): void {
    this.follower.value = 0;
    this.gain = 1;
    this.meter[0] = 1;
    this.meter[1] = 0;
  }

  readMeter(out: Float64Array, at: number): void {
    out[at] = this.meter[0]!;
    out[at + 1] = this.meter[1]!;
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    let lowest = 1;
    let loudest = 0;
    for (let i = 0; i < n; i++) {
      const det = Math.max(Math.abs(l[i]!), Math.abs(r[i]!));
      // `EnvFollower.tick` escrito aquí (mismas cuentas, mismo suelo), como en
      // AutofilterUnit: tres doubles de ida y uno de vuelta por muestra.
      const follower = this.follower;
      const prevEnv = follower.value;
      const fcoef = det > prevEnv ? this.detCoefA : this.detCoefR;
      let env = det + fcoef * (prevEnv - det);
      if (env < 1e-30) env = 0;
      follower.value = env;
      if (env > loudest) loudest = env;
      const target = env >= this.thresholdLin ? 1 : 0;
      const coef = target > this.gain ? this.attackCoef : this.releaseCoef;
      this.gain = target + (this.gain - target) * coef;
      // Suelo: con la puerta cerrada la ganancia decae a subnormal y se queda
      // atascada en 4,9e-324 (ver `EnvFollower`). Bajo 1e-30 la señal que
      // deja pasar está a −600 dB: inaudible; el golden no lo ve.
      if (this.gain < 1e-30) this.gain = 0;
      if (this.gain < lowest) lowest = this.gain;
      l[i]! *= this.gain;
      r[i]! *= this.gain;
    }
    this.meter[0] = lowest;
    this.meter[1] = loudest;
  }
}

// ── Utilidades estéreo ───────────────────────────────────────────────────────

class StereoUnit implements EffectUnit {
  private sideHpL = new Biquad();
  private width = 1;
  private widthNow = 1;
  private gain = 1;
  private gainNow = 1;
  private fresh = true;
  private monoBelow = 110;

  constructor(private sr: number) {
    this.sideHpL.highpass(110, 0.707, sr);
  }

  setParams(p: Record<string, number>): void {
    this.width = p['width'] ?? 1;
    this.gain = p['gain'] ?? 1;
    if (this.fresh) {
      this.widthNow = this.width;
      this.gainNow = this.gain;
    }
    this.monoBelow = p['monoBelow'] ?? 110;
    if (this.monoBelow > 1) this.sideHpL.highpass(this.monoBelow, 0.707, this.sr);
  }

  reset(): void {
    this.sideHpL.restart();
    this.widthNow = this.width;
    this.gainNow = this.gain;
    this.fresh = true;
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    // Por trozos: el paso-altos del side recorre el trozo en `processBlock`
    // en vez de un `tick(side)` por muestra (un double de ida y otro de
    // vuelta por una llamada). El filtro solo ve el side, en el mismo orden.
    let width = this.widthNow;
    let gain = this.gainNow;
    const widthStep = (this.width - width) / n;
    const gainStep = (this.gain - gain) / n;
    this.fresh = false;
    this.widthNow = this.width;
    this.gainNow = this.gain;
    const mono = this.monoBelow > 1;
    for (let start = 0; start < n; start += FX_CHUNK) {
      const m = Math.min(FX_CHUNK, n - start);
      for (let j = 0; j < m; j++) {
        const i = start + j;
        width += widthStep;
        FX_A[j] = (l[i]! + r[i]!) * 0.5;
        FX_B[j] = (l[i]! - r[i]!) * 0.5 * width;
      }
      // Low-end mono: el componente side pierde los graves.
      if (mono) this.sideHpL.processBlock(FX_B, 0, m);
      for (let j = 0; j < m; j++) {
        const mid = FX_A[j]!;
        const side = FX_B[j]!;
        gain += gainStep;
        l[start + j] = (mid + side) * gain;
        r[start + j] = (mid - side) * gain;
      }
    }
  }
}

class PassthroughUnit implements EffectUnit {
  setParams(): void {}
  reset(): void {}
  process(): void {}
}

// ── Fábrica ──────────────────────────────────────────────────────────────────

export function createEffect(kind: EffectKind, sr: number): EffectUnit {
  switch (kind) {
    case 'eq': return new EqUnit(sr);
    case 'compressor': return new CompressorUnit(sr);
    case 'limiter': return new LimiterModes(sr, new LimiterUnit(sr));
    case 'deesser': return new DeEsserUnit(sr);
    case 'pump': return new PumpUnit(sr);
    case 'timefx': return new TimeFxUnit(sr);
    case 'clipper': return new ClipUnit(sr);
    case 'reverb': return new ReverbUnit(sr);
    case 'convolver': return new ConvolverUnit(sr);
    case 'vinyl': return new VinylUnit(sr);
    case 'delay': return new DelayUnit(sr);
    case 'chorus': return new ChorusUnit(sr);
    case 'flanger': return new FlangerUnit(sr);
    case 'phaser': return new PhaserUnit(sr);
    case 'distortion': return new DriveUnit(sr);
    case 'bitcrush': return new BitcrushUnit();
    case 'autofilter': return new AutofilterUnit(sr);
    case 'gate': return new GateUnit(sr);
    case 'stereo': return new StereoUnit(sr);
    case 'analyzer': return new PassthroughUnit();
    case 'autotune': return new AutotuneUnit(sr);
    // Los plugins JS los instancia el kernel desde su registro (makePluginUnit);
    // si llega aquí (plugin sin registrar), el slot pasa el audio limpio.
    case 'plugin': return new PassthroughUnit();
  }
}
