/**
 * Detección de tonalidad.
 *
 * El croma no se calcula sumando bins de una FFT: se calculan los PICOS
 * espectrales, se refinan por interpolación parabólica y se mapean a clases de
 * altura con una ventana coseno². La diferencia importa en los graves: un 808
 * en Do1 tiene su fundamental a 32,7 Hz y, con un croma de bins, la fuga de la
 * ventana reparte esa energía entre Re y Si; con picos, la fundamental cae en
 * Do y la quinta (tercer armónico) no se lleva el crédito. Por debajo de
 * 100 Hz ni los picos bastan cuando la nota es corta (un 808 de media negra):
 * ahí la altura la da un seguimiento de f0 en el tiempo (`bassTrack`).
 *
 * Tres detalles más, cada uno por un error observado:
 *
 * - **Afinación**: si el tema está a -18 cents (pasa en vinilos y en samples
 *   grabados a otra referencia), el croma pierde energía entre dos semitonos.
 *   Se estima la desviación global y se corrige antes de mapear, pero solo
 *   cuando la música entera la comparte: un beat de batería y 808 se queda en
 *   La 440 (`TuningVotes`).
 * - **Supresión de armónicos**: un Do4 con mucho quinto armónico parece tener
 *   un Mi. Si existe un pico fuerte en f/2 o f/3, el pico actual es un armónico
 *   y se atenúa. Así el croma representa notas tocadas, no su serie armónica.
 * - **Perfiles**: se combinan Bgate (el que mejor mide en música popular), el
 *   de Krumhansl-Kessler (percepción) y el de Temperley (corpus). Uno solo se
 *   equivoca en los casos que otro acierta; el promedio es más estable que
 *   cualquiera de los tres.
 */

import { Fft } from '../dsp/fft';
import { Biquad } from '../dsp/filters';
import { detectPitchYin } from './pitch-yin';
import { clamp01, hannWindow } from './signal';
import {
  KEY_MODE_LABELS,
  NOTE_NAMES,
  type KeyCandidate,
  type KeyEstimate,
  type KeyMode,
} from './types';

export interface ChromaOptions {
  /** Ventana máxima de FFT. Por defecto 16384 (~0,74 s a 22 kHz). */
  maxFftSize?: number;
  /** Ventana mínima. Por defecto 4096. */
  minFftSize?: number;
  /** Fundamental más grave que se considera. Por defecto 20 Hz (Mi0: los 808 bajan de 30). */
  minHz?: number;
  /** Armónico más agudo que se considera. Por defecto 3500 Hz. */
  maxHz?: number;
}

const DEFAULT_MIN_HZ = 20;
const DEFAULT_MAX_HZ = 3500;
const DEFAULT_MAX_FFT = 16384;
const DEFAULT_MIN_FFT = 4096;
/** Un pico por debajo de esta fracción del máximo del frame no es señal. */
const PEAK_FLOOR = 0.01;

interface SpectralPeak {
  hz: number;
  amp: number;
}

export interface TonalProfile {
  /** Croma global, normalizado a máximo 1. */
  chroma: Float32Array;
  /** Croma de los graves (< 220 Hz), normalizado a máximo 1. */
  bass: Float32Array;
  /** Desviación de afinación en semitonos (-0.5..0.5). */
  tuningSemitones: number;
  /** 0..1 — claridad del croma (1 = una nota, 0 = ruido uniforme). */
  clarity: number;
}

/** Mayor potencia de dos ≤ n, acotada al rango del croma. */
function chromaFftSize(n: number, minSize: number, maxSize: number): number {
  let size = 1;
  while (size * 2 <= Math.min(n, maxSize)) size *= 2;
  return Math.max(minSize, size);
}

