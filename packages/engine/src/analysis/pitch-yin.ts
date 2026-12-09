/**
 * Detector de f0 para voz: YIN de verdad y, encima, pYIN.
 *
 * El detector anterior (`render/pitch.ts` hasta la v3.18) se llamaba «a lo YIN»
 * y era una autocorrelación normalizada con un umbral fijo de energía y una
 * guarda de octava heurística: las sibilantes se colaban como tono, las notas
 * suaves se perdían y los tests admitían ±40 cents. Esto es lo que dice el
 * nombre:
 *
 * 1. **YIN** (de Cheveigné y Kawahara, 2002): función de diferencia
 *    d(τ) = Σ (x_j − x_{j+τ})², normalizada por su media acumulada (CMNDF
 *    d'(τ)), y el periodo es el PRIMER valle por debajo de un umbral —no el más
 *    hondo—, que es lo que evita leer el doble del periodo.
 * 2. **pYIN** (Mauch y Dixon, 2014): en vez de un umbral fijo, una distribución
 *    de umbrales (beta, media 0,15). Cada valle se lleva la probabilidad de los
 *    umbrales con los que habría ganado; la suma es la probabilidad de que el
 *    frame tenga voz (`voicedProb`). Un ruido —una «s», una respiración— tiene
 *    valles altos y casi no se lleva probabilidad.
 * 3. **Viterbi** sobre estados (altura en pasos de 20 cents + un estado sin
 *    voz) con saltos limitados por frame: un salto de octava aislado le cuesta
 *    más al camino que seguir en la nota, así que desaparece SIN mediana (la
 *    mediana aplanaba los ataques).
 *
 * Coste: la correlación va por FFT (`dsp/fft.ts`) empaquetando las dos señales
 * reales en una compleja, O(N log N) por frame; el valle elegido se refina
 * después con la diferencia EXACTA en doble precisión y una parábola, así que la
 * FFT en Float32 solo decide qué valle, nunca cuántos cents.
 *
 * Offline y determinista: misma entrada, misma salida. Aloca por llamada, no por
 * frame (los buffers de trabajo se crean una vez).
 */

import { Fft } from '../dsp/fft';

export interface YinOptions {
  /** Rango de búsqueda en Hz (voz humana por defecto: 70..1000). */
  minHz?: number;
  maxHz?: number;
  /** Salto entre frames, en samples. Por defecto 256. */
  hop?: number;
  /**
   * Media de la distribución de umbrales de pYIN. Por defecto 0,15: más bajo
   * es más exigente (menos voz), más alto acepta voz más ruidosa.
   */
  thresholdMean?: number;
  /** Probabilidad de quedarse con voz / sin voz de un frame al siguiente. */
  voicingStay?: number;
}

export interface YinTrack {
  /** f0 por frame en Hz; 0 = sin voz. */
  f0: Float32Array;
  /** 1 − d'(τ) del valle elegido (0..1): qué tan periódico es el frame. */
  confidence: Float32Array;
  /** Probabilidad de voz por frame (0..1), la de pYIN antes del Viterbi. */
  voicedProb: Float32Array;
  hop: number;
  sampleRate: number;
  /**
   * Muestra a la que corresponde el frame 0. El frame `f` describe el entorno de
   * `f * hop + offset` (el centro de lo que mira), no su primera muestra.
   */
  offset: number;
}

const DEFAULT_HOP = 256;
/** Ancho de un estado de altura del Viterbi. */
const BIN_CENTS = 20;
/** Salto máximo de un frame al siguiente, en estados (25 × 20 = 500 cents). */
const MAX_JUMP_BINS = 25;
/** Por debajo de este RMS no se busca tono (−80 dBFS). */
const SILENCE_RMS = 1e-4;
/** Umbrales discretos de pYIN. */
const N_THRESHOLDS = 100;
/** Un valle con d' por encima de esto no es un periodo limpio (guarda de octava). */
const OCTAVE_DIRTY = 0.05;
/** El doble de periodo gana si su d' es menor que esta fracción del valle. */
const OCTAVE_RATIO = 0.25;
/** Peso del valle más hondo cuando ningún valle pasa el umbral (pYIN: 0,01). */
const ABSOLUTE_MIN_WEIGHT = 0.01;

