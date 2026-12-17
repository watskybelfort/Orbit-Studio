/**
 * Detector de tono del Orbit Autotune (v3.20, docs/AUTOTUNE.md §2.1).
 *
 * YIN (diferencia + normalización acumulada, la CMNDF) sobre una copia
 * diezmada del mono (8–16 kHz según el rango), con tres añadidos que el de la v3.19 no tenía:
 *
 * - RANGO POR TIPO DE VOZ. La ventana y el retardo máximo salen del tono más
 *   grave del rango (`range`): Aguda 110–1100 Hz, Media 60–800, Grave 55–500,
 *   Instrumento 50–1500. Rango más estrecho = ventana más corta = menos coste,
 *   menos latencia en el corrector y menos sitios donde equivocarse. Media
 *   (la de fábrica) baja a 60 Hz (Si1) y no a 80 como decía el contrato: el
 *   rap grave del flujo vive en 62-95 Hz (un 21 % de la voz de prueba del
 *   crítico, por debajo de 66) y con 80 solo el 34 % de sus tramas caía en una
 *   nota (medido por el crítico y reproducido). A cambio, Formantes en Media
 *   pasa de 13,2 a 17,3 ms; Directo no cambia.
 * - VENTANA CORTA Y PEGADA AL PRESENTE. La CMNDF compara las W muestras MÁS
 *   RECIENTES con las de τ antes (W = medio periodo más grave del rango). En la
 *   v1 la ventana fija era la más antigua del tramo y W = un periodo entero:
 *   una sílaba necesitaba 2·Pmax de voz antes de detectarse (37,5 ms en
 *   Grave). Ahora basta W + τ, con τ el periodo de ESA voz.
 * - GUARDA DE OCTAVA. (a) Si el periodo doble tiene una CMNDF claramente más
 *   baja que el elegido, gana el doble: es la voz grave con un 2.º armónico
 *   más fuerte que el fundamental, donde la primera mínima por debajo del
 *   umbral cae en τ/2. (b) Un salto de ≥ 7 semitonos respecto al tono anterior
 *   se contrasta con τ/2 y 2τ (gana el que quede más cerca del anterior si su
 *   CMNDF es comparable) y, si sigue siendo un salto, solo se acepta cuando se
 *   confirma en dos detecciones seguidas; entre tanto se sostiene el anterior.
 * - SONORIDAD con tres pruebas: aperiodicidad (la CMNDF en el periodo
 *   elegido), puerta RMS y tasa de cruces por cero sobre la señal SIN filtrar
 *   (una «s» cruza miles de veces por segundo; una vocal, pocas). `tracking`
 *   0..1 mueve los tres umbrales a la vez (0 = estricto, 1 = relajado) y hay
 *   histéresis: seguir siendo voz cuesta menos que empezar a serlo.
 *
 * El periodo que sale está REFINADO a la frecuencia de muestreo completa: el
 * YIN diezmado da el τ aproximado y una diferencia cuadrática a tasa completa
 * sobre unos pocos retardos alrededor lo afina a centésimas de muestra. El
 * corrector deriva de ese periodo la separación de las marcas de análisis y,
 * con `amount < 1` o dentro de la zona de `flex`, la de salida: un error de
 * 0,2 % aquí serían 3 cents allí.
 *
 * Todo preasignado en el constructor para el peor rango a esta `sr`;
 * `tick()` y `configure()` no alocan.
 */

import { Biquad } from './filters';

/** Muestra en curso del detector (ver `tickPair`). Del módulo: un solo hilo. */
const DET_X = new Float64Array(1);

/** Rangos de `range` (Hz). El orden es el de la perilla «Voz». */
export const AUTOTUNE_RANGES: readonly { readonly fMin: number; readonly fMax: number }[] = [
  { fMin: 110, fMax: 1100 },
  { fMin: 60, fMax: 800 },
  { fMin: 55, fMax: 500 },
  { fMin: 50, fMax: 1500 },
];
const F_MIN_ALL = 50;