/** Picos espectrales de un frame, con frecuencia refinada y amplitud. */
function framePeaks(
  mag: Float64Array,
  bins: number,
  hzPerBin: number,
  minHz: number,
  maxHz: number,
  out: SpectralPeak[],
): void {
  out.length = 0;
  const kMin = Math.max(2, Math.floor(minHz / hzPerBin));
  const kMax = Math.min(bins - 2, Math.ceil(maxHz / hzPerBin));
  if (kMax <= kMin) return;

  let frameMax = 0;
  for (let k = kMin; k <= kMax; k++) if (mag[k]! > frameMax) frameMax = mag[k]!;
  if (frameMax <= 1e-9) return;
  const floor = frameMax * PEAK_FLOOR;

  for (let k = kMin; k <= kMax; k++) {
    const a = mag[k - 1]!;
    const b = mag[k]!;
    const c = mag[k + 1]!;
    if (b <= floor || b <= a || b < c) continue;

    // Interpolación parabólica en log-magnitud: frecuencia sub-bin y amplitud
    // corregida. Sin ella, un La de 440 Hz a 22 kHz cae a 2,7 Hz de un bin y
    // el croma lo reparte entre La y La#.
    const la = Math.log(a + 1e-12);
    const lb = Math.log(b + 1e-12);
    const lc = Math.log(c + 1e-12);
    const denom = la - 2 * lb + lc;
    const shift = Math.abs(denom) > 1e-12 ? Math.max(-0.5, Math.min(0.5, (0.5 * (la - lc)) / denom)) : 0;
    const amp = Math.exp(lb - 0.25 * (la - lc) * shift);
    const hz = (k + shift) * hzPerBin;
    if (hz >= minHz && hz <= maxHz) out.push({ hz, amp });
  }
}

/** Magnitud en un bin cercano a `hz` (para la comprobación de subarmónicos). */
function magNear(mag: Float64Array, hz: number, hzPerBin: number, bins: number): number {
  const k = Math.round(hz / hzPerBin);
  if (k < 1 || k >= bins) return 0;
  let best = 0;
  for (let d = -1; d <= 1; d++) {
    const i = k + d;
    if (i >= 0 && i < bins && mag[i]! > best) best = mag[i]!;
  }
  return best;
}

/** Picos ya ponderados de cada frame con señal, más la afinación global. */
interface PeakAnalysis {
  /** Picos por frame con señal (los frames vacíos no están). */
  frames: SpectralPeak[][];
  /** Índice de frame (en saltos de `hop`) de cada entrada de `frames`. */
  frameIndex: number[];
  tuningSemitones: number;
  hop: number;
  size: number;
}

/**
 * Pasada 1 del croma: picos de todos los frames (con la supresión de armónicos y
 * el peso de los graves ya aplicados) y la afinación global. Guardar los picos
 * (no la FFT) permite corregir la afinación y mapear en una segunda pasada sin
 * repetir las transformadas. La comparten el croma global (`tonalProfile`) y el
 * croma por frame (`chromaFrames`, el de los acordes).
 */
function analyzePeaks(pcm: Float32Array, sampleRate: number, opts: ChromaOptions): PeakAnalysis | null {
  if (!(sampleRate > 0) || pcm.length < DEFAULT_MIN_FFT) return null;
  const minHz = opts.minHz ?? DEFAULT_MIN_HZ;
  const maxHz = opts.maxHz ?? DEFAULT_MAX_HZ;
  const size = chromaFftSize(pcm.length, opts.minFftSize ?? DEFAULT_MIN_FFT, opts.maxFftSize ?? DEFAULT_MAX_FFT);
  const hop = Math.max(1, Math.floor(size / 2));
  const fft = new Fft(size);
  const win = hannWindow(size);
  const re = new Float32Array(size);
  const im = new Float32Array(size);
  const mag = new Float64Array(size / 2);
  const bins = size / 2;
  const hzPerBin = sampleRate / size;
  const frames = Math.max(0, Math.floor((pcm.length - size) / hop) + 1);
  if (frames < 1) return null;

  const framePeaksList: SpectralPeak[][] = [];
  const frameIndex: number[] = [];
  const tuning = new TuningVotes();
  const bass = bassTrack(pcm, sampleRate, minHz);

  for (let f = 0; f < frames; f++) {
    const off = f * hop;
    for (let i = 0; i < size; i++) {
      re[i] = pcm[off + i]! * win[i]!;
      im[i] = 0;
    }
    fft.forward(re, im);
    for (let k = 0; k < bins; k++) mag[k] = Math.hypot(re[k]!, im[k]!);
    const peaks: SpectralPeak[] = [];
    framePeaks(mag, bins, hzPerBin, minHz, maxHz, peaks);
    if (bass) replaceBassPeaks(peaks, bass, off, size, win, minHz);
    if (peaks.length === 0) continue;

    for (const peak of peaks) {
      tuning.vote(12 * Math.log2(peak.hz / 440), peak.amp, tuningResolutionTrust(peak.hz, hzPerBin));
    }
    // La supresión de armónicos necesita la magnitud del frame; se guarda el
    // peso ya calculado junto al pico.
    const weighted = peaks.map((peak) => {
      let weight = peak.amp;
      if (peak.hz >= minHz * 2) {
        const half = magNear(mag, peak.hz / 2, hzPerBin, bins);
        if (half > peak.amp * 0.28) weight *= 0.35;
        else if (peak.hz >= minHz * 3) {
          const third = magNear(mag, peak.hz / 3, hzPerBin, bins);
          if (third > peak.amp * 0.3) weight *= 0.5;
        }
      }
      // Los graves definen la tónica: un 808 o un bajo en la fundamental pesa
      // más que el mismo croma dos octavas arriba.
      if (peak.hz < 220) weight *= 1.7;
      return { hz: peak.hz, amp: weight };
    });
    framePeaksList.push(weighted);
    frameIndex.push(f);
  }

  if (framePeaksList.length === 0) return null;
  const tuningSemitones = tuning.estimate();
  return { frames: framePeaksList, frameIndex, tuningSemitones, hop, size };
}

