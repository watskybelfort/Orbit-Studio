/**
 * Cambio de altura por vocoder de fase CON PRESERVACIÓN DE FORMANTES.
 *
 * El TD-PSOLA de `pitch.ts` conserva la formante en correcciones pequeñas
 * porque reutiliza los granos tal cual. Con varios semitonos (un «Transponer»
 * de +7, el efecto duro sobre una nota muy desafinada) ya no basta: subir la
 * altura arrastra la envolvente espectral entera y la voz suena a ardilla;
 * bajarla, a gigante. Aquí se separan las dos cosas:
 *
 * 1. **Excitación y envolvente.** Por cada frame de la STFT, la envolvente se
 *    estima por CEPSTRO: log|X| → cepstro real → se quedan las cuefrencias por
 *    debajo de ~½ periodo (lo que varía despacio en frecuencia: los formantes) →
 *    vuelta. La excitación es |X| / envolvente.
 * 2. **Desplazamiento.** Solo la excitación se desplaza (bin j ← bin j/ratio);
 *    después se multiplica por la envolvente ORIGINAL (o por la desplazada
 *    `formantShift` semitonos, para cambiar el timbre a propósito).
 * 3. **Fase.** Vocoder de fase clásico (frecuencia instantánea por bin,
 *    acumulada ×ratio) con BLOQUEO DE FASE por picos (identity phase locking,
 *    Laroche-Dolson): cada pico propaga su fase y los bins de su región copian
 *    la diferencia de fase del análisis. Sin el bloqueo, la voz sale «phasey».
 *
 * El ratio es por frame (lo da `render/vocal-notes.ts`), así que la altura puede
 * cambiar nota a nota dentro de la misma toma. La duración no cambia (sin
 * estirar: análisis y síntesis con el mismo salto). Los tramos sin voz se
 * devuelven BIT A BIT con `spliceUnvoiced`.
 *
 * Offline (corre en el worker de afinación). Determinista.
 */

import { Fft } from '../dsp/fft';
import { frameValueAt, monoOf, spliceUnvoiced, voicedMask, type PitchTrack } from './pitch';

export interface PvocShiftOptions {
  /**
   * Conservar los formantes (por defecto sí). `false` es el desplazamiento
   * «ingenuo» —la referencia de los tests y un efecto de ardilla a propósito.
   */
  preserveFormants?: boolean;
  /**
   * Desplazamiento extra de la envolvente, en semitonos (timbre). 0 = ninguno.
   * Solo con `preserveFormants`: sin envolvente separada no hay qué desplazar.
   */
  formantShift?: number;
  /** Tamaño de FFT; por defecto ~46 ms redondeado a potencia de 2. */
  fftSize?: number;
}

/** Ganancia máxima de la corrección de envolvente (±24 dB): un formante no se inventa. */
const MAX_ENV_GAIN = 15.85;

function princarg(phase: number): number {
  return phase - 2 * Math.PI * Math.round(phase / (2 * Math.PI));
}

function defaultFftSize(sampleRate: number): number {
  let n = 512;
  while (n < 0.046 * sampleRate) n <<= 1;
  return n;
}

/** Iteraciones de la envolvente «verdadera» (Röbel-Rodet). Medido: de 4 a 8 baja el error de formante; más allá, nada. */
const TRUE_ENV_ITERATIONS = 8;

/**
 * Envolvente espectral (magnitud lineal, bins 0..N/2) por cepstro con un lifter
 * de `cutoff` cuefrencias, en su variante «true envelope»: el cepstro suavizado
 * a secas pasa POR DEBAJO de los armónicos (promedia picos y valles) y baja los
 * formantes; iterando A ← máx(A, suavizado(A)) la envolvente se apoya en los
 * picos armónicos, que es donde de verdad está el formante.
 * `re`/`im`/`work` son buffers de trabajo.
 *
 * Por debajo de la fundamental (`f0Bin`) no hay armónicos: el espectro cae al
 * suelo y el suavizado arrastraba hacia abajo la envolvente EN la fundamental.
 * Medido: subir una quinta dejaba la nueva fundamental 13 dB por encima de su
 * envolvente. Ese tramo se rellena con el nivel de la fundamental.
 */