/**
 * Tasa del detector por rango (Hz, aprox.). El coste del YIN crece con el
 * cuadrado de (tasa / tono más grave), así que cada rango usa la tasa más baja
 * que todavía deja ≥ 8 muestras por periodo en su tono más agudo: unas 150
 * muestras por el periodo más grave en todos (≈ 22 k operaciones por
 * detección). El periodo se refina después a tasa completa, así que bajar la
 * tasa aquí no cuesta precisión.
 */
const DETECT_RATES = [16000, 12000, 8000, 12000];
/** Cada cuánto se detecta, en segundos. */
const HOP_SEC = 0.0025;
/** Ventana de la tasa de cruces por cero (tasa completa), en segundos. */
const ZCR_SEC = 0.008;
/** CMNDF con la que el periodo corto que sigue al tono anterior basta (guarda b). */
const HALF_OK = 0.25;
/** Hasta cuánto después de la última voz sigue valiendo la guarda de octava. */
const GUARD_GAP_SEC = 0.06;

function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

export class PitchDetector {
  /** Factor de diezmado y tasa del detector (dependen del rango). */
  dec = 1;
  srd = 1;
  /** Muestras (tasa completa) entre dos detecciones. */
  hopSamples = 1;

  // ── Salida de la última detección ──
  /** Voz clara en esta detección (sin el sostén: eso lo decide quien llama). */
  voiced = false;
  /** Periodo refinado, en muestras a tasa completa. Vale el anterior si no hay voz. */
  period = 0;
  /** Tono en MIDI fraccionario (NaN sin voz). */
  midi = NaN;
  /** CMNDF en el periodo elegido (0 = periódica perfecta). */
  aperiodicity = 1;
  /**
   * Sin voz clara, pero tampoco sibilante ni silencio: algo aperiódica, con
   * nivel y sin cruces por cero de «s». Es el hueco breve del detector dentro
   * de una vocal real (fry, jitter); quien llama la sostiene corregida.
   */
  weak = false;
  /** RMS de la ventana de la última detección (mono diezmado). */
  rms = 0;

  private readonly sr: number = 0;
  private readonly lp1 = new Biquad();
  private readonly lp2 = new Biquad();
  private readonly decRing: Float32Array;
  private readonly decMask: number = 0;
  /** Mono filtrado a tasa completa (para refinar el periodo). */
  private readonly fullRing: Float32Array;
  /** Mono SIN filtrar a tasa completa (cruces por cero). */
  private readonly rawRing: Float32Array;
  private readonly fullMask: number = 0;
  private readonly scratch: Float32Array;
  private readonly diff: Float32Array;
  private readonly refine: Float64Array;
  private hopDec = 1;
  private readonly zcrLen: number = 0;

  private fw = 0;
  private dw = 0;
  private decFilled = 0;
  private decCount = 0;
  private sinceDetect = 0;

  // Configuración (rango y tracking)
  private tauMin = 2;
  private tauMax = 2;
  private win = 2;
  /** Ventana de arranque (medio periodo más grave del rango). */
  private winBase = 2;
  private firstDip = 0.15;
  private aperMax = 0.3;
  private rmsGate = 0.003;
  private zcrMax = 7000;

  // Guarda de octava
  private lastMidi = NaN;
  private pendingMidi = NaN;
  /** Detecciones sin voz desde la última con voz. */
  private gapHops = 0;