/**
 * Por debajo de esto la altura de los picos de la FFT no vale: la sustituye el
 * seguimiento de f0 en el tiempo (`bassTrack`).
 */
const BASS_TRACK_MAX_HZ = 100;
/**
 * Decimación del seguimiento del bajo (a la frecuencia de análisis, 22 050 / 4 ≈ 5512 Hz).
 * Con 8 el salto era de 11,6 ms y en una semicorchea a 140 cabían muy pocos frames
 * quietos; con 2 volvía a acertar menos (V24-08: la tabla está en `analysis-808-v1.test.ts`).
 */
const BASS_TRACK_DECIMATE = 4;
/** Salto del seguimiento, en muestras decimadas (~5,8 ms a 5512 Hz). */
const BASS_TRACK_HOP = 32;
/** Dos frames vecinos a más de esto (cents) no son una nota quieta: glide o ataque. */
const BASS_STEADY_CENTS = 25;
/** Periodicidad mínima (1 − d' de YIN) para creerse la f0 de un frame. */
const BASS_MIN_CONFIDENCE = 0.8;

/** Frames del bajo con una f0 quieta: centro (muestra del pcm), f0 y amplitud. */
interface BassTrack {
  centre: Float64Array;
  hz: Float64Array;
  amp: Float64Array;
  count: number;
  /** Media anchura (en muestras del pcm) que representa cada frame. */
  halfSpan: number;
}

/**
 * La altura de los graves, medida en el TIEMPO y no en la FFT.
 *
 * Un 808 en Do1 son 32,7 Hz y el Do# está a 1,9 Hz. Una nota de 808 de media
 * negra a 140 dura 0,21 s: siete ciclos, y su pico espectral mide 1/0,21 ≈
 * 5 Hz de ancho —más de dos semitonos—, con el ataque del 808 (que arranca
 * agudo y cae a la nota en 40 ms) tirando del centro hacia arriba. Medido en el
 * kit de «Nuevo beat» (N-06, crítico ronda 2): con notas de 808 cortas, el
 * croma daba Do# por encima de Do aunque el 808 está clavado en Do. Ninguna
 * ventana de FFT lo arregla —el problema es la duración de la nota, no la
 * resolución del análisis—; contar ciclos sí: YIN sobre los graves filtrados
 * mide el periodo de cada 6 ms, y solo se quedan los frames en los que la f0
 * no se mueve (fuera ataques, glides y el barrido del bombo).
 *
 * `null` si no hay señal periódica en los graves: entonces se queda la FFT.
 */