function cepstralEnvelope(
  mag: Float64Array,
  f0Bin: number,
  cutoff: number,
  fft: Fft,
  re: Float32Array,
  im: Float32Array,
  work: Float64Array,
  out: Float64Array,
): void {
  const n = fft.n;
  const half = n >> 1;
  for (let k = 0; k <= half; k++) work[k] = Math.log(mag[k]! + 1e-9);
  if (f0Bin >= 2) {
    const lo = Math.max(1, Math.floor(f0Bin * 0.85));
    const hi = Math.min(half, Math.ceil(f0Bin * 1.15));
    let level = -Infinity;
    for (let k = lo; k <= hi; k++) level = Math.max(level, work[k]!);
    for (let k = 0; k < lo; k++) work[k] = level;
  }
  for (let it = 0; it < TRUE_ENV_ITERATIONS; it++) {
    for (let k = 0; k <= half; k++) {
      re[k] = work[k]!;
      im[k] = 0;
      if (k > 0 && k < half) {
        re[n - k] = work[k]!;
        im[n - k] = 0;
      }
    }
    fft.inverse(re, im);
    // Lifter: se conservan las cuefrencias bajas (simétricas) y el resto a cero.
    for (let q = 0; q < n; q++) {
      if (q > cutoff && q < n - cutoff) re[q] = 0;
      im[q] = 0;
    }
    fft.forward(re, im);
    if (it < TRUE_ENV_ITERATIONS - 1) {
      for (let k = 0; k <= half; k++) if (re[k]! > work[k]!) work[k] = re[k]!;
    }
  }
  for (let k = 0; k <= half; k++) out[k] = Math.exp(re[k]!);
}

/**
 * Cambia la altura de una toma con un ratio POR FRAME de `track` (como
 * `correctPitch` con `ratioCurve`), conservando los formantes.
 */
export function pvocShiftPitch(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  track: PitchTrack,
  ratios: Float32Array,
  opts: PvocShiftOptions = {},
): { left: Float32Array; right: Float32Array } {
  const stereo = left !== right;
  const mono = monoOf(left, right);
  const n = mono.length;
  const outL = shiftChannel(left.subarray(0, n), sampleRate, track, ratios, opts);
  const outR = stereo ? shiftChannel(right.subarray(0, n), sampleRate, track, ratios, opts) : outL;
  const mask = voicedMask(track, n, Math.round(0.005 * sampleRate));
  const L = spliceUnvoiced(outL, left.subarray(0, n), mask);
  const R = stereo ? spliceUnvoiced(outR, right.subarray(0, n), mask) : L.slice();
  return { left: L, right: R };
}