  constructor(sr: number) {
    this.sr = sr;
    let tauMaxAll = 0;
    let decMax = 1;
    for (let r = 0; r < AUTOTUNE_RANGES.length; r++) {
      const dec = PitchDetector.decFor(sr, r);
      decMax = Math.max(decMax, dec);
      tauMaxAll = Math.max(tauMaxAll, Math.ceil(sr / dec / AUTOTUNE_RANGES[r]!.fMin) + 2);
    }
    this.decRing = new Float32Array(nextPow2(2 * tauMaxAll + 8));
    this.decMask = this.decRing.length - 1;
    const pMaxFull = Math.ceil(sr / F_MIN_ALL) + 2 * decMax + 4;
    this.zcrLen = Math.max(32, Math.round(ZCR_SEC * sr));
    const fullLen = nextPow2(Math.max(2 * pMaxFull + 8, this.zcrLen + 8));
    this.fullRing = new Float32Array(fullLen);
    this.rawRing = new Float32Array(fullLen);
    this.fullMask = fullLen - 1;
    this.scratch = new Float32Array(2 * tauMaxAll + 2);
    this.diff = new Float32Array(tauMaxAll + 2);
    this.refine = new Float64Array(2 * decMax + 8);
    this.configure(1, 0.5);
  }

  /** Rango (índice de `AUTOTUNE_RANGES`) y tracking 0..1. No aloca. */
  configure(range: number, tracking: number): void {
    const ri = AUTOTUNE_RANGES[range] ? range : 1;
    const r = AUTOTUNE_RANGES[ri]!;
    const dec = PitchDetector.decFor(this.sr, ri);
    if (dec !== this.dec || this.srd === 1) {
      this.dec = dec;
      this.srd = this.sr / dec;
      this.hopDec = Math.max(4, Math.round(HOP_SEC * this.srd));
      this.hopSamples = this.hopDec * dec;
      const cutoff = Math.min(0.4 * this.srd, 6000);
      this.lp1.lowpass(cutoff, 0.5412, this.sr);
      this.lp2.lowpass(cutoff, 1.3066, this.sr);
      this.decFilled = 0;
      this.decCount = 0;
      this.sinceDetect = 0;
    }
    this.tauMin = Math.max(2, Math.floor(this.srd / r.fMax));
    this.tauMax = Math.min(this.diff.length - 2, Math.ceil(this.srd / r.fMin));
    this.winBase = Math.max(8, Math.ceil(this.tauMax / 2));
    this.win = this.winBase;
    const t = tracking < 0 ? 0 : tracking > 1 ? 1 : tracking;
    this.firstDip = 0.1 + 0.1 * t;
    this.aperMax = 0.2 + 0.25 * t;
    this.rmsGate = Math.pow(10, (-44 - 14 * t) / 20);
    this.zcrMax = 5000 + 4000 * t;
  }

  /** Factor de diezmado del detector para un rango a esta `sr`. */
  static decFor(sr: number, range: number): number {
    return Math.max(1, Math.round(sr / (DETECT_RATES[range] ?? DETECT_RATES[1]!)));
  }

  /** Periodo más largo del rango, en muestras a tasa completa. */
  static maxPeriod(sr: number, range: number): number {
    const r = AUTOTUNE_RANGES[range] ?? AUTOTUNE_RANGES[1]!;
    return Math.ceil(sr / r.fMin);
  }

  reset(): void {
    this.lp1.reset();
    this.lp2.reset();
    this.decRing.fill(0);
    this.fullRing.fill(0);
    this.rawRing.fill(0);
    this.decFilled = 0;
    this.decCount = 0;
    this.sinceDetect = 0;
    this.voiced = false;
    this.midi = NaN;
    this.lastMidi = NaN;
    this.pendingMidi = NaN;
    this.aperiodicity = 1;
  }

  /** Una muestra mono. Devuelve true si en esta muestra se ha detectado. */
  tick(x: number): boolean {
    DET_X[0] = x;
    return this.step();
  }

  /**
   * Lo mismo que `tick((l[i] + r[i]) * 0.5)`, pero leyendo la muestra aquí
   * dentro: así el autotune no le pasa un double por muestra, que sin
   * inlinear se empaquetaba en un HeapNumber nuevo (perfilador de heap).
   */
  tickPair(l: Float32Array, r: Float32Array, i: number): boolean {
    DET_X[0] = (l[i]! + r[i]!) * 0.5;
    return this.step();
  }