function bassTrack(pcm: Float32Array, sampleRate: number, minHz: number): BassTrack | null {
  const rate = sampleRate / BASS_TRACK_DECIMATE;
  if (!(rate >= BASS_TRACK_MAX_HZ * 4)) return null;
  const lp1 = new Biquad().lowpass(BASS_TRACK_MAX_HZ * 1.5, 0.707, sampleRate);
  const lp2 = new Biquad().lowpass(BASS_TRACK_MAX_HZ * 1.5, 0.707, sampleRate);
  const lp3 = new Biquad().lowpass(BASS_TRACK_MAX_HZ * 1.5, 0.707, sampleRate);
  const n = Math.floor(pcm.length / BASS_TRACK_DECIMATE);
  if (n < 64) return null;
  const low = new Float32Array(n);
  for (let i = 0, j = 0; i < pcm.length && j < n; i++) {
    const y = lp3.tick(lp2.tick(lp1.tick(pcm[i]!)));
    if (i % BASS_TRACK_DECIMATE === 0) low[j++] = y;
  }
  const track = detectPitchYin(low, rate, {
    minHz: Math.max(20, minHz * 0.95),
    maxHz: BASS_TRACK_MAX_HZ * 1.2,
    hop: BASS_TRACK_HOP,
  });
  const frames = track.f0.length;
  if (frames < 3) return null;
  const centre = new Float64Array(frames);
  const hz = new Float64Array(frames);
  const amp = new Float64Array(frames);
  const half = BASS_TRACK_HOP / 2;
  let count = 0;
  for (let f = 1; f + 1 < frames; f++) {
    const f0 = track.f0[f]!;
    if (!(f0 > 0) || track.confidence[f]! < BASS_MIN_CONFIDENCE) continue;
    const prev = track.f0[f - 1]!;
    const next = track.f0[f + 1]!;
    if (!(prev > 0) || !(next > 0)) continue;
    if (Math.abs(1200 * Math.log2(f0 / prev)) > BASS_STEADY_CENTS) continue;
    if (Math.abs(1200 * Math.log2(next / f0)) > BASS_STEADY_CENTS) continue;
    const at = f * BASS_TRACK_HOP + track.offset;
    const from = Math.max(0, Math.round(at - half));
    const to = Math.min(n, Math.round(at + half));
    let energy = 0;
    for (let i = from; i < to; i++) energy += low[i]! * low[i]!;
    const rms = to > from ? Math.sqrt(energy / (to - from)) : 0;
    if (!(rms > 0)) continue;
    centre[count] = at * BASS_TRACK_DECIMATE;
    hz[count] = f0;
    // Amplitud de pico de la sinusoide: así pesa como la habría pesado la FFT.
    amp[count] = rms * Math.SQRT2;
    count++;
  }
  if (count === 0) return null;
  return { centre, hz, amp, count, halfSpan: (BASS_TRACK_HOP * BASS_TRACK_DECIMATE) / 2 };
}

/**
 * Cambia los picos graves de un frame de FFT por los frames quietos del
 * seguimiento del bajo que caen dentro de él, con la misma escala de amplitud
 * que tendría el pico de una sinusoide bajo la ventana de Hann (A/2 · Σw).
 * Si el bajo no tiene ningún frame quieto en esta ventana, el frame se queda
 * con sus picos de FFT: mejor una altura aproximada que ninguna.
 */
function replaceBassPeaks(
  peaks: SpectralPeak[],
  bass: BassTrack,
  off: number,
  size: number,
  win: Float32Array,
  minHz: number,
): void {
  const end = off + size;
  const span = bass.halfSpan * 2;
  let first = -1;
  for (let j = 0; j < bass.count; j++) {
    const c = bass.centre[j]!;
    if (c < off) continue;
    if (c >= end) break;
    if (first < 0) {
      first = j;
      // Los picos graves de la FFT salen: el seguimiento manda en esta ventana.
      let w = 0;
      for (let i = 0; i < peaks.length; i++) if (peaks[i]!.hz >= BASS_TRACK_MAX_HZ) peaks[w++] = peaks[i]!;
      peaks.length = w;
    }
    const hz = bass.hz[j]!;
    if (hz < minHz || hz >= BASS_TRACK_MAX_HZ) continue;
    const weight = win[Math.min(size - 1, Math.max(0, Math.round(c - off)))]!;
    peaks.push({ hz, amp: (bass.amp[j]! / 2) * weight * span });
  }
}

/** Resolución del histograma de afinación: un cent por casilla. */
const TUNING_BINS = 100;
/** Media anchura (cents) de la ventana con que se agrupa una afinación. */
const TUNING_SPREAD = 8;
/**
 * Fracción de la masa de la moda que tiene que reunir La 440 para quedarse.
 * La referencia gana los empates: es a la que renderiza cualquier DAW.
 */
const TUNING_REFERENCE_SHARE = 0.5;

/**
 * Fracción mínima de la masa tonal que tiene que poder votar. Medido en N-06:
 * la música con armonía en los medios vota en torno a la mitad de su masa o
 * más; un beat de 808 y batería, menos del 1 % (el 808 vive donde no se
 * resuelven cents). Con tan pocos votos la moda es la de unos restos de
 * palmada o del bombo, no la afinación del tema.
 */
const TUNING_MIN_EVIDENCE = 0.1;

/**
 * Fracción mínima de todos los votos que tiene que reunir la moda. Repartidos
 * al azar, ±8 cents se llevan un 17 %: por debajo de esto no hay afinación,
 * hay picos sueltos.
 */