function shiftChannel(
  x: Float32Array,
  sampleRate: number,
  track: PitchTrack,
  ratios: Float32Array,
  opts: PvocShiftOptions,
): Float32Array {
  const n = x.length;
  const size = opts.fftSize ?? defaultFftSize(sampleRate);
  const half = size >> 1;
  const hop = size >> 2;
  const preserve = opts.preserveFormants !== false;
  const formantRatio = Math.pow(2, (opts.formantShift ?? 0) / 12);
  const fft = new Fft(size);
  const win = new Float32Array(size);
  for (let i = 0; i < size; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
  const re = new Float32Array(size);
  const im = new Float32Array(size);
  const wre = new Float32Array(size);
  const wim = new Float32Array(size);
  const mag = new Float64Array(half + 1);
  const phase = new Float64Array(half + 1);
  const prevPhase = new Float64Array(half + 1);
  const omega = new Float64Array(half + 1);
  const env = new Float64Array(half + 1);
  const envWork = new Float64Array(half + 1);
  const outMag = new Float64Array(half + 1);
  const outOmega = new Float64Array(half + 1);
  const srcBin = new Int32Array(half + 1);
  const synthPhase = new Float64Array(half + 1);
  const peakOf = new Int32Array(half + 1);
  const peakList = new Int32Array(half + 1);
  const out = new Float64Array(n + size);
  const norm = new Float64Array(n + size);
  const expected = (2 * Math.PI * hop) / size;
  let first = true;

  // Frames centrados: el primero empieza media ventana antes de la muestra 0.
  for (let start = -half; start < n; start += hop) {
    const center = start + half;
    // Fase CERO: el frame se rota media ventana antes de la FFT, así los bins del
    // lóbulo de un parcial comparten fase. Sin esto alternan de signo bin a bin,
    // y al remapear bins (j ← j/ratio) el lóbulo de salida se cancelaba a sí
    // mismo: medido, −15 dB en la fundamental al subir una quinta.
    for (let i = 0; i < size; i++) {
      const s = start + i;
      re[(i + half) & (size - 1)] = s >= 0 && s < n ? x[s]! * win[i]! : 0;
      im[i] = 0;
    }
    fft.forward(re, im);
    for (let k = 0; k <= half; k++) {
      mag[k] = Math.hypot(re[k]!, im[k]!);
      phase[k] = Math.atan2(im[k]!, re[k]!);
      const dev = princarg(phase[k]! - prevPhase[k]! - k * expected);
      omega[k] = (2 * Math.PI * k) / size + dev / hop;
      prevPhase[k] = phase[k]!;
    }

    const ratio = Math.max(0.25, Math.min(4, frameValueAt(ratios, track, center)));
    const f0 = frameValueAt(track.f0, track, center);
    // Lifter: ~½ periodo (los armónicos quedan fuera, los formantes dentro).
    const cutoff = Math.max(12, Math.min(half >> 1, Math.floor((0.5 * sampleRate) / (f0 > 50 ? f0 : 220))));
    if (preserve) cepstralEnvelope(mag, f0 > 50 ? (f0 * size) / sampleRate : 0, cutoff, fft, wre, wim, envWork, env);

    // Desplazamiento de la excitación y reaplicación de la envolvente.
    for (let j = 0; j <= half; j++) {
      const src = j / ratio;
      const k0 = Math.floor(src);
      if (k0 >= half) {
        outMag[j] = 0;
        outOmega[j] = 0;
        srcBin[j] = half;
        continue;
      }
      const frac = src - k0;
      let m = mag[k0]! * (1 - frac) + mag[k0 + 1]! * frac;
      if (preserve) {
        const envSrc = env[k0]! * (1 - frac) + env[k0 + 1]! * frac;
        // Envolvente destino: la original en j, o la desplazada `formantShift`.
        const fe = j / formantRatio;
        const e0 = Math.min(half - 1, Math.floor(fe));
        const ef = Math.min(1, fe - e0);
        const envDst = env[e0]! * (1 - ef) + env[e0 + 1]! * ef;
        const g = envDst / Math.max(1e-9, envSrc);
        m *= Math.min(MAX_ENV_GAIN, Math.max(1 / MAX_ENV_GAIN, g));
      }
      outMag[j] = m;
      const kr = Math.min(half, Math.round(src));
      srcBin[j] = kr;
      outOmega[j] = omega[kr]! * ratio;
    }

    // Bloqueo de fase por picos: cada bin pertenece al pico más cercano. El
    // pico propaga su fase con su frecuencia; el resto de su región copia la
    // diferencia de fase que tenía con él en el análisis.
    let peaks = 0;
    for (let j = 1; j < half; j++) {
      if (outMag[j]! > outMag[j - 1]! && outMag[j]! >= outMag[j + 1]!) peakList[peaks++] = j;
    }
    if (peaks === 0) {
      for (let j = 0; j <= half; j++) peakOf[j] = j;
    } else {
      let p = 0;
      for (let j = 0; j <= half; j++) {
        while (p + 1 < peaks && Math.abs(peakList[p + 1]! - j) <= Math.abs(peakList[p]! - j)) p++;
        peakOf[j] = peakList[p]!;
      }
    }
    for (let j = 0; j <= half; j++) {
      if (peakOf[j] === j) {
        synthPhase[j] = first ? phase[srcBin[j]!]! * ratio : synthPhase[j]! + hop * outOmega[j]!;
      }
    }
    for (let j = 0; j <= half; j++) {
      const p = peakOf[j]!;
      if (p !== j) synthPhase[j] = synthPhase[p]! + (phase[srcBin[j]!]! - phase[srcBin[p]!]!);
    }
    first = false;

    // Síntesis: espectro hermítico → IFFT → ventana → solape.
    for (let j = 0; j <= half; j++) {
      re[j] = outMag[j]! * Math.cos(synthPhase[j]!);
      im[j] = outMag[j]! * Math.sin(synthPhase[j]!);
      if (j > 0 && j < half) {
        re[size - j] = re[j]!;
        im[size - j] = -im[j]!;
      }
    }
    im[0] = 0;
    im[half] = 0;
    fft.inverse(re, im);
    for (let i = 0; i < size; i++) {
      const s = start + i;
      if (s < 0) continue;
      if (s >= n) break;
      out[s] = out[s]! + re[(i + half) & (size - 1)]! * win[i]!;
      norm[s] = norm[s]! + win[i]! * win[i]!;
    }
  }

  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const g = norm[i]! > 1e-6 ? 1 / norm[i]! : 0;
    y[i] = out[i]! * g;
  }
  return y;
}