  /** El cuerpo de `tick`, con la muestra en `DET_X[0]`. */
  private step(): boolean {
    const x = DET_X[0]!;
    this.lp1.tickAt(DET_X, 0);
    this.lp2.tickAt(DET_X, 0);
    const y = DET_X[0]!;
    const fw = this.fw;
    this.fullRing[fw] = y;
    this.rawRing[fw] = x;
    this.fw = (fw + 1) & this.fullMask;
    if (++this.decCount < this.dec) return false;
    this.decCount = 0;
    this.decRing[this.dw] = y;
    this.dw = (this.dw + 1) & this.decMask;
    if (this.decFilled <= this.decMask) this.decFilled++;
    if (++this.sinceDetect < this.hopDec) return false;
    this.sinceDetect = 0;
    this.detect();
    return true;
  }

  /** CMNDF mínima local alrededor de `tau` (±2), o -1 si queda fuera de rango. */
  private localMin(tau: number): number {
    if (tau < this.tauMin || tau > this.tauMax) return -1;
    const d = this.diff;
    let best = tau;
    const lo = Math.max(this.tauMin, tau - 2);
    const hi = Math.min(this.tauMax, tau + 2);
    for (let k = lo; k <= hi; k++) if (d[k]! < d[best]!) best = k;
    return best;
  }