const TUNING_MIN_CONCENTRATION = 0.35;

/**
 * Cuánto vale el voto de afinación de un pico según la resolución de la FFT a
 * su frecuencia. Un bin son 1,35 Hz: a 33 Hz (el 808 en Do1) eso son 70 cents,
 * y la interpolación de una nota corta —o con el bombo filtrándose al lado—
 * se desvía decenas de cents (medido: +18 a +41 ct con el 808 clavado en Do).
 * Esos picos siguen contando para el CROMA —caen en su semitono de sobra—,
 * pero no pueden decidir la afinación. Votan entero con una resolución mejor
 * que 0,1 semitonos y nada por encima de 0,3.
 */
function tuningResolutionTrust(hz: number, hzPerBin: number): number {
  if (!(hz > 0)) return 0;
  const resolution = 12 * Math.log2(1 + hzPerBin / hz);
  return clamp01((0.15 - resolution) / 0.1);
}

/**
 * Votos de afinación: la desviación de cada pico respecto al semitono más
 * cercano, en un histograma circular de un cent.
 *
 * Antes era la media circular de TODOS los picos, y en un beat esa media no es
 * de nadie (N-06, crítico ronda 2): el kit de trap de la librería tiene el 808
 * en Do clavado y el bombo en Sol#+41 ct, y la media cayó en +38 ct. Con la
 * rejilla corrida 38 ct, el 808 quedaba a 0,38 semitonos del centro de Do y la
 * ventana coseno² le dejaba un 13 % de su peso: la tonalidad pasaba a
 * depender del bombo. La moda no promedia dos afinaciones que no comparten
 * nada: elige el grupo con más masa. Y La 440 se queda mientras reúna al menos
 * la mitad de esa masa, porque correr la rejilla solo vale la pena cuando la
 * música entera está corrida (un vinilo, un sample a otra referencia), no
 * cuando un golpe de batería viene afinado a su aire.
 */
class TuningVotes {
  private readonly mass = new Float64Array(TUNING_BINS);
  private readonly re = new Float64Array(TUNING_BINS);
  private readonly im = new Float64Array(TUNING_BINS);
  /** Suma de los votos que cuentan para la afinación. */
  total = 0;
  /** Suma de TODOS los picos tonales, voten o no (el 808 no vota). */
  peakMass = 0;

  /** Un pico de amplitud `amp`; `trust` (0..1) es cuánto vale su voto. */
  vote(semitones: number, amp: number, trust: number): void {
    if (!(amp > 0) || !Number.isFinite(semitones)) return;
    this.peakMass += amp;
    const weight = amp * trust;
    if (!(weight > 0)) return;
    const deviation = semitones - Math.round(semitones); // -0,5..0,5
    const bin = (((Math.round(deviation * TUNING_BINS) % TUNING_BINS) + TUNING_BINS) % TUNING_BINS);
    const phase = 2 * Math.PI * deviation;
    this.mass[bin] = this.mass[bin]! + weight;
    this.re[bin] = this.re[bin]! + weight * Math.cos(phase);
    this.im[bin] = this.im[bin]! + weight * Math.sin(phase);
    this.total += weight;
  }

  /** Masa de la ventana de ±TUNING_SPREAD cents centrada en `bin`. */
  private windowMass(bin: number): number {
    let sum = 0;
    for (let d = -TUNING_SPREAD; d <= TUNING_SPREAD; d++) {
      sum += this.mass[(((bin + d) % TUNING_BINS) + TUNING_BINS) % TUNING_BINS]!;
    }
    return sum;
  }

  /** Afinación en semitonos (-0,5..0,5); 0 si la referencia aguanta. */
  estimate(): number {
    if (!(this.total > 0) || this.total < this.peakMass * TUNING_MIN_EVIDENCE) return 0;
    let mode = 0;
    let modeMass = -1;
    for (let b = 0; b < TUNING_BINS; b++) {
      const m = this.windowMass(b);
      if (m > modeMass) {
        modeMass = m;
        mode = b;
      }
    }
    if (this.windowMass(0) >= modeMass * TUNING_REFERENCE_SHARE) return 0;
    if (modeMass < this.total * TUNING_MIN_CONCENTRATION) return 0;
    // La moda se afina con la media circular de SU grupo, no del histograma
    // entero: así sale al cent aunque haya otro grupo lejos.
    let re = 0;
    let im = 0;
    for (let d = -2 * TUNING_SPREAD; d <= 2 * TUNING_SPREAD; d++) {
      const b = (((mode + d) % TUNING_BINS) + TUNING_BINS) % TUNING_BINS;
      re += this.re[b]!;
      im += this.im[b]!;
    }
    return Math.atan2(im, re) / (2 * Math.PI);
  }
}