/** CDF discreta de la beta de umbrales: cdf[i] = P(umbral ≤ (i+1)/N). */
function thresholdCdf(mean: number): Float64Array {
  // Beta con α = 2 y β tal que la media sea `mean` (pYIN usa 0,1 / 0,15 / 0,2).
  const alpha = 2;
  const beta = Math.max(1.01, alpha / Math.max(0.02, Math.min(0.6, mean)) - alpha);
  const pdf = new Float64Array(N_THRESHOLDS);
  let sum = 0;
  for (let i = 0; i < N_THRESHOLDS; i++) {
    const x = (i + 0.5) / N_THRESHOLDS;
    const v = Math.pow(x, alpha - 1) * Math.pow(1 - x, beta - 1);
    pdf[i] = v;
    sum += v;
  }
  const cdf = new Float64Array(N_THRESHOLDS + 1);
  let acc = 0;
  for (let i = 0; i < N_THRESHOLDS; i++) {
    acc += pdf[i]! / sum;
    cdf[i + 1] = acc;
  }
  return cdf;
}

/** P(umbral < v) para la CDF discreta (lineal entre puntos). */
function cdfAt(cdf: Float64Array, v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  const x = v * N_THRESHOLDS;
  const i = Math.floor(x);
  const frac = x - i;
  return cdf[i]! + (cdf[Math.min(N_THRESHOLDS, i + 1)]! - cdf[i]!) * frac;
}

function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

/**
 * Diferencia exacta d(τ) en doble precisión (para refinar el valle elegido).
 * `from` es la primera muestra del frame, `w` la ventana de integración.
 */
function exactDiff(x: Float32Array, from: number, w: number, tau: number): number {
  let d = 0;
  const end = Math.min(from + w, x.length - tau);
  for (let j = from; j < end; j++) {
    const v = x[j]! - x[j + tau]!;
    d += v * v;
  }
  return d;
}

/**
 * Diezmado ×2 con un FIR de media banda (sinc con ventana Blackman, 31 tomas).
 * La f0 de una voz y sus primeros armónicos viven muy por debajo de 10 kHz: el
 * análisis de valles a media frecuencia de muestreo cuesta la cuarta parte y el
 * periodo se REFINA después a la frecuencia original, así que no se pierde
 * precisión (medido: < 0,05 cents de diferencia en 80-900 Hz).
 */
function decimate2(x: Float32Array): Float32Array {
  const M = 15;
  const taps = new Float64Array(2 * M + 1);
  let sum = 0;
  for (let k = -M; k <= M; k++) {
    const sinc = k === 0 ? 0.5 : Math.sin(0.5 * Math.PI * k) / (Math.PI * k);
    const w = 0.42 + 0.5 * Math.cos((Math.PI * k) / (M + 1)) + 0.08 * Math.cos((2 * Math.PI * k) / (M + 1));
    taps[k + M] = sinc * w;
    sum += sinc * w;
  }
  for (let k = 0; k < taps.length; k++) taps[k] = taps[k]! / sum;
  const n = x.length >> 1;
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const c = 2 * i;
    let acc = 0;
    for (let k = -M; k <= M; k++) {
      const j = c + k;
      if (j >= 0 && j < x.length) acc += taps[k + M]! * x[j]!;
    }
    y[i] = acc;
  }
  return y;
}

interface Candidate {
  /** Periodo refinado en samples (fraccionario). */
  period: number;
  prob: number;
  /** d'(τ) del valle: cuánto de aperiódico tiene. */
  aperiodicity: number;
}