  private detect(): void {
    // Sin voz, ventana corta: la sílaba se detecta en cuanto hay W + τ de voz.
    // Con voz, al menos 1,25 periodos de ESA voz: más corta que un periodo,
    // una voz de 82 Hz daba un 5 % de detecciones a +180 c (parecidos
    // espurios dentro del periodo).
    if (this.voiced && this.period > 0) {
      const want = Math.ceil((1.25 * this.period) / this.dec);
      this.win = want < this.winBase ? this.winBase : want > this.tauMax ? this.tauMax : want;
    } else {
      this.win = this.winBase;
    }
    const span = this.win + this.tauMax;
    if (this.decFilled < span + 1) {
      this.voiced = false;
      this.weak = false;
      return;
    }
    const x = this.scratch;
    const mask = this.decMask;
    const start = this.dw - span;
    let energy = 0;
    for (let k = 0; k < span; k++) {
      const v = this.decRing[(start + k) & mask]!;
      x[k] = v;
      if (k >= span - this.win) energy += v * v;
    }
    // Ventana fija = las `win` muestras más recientes; se comparan con τ antes.
    const newest = span - this.win;
    const rms = Math.sqrt(energy / this.win);
    this.rms = rms;

    // Cruces por cero de la señal sin filtrar, sobre los últimos ~8 ms.
    let crossings = 0;
    {
      const ring = this.rawRing;
      const fm = this.fullMask;
      const len = this.zcrLen;
      let prev = ring[(this.fw - len - 1) & fm]!;
      const eps = 1e-4;
      for (let k = len; k >= 1; k--) {
        const v = ring[(this.fw - k) & fm]!;
        if ((v > eps && prev < -eps) || (v < -eps && prev > eps)) crossings++;
        if (v > eps || v < -eps) prev = v;
      }
    }
    const zcrRate = (crossings * this.sr) / this.zcrLen;

    // CMNDF
    const d = this.diff;
    d[0] = 1;
    let running = 0;
    for (let tau = 1; tau <= this.tauMax; tau++) {
      let s = 0;
      for (let j = newest; j < span; j++) {
        const a = x[j]! - x[j - tau]!;
        s += a * a;
      }
      running += s;
      d[tau] = running > 0 ? (s * tau) / running : 1;
    }

    // Primera mínima por debajo del umbral; si no hay, la global.
    let best = -1;
    for (let tau = this.tauMin; tau <= this.tauMax; tau++) {
      if (d[tau]! < this.firstDip) {
        while (tau + 1 <= this.tauMax && d[tau + 1]! < d[tau]!) tau++;
        best = tau;
        break;
      }
    }
    if (best < 0) {
      let min = Infinity;
      for (let tau = this.tauMin; tau <= this.tauMax; tau++) {
        if (d[tau]! < min) {
          min = d[tau]!;
          best = tau;
        }
      }
    }
    // Guarda (a): 2.º armónico fuerte. Si el doble es claramente más periódico,
    // el elegido era la octava alta. (En una voz limpia d(2τ) ≈ d(τ) y no salta.)
    for (let guard = 0; guard < 2; guard++) {
      const dbl = this.localMin(2 * best);
      if (dbl < 0) break;
      // Solo si la mínima elegida es de verdad mala (> 0,1): con un 2.º
      // armónico fuerte, d(τ/2) ronda 0,17. Una voz diplofónica (subarmónico
      // de periodo doble, voz rasposa) da d(τ) ≈ 0,08 y d(2τ) ≈ 0,01: con el
      // umbral en 0,03 se iba a la octava baja el 78 % del tiempo (crítico,
      // ronda 2) y Formantes sonaba una octava abajo; su tono percibido es τ.
      if (d[best]! > 0.1 && d[dbl]! < 0.5 * d[best]!) best = dbl;
      else break;
    }

    const wasVoiced = this.voiced;
    const aperLimit = wasVoiced ? this.aperMax * 1.25 : this.aperMax;
    const rmsLimit = wasVoiced ? this.rmsGate * 0.7 : this.rmsGate;
    const zcrLimit = wasVoiced ? this.zcrMax * 1.2 : this.zcrMax;
    const aper = d[best]!;
    // Los cruces por cero solo vetan lo que ya es dudoso: una voz grave con aire
    // cruza mucho entre pulso y pulso (el ruido manda donde la onda es pequeña)
    // y sigue siendo voz clara; una «z» o un ruido donde el YIN ve una
    // periodicidad espuria, no.
    const noisy = zcrRate > zcrLimit && aper > 0.5 * aperLimit;
    if (aper >= aperLimit || rms < rmsLimit || noisy) {
      this.weak = !noisy && zcrRate <= zcrLimit && rms >= rmsLimit && aper < 1.8 * aperLimit;
      this.voiced = false;
      this.gapHops++;
      this.aperiodicity = aper;
      this.midi = NaN;
      this.pendingMidi = NaN;
      return;
    }

    let period = this.refinePeriod(best);
    let midi = 69 + 12 * Math.log2(this.sr / period / 440);

    // Guarda (b): saltos de ≥ 7 semitonos.
    const last = this.lastMidi;
    // La guarda vale con voz y en un hueco reciente (la «t» entre dos sílabas
    // a la misma altura: ahí el YIN puede ver una periodicidad aguda espuria).
    const recent = wasVoiced || this.gapHops * this.hopSamples <= GUARD_GAP_SEC * this.sr;
    if (recent && !Number.isNaN(last) && Math.abs(midi - last) >= 7) {
      let alt = -1;
      const half = this.localMin(Math.round(best / 2));
      const twice = this.localMin(2 * best);
      for (let c = 0; c < 2; c++) {
        const cand = c === 0 ? half : twice;
        if (cand < 0 || cand === best) continue;
        const pc = cand * this.dec;
        const mc = 69 + 12 * Math.log2(this.sr / pc / 440);
        // El periodo CORTO que sigue al tono anterior vale si es razonablemente
        // periódico (< 0,25): con jitter, una voz diplofónica pasa a ratos el
        // umbral de primera mínima en τ y la deja en 2τ. Una bajada de octava
        // de verdad no es periódica en τ/2, así que sigue pasando.
        const comparable = d[cand]! < Math.max(2 * aper, aper + 0.08, c === 0 ? HALF_OK : 0);
        // Volver al periodo LARGO (2τ) solo si el elegido es flojo: cualquier
        // múltiplo del periodo es igual de periódico, así que una vez en la
        // octava baja (un ataque mal leído) esta guarda la retenía para
        // siempre. Una voz con d(τ) ≈ 0,04 suena en τ (crítico, ronda 2: voz
        // diplofónica 78 % en la octava baja, y Formantes sonaba una abajo).
        if (c === 1 && aper < 0.1) continue;
        if (comparable && Math.abs(mc - last) < Math.abs(midi - last) - 3) {
          if (alt < 0 || d[cand]! < d[alt]!) alt = cand;
        }
      }
      if (alt >= 0) {
        best = alt;
        period = this.refinePeriod(best);
        midi = 69 + 12 * Math.log2(this.sr / period / 440);
      }
      if (Math.abs(midi - last) >= 7) {
        const pend = this.pendingMidi;
        if (!Number.isNaN(pend) && Math.abs(midi - pend) < 1) {
          // Confirmado en dos detecciones seguidas: es un salto de verdad.
          this.pendingMidi = NaN;
        } else {
          // Primera vez: se sostiene el tono anterior... salvo que cruce por
          // cero como un ruido: entonces es una consonante («t», «k») donde el
          // YIN ha visto una periodicidad aguda espuria, y sostenerla como voz
          // la metía en el corrector (−15 dB en el ataque de una sílaba de rap).
          this.pendingMidi = midi;
          this.aperiodicity = d[best]!;
          if (!wasVoiced) {
            // En un hueco: sigue siendo hueco (sin cambiar el periodo).
            this.voiced = false;
            this.weak = zcrRate <= zcrLimit;
            this.midi = NaN;
            this.gapHops++;
            return;
          }
          if (zcrRate > zcrLimit) {
            this.voiced = false;
            this.weak = false;
            this.midi = NaN;
            return;
          }
          this.voiced = true;
          this.midi = last;
          return;
        }
      } else {
        this.pendingMidi = NaN;
      }
    } else {
      this.pendingMidi = NaN;
    }

    this.voiced = true;
    this.weak = false;
    this.gapHops = 0;
    this.aperiodicity = d[best]!;
    this.period = period;
    this.midi = midi;
    this.lastMidi = midi;
  }