/** Pasada 2 de un frame: cada pico a su clase de altura, con la afinación corregida. */
function mapFrame(peaks: SpectralPeak[], tuningSemitones: number, chroma: Float64Array, bass: Float64Array): void {
  chroma.fill(0);
  bass.fill(0);
  for (const peak of peaks) {
    const midi = 69 + 12 * Math.log2(peak.hz / 440) - tuningSemitones;
    const nearest = Math.round(midi);
    const deviation = midi - nearest;
    // Ventana coseno²: solo el pico que cae cerca del centro del semitono
    // aporta entero; uno a medio camino se reparte entre los dos vecinos.
    const w = Math.cos(Math.PI * deviation) ** 2;
    const pc = ((nearest % 12) + 12) % 12;
    chroma[pc] = chroma[pc]! + peak.amp * w;
    if (peak.hz < 220) bass[pc] = bass[pc]! + peak.amp * w;
  }
}

/**
 * Perfil tonal de un PCM mono: croma global, croma de graves, afinación y
 * claridad. Es la materia prima de `detectKey` y del croma público.
 */
export function tonalProfile(pcm: Float32Array, sampleRate: number, opts: ChromaOptions = {}): TonalProfile | null {
  const analysis = analyzePeaks(pcm, sampleRate, opts);
  if (!analysis) return null;
  const { tuningSemitones } = analysis;

  const chroma = new Float64Array(12);
  const bass = new Float64Array(12);
  const frameChroma = new Float64Array(12);
  const frameBass = new Float64Array(12);
  for (const peaks of analysis.frames) {
    mapFrame(peaks, tuningSemitones, frameChroma, frameBass);
    let max = 0;
    for (let i = 0; i < 12; i++) if (frameChroma[i]! > max) max = frameChroma[i]!;
    if (max <= 0) continue;
    for (let i = 0; i < 12; i++) chroma[i] = chroma[i]! + frameChroma[i]! / max;
    let bassMax = 0;
    for (let i = 0; i < 12; i++) if (frameBass[i]! > bassMax) bassMax = frameBass[i]!;
    if (bassMax > 0) for (let i = 0; i < 12; i++) bass[i] = bass[i]! + frameBass[i]! / bassMax;
  }

  const norm = normalizeMax(chroma);
  const bassNorm = normalizeMax(bass);
  if (!norm) return null;

  return {
    chroma: norm,
    bass: bassNorm ?? new Float32Array(12),
    tuningSemitones,
    clarity: chromaClarity(norm),
  };
}

/** Croma de un frame de `chromaFrames`. */
export interface ChromaFrame {
  /** Segundo del CENTRO del frame. */
  time: number;
  /** Croma del frame (sin normalizar: la energía cuenta para ponderar). */
  chroma: Float32Array;
  /** Croma de los graves (< 220 Hz). */
  bass: Float32Array;
}

/**
 * Croma POR FRAME (para los acordes de `harmony.ts`), con la misma pasada de
 * picos, supresión de armónicos y corrección de afinación que el croma global.
 * Los frames sin señal no salen.
 */
export function chromaFrames(
  pcm: Float32Array,
  sampleRate: number,
  opts: ChromaOptions = {},
): { frames: ChromaFrame[]; tuningSemitones: number } | null {
  const analysis = analyzePeaks(pcm, sampleRate, opts);
  if (!analysis) return null;
  const chroma = new Float64Array(12);
  const bass = new Float64Array(12);
  const frames: ChromaFrame[] = [];
  for (let i = 0; i < analysis.frames.length; i++) {
    mapFrame(analysis.frames[i]!, analysis.tuningSemitones, chroma, bass);
    frames.push({
      time: (analysis.frameIndex[i]! * analysis.hop + analysis.size / 2) / sampleRate,
      chroma: Float32Array.from(chroma),
      bass: Float32Array.from(bass),
    });
  }
  return { frames, tuningSemitones: analysis.tuningSemitones };
}

function normalizeMax(values: Float64Array): Float32Array | null {
  let max = 0;
  for (let i = 0; i < 12; i++) if (values[i]! > max) max = values[i]!;
  if (max <= 1e-12) return null;
  const out = new Float32Array(12);
  for (let i = 0; i < 12; i++) out[i] = values[i]! / max;
  return out;
}