/** Curva de f0 de una señal mono con YIN + pYIN + Viterbi. */
export function detectPitchYin(mono: Float32Array, sampleRate: number, opts: YinOptions = {}): YinTrack {
  const minHz = Math.max(20, opts.minHz ?? 70);
  const maxHz = Math.max(minHz * 1.5, opts.maxHz ?? 1000);
  const hop = Math.max(1, Math.round(opts.hop ?? DEFAULT_HOP));
  const stay = Math.min(0.9999, Math.max(0.5, opts.voicingStay ?? 0.99));
  const minLag = Math.max(2, Math.floor(sampleRate / maxHz));
  const maxLag = Math.max(minLag + 2, Math.ceil(sampleRate / minHz));
  const w = maxLag;
  const span = w + maxLag + 1;
  const frames = mono.length >= span ? Math.floor((mono.length - span) / hop) + 1 : 0;
  const offset = Math.round(w / 2 + maxLag / 4);

  const f0 = new Float32Array(frames);
  const confidence = new Float32Array(frames);
  const voicedProb = new Float32Array(frames);
  if (frames === 0) return { f0, confidence, voicedProb, hop, sampleRate, offset };

  // Los valles se buscan a media frecuencia de muestreo cuando sobra (≥ 32 kHz);
  // el periodo elegido se refina luego sobre `mono` a la frecuencia original.
  const dec = sampleRate >= 32000 ? 2 : 1;
  const ax = dec === 2 ? decimate2(mono) : mono;
  const aMinLag = Math.max(2, Math.floor(sampleRate / dec / maxHz));
  const aMaxLag = Math.max(aMinLag + 2, Math.ceil(sampleRate / dec / minHz));
  const aw = aMaxLag;

  // Energías por prefijo (doble precisión): e(τ) = Σ_{j=τ}^{τ+W-1} x_j².
  const sq = new Float64Array(ax.length + 1);
  for (let i = 0; i < ax.length; i++) sq[i + 1] = sq[i]! + ax[i]! * ax[i]!;

  const n = nextPow2(aw + aMaxLag + 1);
  const fft = new Fft(n);
  const re = new Float32Array(n);
  const im = new Float32Array(n);
  const pr = new Float32Array(n);
  const pi = new Float32Array(n);
  const cmndf = new Float64Array(aMaxLag + 2);
  const cdf = thresholdCdf(opts.thresholdMean ?? 0.15);

  // Estados de altura del Viterbi.
  const bins = Math.ceil((1200 * Math.log2(maxHz / minHz)) / BIN_CENTS) + 1;
  const binOf = (hz: number): number =>
    Math.max(0, Math.min(bins - 1, Math.round((1200 * Math.log2(hz / minHz)) / BIN_CENTS)));
  const candidates: Candidate[][] = new Array<Candidate[]>(frames);
  const troughTau: number[] = [];
  const troughVal: number[] = [];

  for (let f = 0; f < frames; f++) {
    const fullFrom = f * hop;
    const from = Math.round(fullFrom / dec);
    const list: Candidate[] = [];
    candidates[f] = list;
    if (from + aw + aMaxLag + 1 > ax.length) continue;
    const e0 = sq[from + aw]! - sq[from]!;
    if (Math.sqrt(e0 / aw) < SILENCE_RMS) continue;

    // Correlación cruzada a·b por FFT empaquetada: z = a + i·b.
    for (let i = 0; i < n; i++) {
      re[i] = i < aw ? ax[from + i]! : 0;
      im[i] = i < aw + aMaxLag + 1 ? ax[from + i]! : 0;
    }
    fft.forward(re, im);
    // A = (Z[k] + conj Z[N-k]) / 2 ; B = (Z[k] − conj Z[N-k]) / 2i ; P = conj(A)·B.
    for (let k = 0; k < n; k++) {
      const k2 = (n - k) & (n - 1);
      const zr = re[k]!;
      const zi = im[k]!;
      const cr = re[k2]!;
      const ci = -im[k2]!;
      const ar = 0.5 * (zr + cr);
      const ai = 0.5 * (zi + ci);
      // (z − c) / 2i = (zi − ci)/2 − i (zr − cr)/2
      const br = 0.5 * (zi - ci);
      const bi = -0.5 * (zr - cr);
      pr[k] = ar * br + ai * bi;
      pi[k] = ar * bi - ai * br;
    }
    fft.inverse(pr, pi);

    // CMNDF: d'(τ) = d(τ) · τ / Σ_{j=1..τ} d(j).
    cmndf[0] = 1;
    let running = 0;
    for (let tau = 1; tau <= aMaxLag; tau++) {
      const et = sq[from + tau + aw]! - sq[from + tau]!;
      const d = Math.max(0, e0 + et - 2 * pr[tau]!);
      running += d;
      cmndf[tau] = running > 0 ? (d * tau) / running : 1;
    }

    // Valles locales dentro del rango de búsqueda.
    troughTau.length = 0;
    troughVal.length = 0;
    for (let tau = aMinLag; tau <= aMaxLag - 1; tau++) {
      const v = cmndf[tau]!;
      if (v < cmndf[tau - 1]! && v <= cmndf[tau + 1]!) {
        troughTau.push(tau);
        troughVal.push(v);
      }
    }
    if (troughTau.length === 0) continue;

    // pYIN: el valle j gana los umbrales s con valor_j < s ≤ mín(valores anteriores).
    let prefixMin = Infinity;
    let globalIdx = 0;
    const probs: number[] = [];
    for (let j = 0; j < troughTau.length; j++) {
      const v = troughVal[j]!;
      const upper = Math.min(1, prefixMin);
      probs.push(upper > v ? cdfAt(cdf, upper) - cdfAt(cdf, v) : 0);
      if (v < prefixMin) prefixMin = v;
      if (v < troughVal[globalIdx]!) globalIdx = j;
    }
    // Los umbrales por debajo de todos los valles: el más hondo, con peso pequeño.
    probs[globalIdx] = probs[globalIdx]! + ABSOLUTE_MIN_WEIGHT * cdfAt(cdf, troughVal[globalIdx]!);

    // Guarda de octava (la debilidad conocida de YIN): con el 2.º armónico
    // cerca de F1, el valle de MEDIO periodo baja de los umbrales y se lleva la
    // probabilidad aunque el periodo entero sea mucho más limpio (medido en una
    // «a» a 330 Hz: d'(T/2) = 0,11 frente a d'(T) = 0,002). Si un valle no es
    // limpio y el del doble de periodo lo es cuatro veces más, su probabilidad
    // pasa al doble. Una señal periódica de verdad en τ tiene d'(τ) ≈ 0 y no se
    // toca.
    for (let j = 0; j < troughTau.length; j++) {
      const v = troughVal[j]!;
      if (probs[j]! <= 0 || v <= OCTAVE_DIRTY) continue;
      const want = 2 * troughTau[j]!;
      for (let k = j + 1; k < troughTau.length; k++) {
        if (Math.abs(troughTau[k]! - want) > want * 0.04) continue;
        if (troughVal[k]! < v * OCTAVE_RATIO) {
          probs[k] = probs[k]! + probs[j]!;
          probs[j] = 0;
        }
        break;
      }
    }

    let total = 0;
    for (let j = 0; j < troughTau.length; j++) {
      const p = probs[j]!;
      if (p < 1e-4) continue;
      total += p;
      // Refinado exacto a la frecuencia ORIGINAL: el mínimo de d(τ) cerca de
      // dec·τ y una parábola alrededor, en doble precisión.
      let tau = troughTau[j]! * dec;
      if (dec > 1) {
        let bestD = Infinity;
        const c = tau;
        for (let t = Math.max(minLag, c - dec); t <= Math.min(maxLag, c + dec); t++) {
          const d = exactDiff(mono, fullFrom, w, t);
          if (d < bestD) {
            bestD = d;
            tau = t;
          }
        }
      }
      if (tau - 1 < 1) continue;
      const y0 = exactDiff(mono, fullFrom, w, tau - 1);
      const y1 = exactDiff(mono, fullFrom, w, tau);
      const y2 = exactDiff(mono, fullFrom, w, tau + 1);
      const den = y0 - 2 * y1 + y2;
      const shift = den > 1e-12 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / den)) : 0;
      list.push({ period: tau + shift, prob: p, aperiodicity: troughVal[j]! });
    }
    voicedProb[f] = Math.min(1, total);
  }

  // ── Viterbi: estados = un bin de altura por candidato + «sin voz» ─────────
  // Los estados de voz son DISPERSOS (solo existen donde hay candidato), así que
  // el coste es frames × candidatos² y no frames × bins².
  const logStay = Math.log(stay);
  const logSwitch = Math.log(1 - stay);
  // Triangular RELATIVA (0 en el mismo bin): con un solo estado sin voz, una
  // normalización por bins penalizaría seguir en la nota frente a «sin voz».
  const logTri = new Float64Array(MAX_JUMP_BINS + 1);
  for (let d = 0; d <= MAX_JUMP_BINS; d++) logTri[d] = Math.log((MAX_JUMP_BINS + 1 - d) / (MAX_JUMP_BINS + 1));
  const logEnterVoiced = logSwitch - Math.log(bins);

  /** Para cada frame: puntuaciones de sus candidatos (y del sin-voz al final). */
  const scores: Float64Array[] = new Array<Float64Array>(frames);
  const back: Int32Array[] = new Array<Int32Array>(frames);
  const UNVOICED = -1;
  for (let f = 0; f < frames; f++) {
    const cands = candidates[f]!;
    const k = cands.length;
    const sc = new Float64Array(k + 1);
    const bk = new Int32Array(k + 1);
    const vp = voicedProb[f]!;
    const obsUnvoiced = Math.log(Math.max(1e-6, 1 - vp));
    if (f === 0) {
      for (let c = 0; c < k; c++) sc[c] = Math.log(cands[c]!.prob) + Math.log(0.5 / bins);
      sc[k] = obsUnvoiced + Math.log(0.5);
      bk.fill(UNVOICED);
    } else {
      const prev = candidates[f - 1]!;
      const ps = scores[f - 1]!;
      const pk = prev.length;
      for (let c = 0; c < k; c++) {
        const bin = binOf(sampleRate / cands[c]!.period);
        // Desde sin-voz.
        let best = ps[pk]! + logEnterVoiced;
        let arg = UNVOICED;
        for (let p = 0; p < pk; p++) {
          const d = Math.abs(binOf(sampleRate / prev[p]!.period) - bin);
          if (d > MAX_JUMP_BINS) continue;
          const s = ps[p]! + logStay + logTri[d]!;
          if (s > best) {
            best = s;
            arg = p;
          }
        }
        sc[c] = best + Math.log(cands[c]!.prob);
        bk[c] = arg;
      }
      // Al sin-voz: desde sin-voz o desde cualquier candidato.
      let best = ps[pk]! + logStay;
      let arg = UNVOICED;
      for (let p = 0; p < pk; p++) {
        const s = ps[p]! + logSwitch;
        if (s > best) {
          best = s;
          arg = p;
        }
      }
      sc[k] = best + obsUnvoiced;
      bk[k] = arg;
    }
    scores[f] = sc;
    back[f] = bk;
  }

  // Camino de vuelta.
  const last = scores[frames - 1]!;
  let state = last.length - 1;
  for (let c = 0; c < last.length - 1; c++) if (last[c]! > last[state]!) state = c;
  for (let f = frames - 1; f >= 0; f--) {
    const cands = candidates[f]!;
    const isUnvoiced = state === cands.length || state === UNVOICED;
    if (!isUnvoiced) {
      const cand = cands[state]!;
      f0[f] = sampleRate / cand.period;
      confidence[f] = Math.max(0, Math.min(1, 1 - cand.aperiodicity));
    }
    const prevState = back[f]![isUnvoiced ? cands.length : state]!;
    if (f > 0) state = prevState === UNVOICED ? candidates[f - 1]!.length : prevState;
  }

  return { f0, confidence, voicedProb, hop, sampleRate, offset };
}