  /**
   * Del τ diezmado (con interpolación parabólica) al periodo a tasa completa:
   * diferencia cuadrática sobre unos pocos retardos alrededor de τ·dec y
   * parábola sobre la mínima.
   */
  private refinePeriod(tau: number): number {
    const d = this.diff;
    let shift = 0;
    if (tau > this.tauMin && tau < this.tauMax) {
      const a = d[tau - 1]!;
      const b = d[tau]!;
      const c = d[tau + 1]!;
      const den = a - 2 * b + c;
      if (den > 1e-12) shift = Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den));
    }
    const coarse = (tau + shift) * this.dec;
    const ring = this.fullRing;
    const fm = this.fullMask;
    const reach = this.dec + 1;
    const lo = Math.max(2, Math.floor(coarse) - reach);
    const count = Math.min(this.refine.length, Math.ceil(coarse) + reach - lo + 1);
    const hiLag = lo + count - 1;
    const wf = Math.max(64, Math.round(coarse));
    const base = this.fw - wf - hiLag;
    let bestK = -1;
    let bestV = Infinity;
    for (let k = 0; k < count; k++) {
      const lag = lo + k;
      let s = 0;
      for (let j = 0; j < wf; j++) {
        const a = ring[(base + j) & fm]! - ring[(base + j + lag) & fm]!;
        s += a * a;
      }
      this.refine[k] = s;
      if (s < bestV) {
        bestV = s;
        bestK = k;
      }
    }
    if (bestK <= 0 || bestK >= count - 1) return coarse;
    const a = this.refine[bestK - 1]!;
    const b = this.refine[bestK]!;
    const c = this.refine[bestK + 1]!;
    const den = a - 2 * b + c;
    const sh = den > 1e-18 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0;
    return lo + bestK + sh;
  }
}