/**
 * Claridad del croma: 1 menos la entropía normalizada. Un acorde tiene pocas
 * clases de altura con energía y sale alto; un ruido reparte la energía entre
 * las doce y sale bajo. No decide la tonalidad por sí sola, pero informa la
 * confianza: con un croma plano cualquier correlación es una casualidad.
 */
export function chromaClarity(chroma: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += chroma[i]!;
  if (sum <= 0) return 0;
  let entropy = 0;
  for (let i = 0; i < 12; i++) {
    const p = chroma[i]! / sum;
    if (p > 1e-9) entropy -= p * Math.log2(p);
  }
  return clamp01(1 - entropy / Math.log2(12));
}

/** Perfiles: índice 0 = tónica. */
const BGATE_MAJOR = [1.0, 0.0, 0.42, 0.0, 0.53, 0.37, 0.0, 0.77, 0.0, 0.38, 0.21, 0.30] as const;
const BGATE_MINOR = [1.0, 0.0, 0.36, 0.39, 0.0, 0.38, 0.0, 0.74, 0.27, 0.0, 0.42, 0.23] as const;
const KK_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88] as const;
const KK_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17] as const;
const TEMPERLEY_MAJOR = [5.0, 2.0, 3.5, 2.0, 4.5, 4.0, 2.0, 4.5, 2.0, 3.5, 1.5, 4.0] as const;
const TEMPERLEY_MINOR = [5.0, 2.0, 3.5, 4.5, 2.0, 4.0, 2.0, 4.5, 3.5, 2.0, 1.5, 4.0] as const;

const PROFILE_WEIGHT = [0.55, 0.25, 0.2] as const;
const MAJOR_PROFILES = [BGATE_MAJOR, KK_MAJOR, TEMPERLEY_MAJOR] as const;
const MINOR_PROFILES = [BGATE_MINOR, KK_MINOR, TEMPERLEY_MINOR] as const;

/** Correlación de Pearson entre el croma y un perfil rotado a `root`. */
function correlate(chroma: Float32Array, profile: readonly number[], root: number): number {
  let cMean = 0;
  let pMean = 0;
  for (let i = 0; i < 12; i++) {
    cMean += chroma[i]!;
    pMean += profile[i]!;
  }
  cMean /= 12;
  pMean /= 12;
  let num = 0;
  let cVar = 0;
  let pVar = 0;
  for (let i = 0; i < 12; i++) {
    const c = chroma[(root + i) % 12]! - cMean;
    const p = profile[i]! - pMean;
    num += c * p;
    cVar += c * c;
    pVar += p * p;
  }
  const den = Math.sqrt(cVar * pVar);
  return den > 1e-12 ? num / den : 0;
}

/** Puntuación de una tonalidad: perfiles + evidencia del bajo y del modo. */
function keyScore(chroma: Float32Array, bass: Float32Array, root: number, mode: KeyMode): number {
  const profiles = mode === 'major' ? MAJOR_PROFILES : MINOR_PROFILES;
  let score = 0;
  for (let i = 0; i < profiles.length; i++) {
    score += PROFILE_WEIGHT[i]! * correlate(chroma, profiles[i]!, root);
  }

  // El bajo suele tocar la tónica. No manda —hay temas con pedal de dominante—
  // pero desempata los relativos, que comparten casi todas las notas.
  let bassSum = 0;
  for (let i = 0; i < 12; i++) bassSum += bass[i]!;
  if (bassSum > 1e-9) {
    const share = bass[root]! / bassSum;
    if (share > 1 / 12) score += 0.11 * clamp01((share - 1 / 12) / (1 - 1 / 12));
  }

  // La tercera (mayor o menor) es el otro discriminador de modo. Se usa la
  // diferencia contra la tercera rival, normalizada.
  const third = mode === 'major' ? (root + 4) % 12 : (root + 3) % 12;
  const rival = mode === 'major' ? (root + 3) % 12 : (root + 4) % 12;
  score += 0.045 * (chroma[third]! - chroma[rival]!);
  return score;
}

/** Notación Camelot (8A = La menor, 8B = Do mayor). */
const CAMELOT_MAJOR = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1] as const;
const CAMELOT_MINOR = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10] as const;

export function camelotOf(root: number, mode: KeyMode): string {
  const n = mode === 'major' ? CAMELOT_MAJOR[root] : CAMELOT_MINOR[root];
  return `${n}${mode === 'major' ? 'B' : 'A'}`;
}

export function keyName(root: number, mode: KeyMode): string {
  return `${NOTE_NAMES[((root % 12) + 12) % 12]} ${KEY_MODE_LABELS[mode]}`;
}

/** Una tonalidad candidata con su puntuación (la de `keyFromProfile`). */
export interface RankedKey {
  root: number;
  mode: KeyMode;
  score: number;
  correlation: number;
}

/**
 * Las 24 tonalidades ordenadas por puntuación, de mejor a peor. Vacío si el croma
 * está vacío. Es la materia prima de `keyFromProfile` y la que usa la armonía
 * para desempatar entre candidatas casi iguales con lo que dicen los acordes.
 */
export function rankKeys(profile: TonalProfile): RankedKey[] {
  const { chroma, bass } = profile;
  let total = 0;
  for (let i = 0; i < 12; i++) total += chroma[i]!;
  if (total <= 0) return [];
  const ranked: RankedKey[] = [];
  for (let root = 0; root < 12; root++) {
    for (const mode of ['major', 'minor'] as const) {
      const profiles = mode === 'major' ? MAJOR_PROFILES : MINOR_PROFILES;
      let correlation = 0;
      for (let i = 0; i < profiles.length; i++) correlation += PROFILE_WEIGHT[i]! * correlate(chroma, profiles[i]!, root);
      const score = keyScore(chroma, bass, root, mode);
      ranked.push({ root, mode, score, correlation });
    }
  }
  ranked.sort((a, b) => b.score - a.score);
  return ranked;
}

/**
 * Corre las 24 tonalidades y devuelve la ganadora con sus alternativas.
 * `null` si el croma no correlaciona con nada (ruido, silencio, percusión).
 */
export function keyFromProfile(profile: TonalProfile): KeyEstimate | null {
  const { chroma } = profile;
  const ranked = rankKeys(profile);
  if (ranked.length === 0) return null;
  const best = ranked[0]!;
  if (!(best.score > 0.05)) return null;

  const second = ranked[1]!;
  const margin = best.score - second.score;
  // La tercera es lo que separa mayor de menor. Si no hay tercera (un 808
  // solo, un power chord), el modo es una conjetura del perfil y la confianza
  // no puede ser la misma que la de un acorde completo.
  const third = best.mode === 'major' ? (best.root + 4) % 12 : (best.root + 3) % 12;
  const rivalThird = best.mode === 'major' ? (best.root + 3) % 12 : (best.root + 4) % 12;
  const modeEvidence = clamp01((chroma[third]! - chroma[rivalThird]! + 0.1) / 0.5);
  const baseConfidence =
    0.52 * Math.max(0, best.correlation) +
    0.33 * clamp01(margin * 4) +
    0.15 * profile.clarity;
  const confidence = clamp01(baseConfidence * (0.55 + 0.45 * modeEvidence));

  const alternatives: KeyCandidate[] = [];
  for (const entry of ranked.slice(1, 7)) {
    const relative = best.score > 0 ? entry.score / best.score : 0;
    alternatives.push({
      root: entry.root,
      mode: entry.mode,
      name: keyName(entry.root, entry.mode),
      camelot: camelotOf(entry.root, entry.mode),
      confidence: clamp01(0.45 * Math.max(0, entry.correlation) * clamp01(relative)),
      score: entry.score,
    });
  }

  return {
    root: best.root,
    mode: best.mode,
    name: keyName(best.root, best.mode),
    camelot: camelotOf(best.root, best.mode),
    confidence,
    tuningCents: profile.tuningSemitones * 100,
    alternatives,
  };
}

/**
 * Croma de 12 bins (índice 0 = Do), normalizado a máximo 1.
 *
 * Es la función que usa el browser para clasificar muestras; `detectKey` es la
 * que decide la tonalidad. Se separan para poder testear el croma solo.
 */
export function chromagram(pcm: Float32Array, sampleRate: number, opts: ChromaOptions = {}): Float32Array {
  const profile = tonalProfile(pcm, sampleRate, opts);
  return profile?.chroma ?? new Float32Array(12);
}

/** Estima la tonalidad de un PCM mono. */
export function detectKey(pcm: Float32Array, sampleRate: number, opts: ChromaOptions = {}): KeyEstimate | null {
  const profile = tonalProfile(pcm, sampleRate, opts);
  return profile ? keyFromProfile(profile) : null;
}
