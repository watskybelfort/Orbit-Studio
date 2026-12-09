/**
 * Detección y corrección de tono de una toma (el "autotune" de Orbit).
 *
 * Trabaja OFFLINE sobre el sample completo, no en el kernel: corregir bien
 * exige mirar hacia delante y hacia atrás, y una toma de voz se procesa una
 * vez, no cada bloque de audio. Corre en un worker (`ui/src/state/tune-worker.ts`),
 * así que la regla de cero alocaciones del worklet no aplica aquí.
 *
 * Tres piezas:
 * - `detectPitchTrack`: f0 por frame con YIN + pYIN + Viterbi
 *   (`analysis/pitch-yin.ts`) y probabilidad de voz por frame. Es la fachada de
 *   siempre (misma firma) con un detector que hace lo que dice su nombre.
 * - `correctPitch`: TD-PSOLA con MARCAS DE ÉPOCA. Los granos de análisis (dos
 *   periodos, Hann) se centran en los picos de cada periodo —no en múltiplos
 *   enteros desde 0, que dejaba la fase entre granos al azar— y se pegan en
 *   posiciones de síntesis FRACCIONARIAS al periodo destino (un periodo
 *   redondeado a entero eran ~4 cents de error a 1 kHz). Cambia la altura sin
 *   cambiar la duración y, por construcción, sin mover la formante en
 *   correcciones pequeñas. Los tramos sin voz (consonantes, respiraciones) se
 *   copian 1:1: no tienen altura que corregir.
 * - `spliceUnvoiced`: la mezcla original/procesado por probabilidad de voz, que
 *   usan también el vocoder de fase (`pitch-pvoc.ts`) y «Afinar al tema».
 *
 * Todo determinista: misma entrada, misma salida.
 */

import { detectPitchYin } from '../analysis/pitch-yin';

export interface PitchTrackOptions {
  /** Rango de búsqueda en Hz (voz humana por defecto). */
  minHz?: number;
  maxHz?: number;
  /** Salto entre ventanas en samples. */
  hop?: number;
}

export interface PitchTrack {
  /** f0 por ventana en Hz; 0 = sin tono claro (silencio o consonante). */
  f0: Float32Array;
  /** Confianza 0..1 por ventana (periodicidad del valle elegido). */
  confidence: Float32Array;
  /** Probabilidad de voz 0..1 por ventana (pYIN). */
  voicedProb: Float32Array;
  hop: number;
  sampleRate: number;
  /** Muestra que describe el frame 0: el frame `f` está en `f * hop + offset`. */
  offset: number;
}

/** Curva de tono de una señal mono. */
export function detectPitchTrack(
  mono: Float32Array,
  sampleRate: number,
  opts: PitchTrackOptions = {},
): PitchTrack {
  return detectPitchYin(mono, sampleRate, opts);
}

/** Valor de una curva por frame en la muestra `pos` (lineal entre frames). */
export function frameValueAt(curve: Float32Array, track: Pick<PitchTrack, 'hop' | 'offset'>, pos: number): number {
  const n = curve.length;
  if (n === 0) return 0;
  const x = (pos - track.offset) / track.hop;
  if (x <= 0) return curve[0]!;
  if (x >= n - 1) return curve[n - 1]!;
  const i = Math.floor(x);
  const frac = x - i;
  return curve[i]! + (curve[i + 1]! - curve[i]!) * frac;
}

/** f0 en la muestra `pos`; 0 si cualquiera de los dos frames vecinos no tiene voz. */
function f0At(track: PitchTrack, pos: number): number {
  const n = track.f0.length;
  if (n === 0) return 0;
  const x = (pos - track.offset) / track.hop;
  const i = Math.max(0, Math.min(n - 1, Math.floor(x)));
  const j = Math.max(0, Math.min(n - 1, i + 1));
  const a = track.f0[i]!;
  const b = track.f0[j]!;
  if (a <= 0 || b <= 0) return Math.max(a, b) > 0 && x >= 0 && x <= n - 1 ? Math.max(a, b) : 0;
  const frac = Math.max(0, Math.min(1, x - i));
  return a * Math.pow(b / a, frac);
}

export interface CorrectPitchOptions {
  /** Cuánto se lleva la nota al destino: 0 = nada, 1 = clavada (hard tune). */
  strength?: number;
  /**
   * Notas permitidas como clases de altura 0..11 (0 = Do). Vacío o ausente =
   * cromático (la nota más cercana, sin escala).
   */
  scale?: number[];
  /** Semitonos de transposición añadidos después de corregir. */
  transpose?: number;
  /** Ventana de corrección: cuánto tarda en llegar a la nota, en segundos. */
  glideSec?: number;
  /**
   * Relación de altura destino/original POR FRAME de `track` (1 = no tocar).
   * Si viene, sustituye a strength/scale/transpose/glide: el plan lo hizo otro
   * (`render/vocal-notes.ts`) y aquí solo se sintetiza. Separa el análisis de la
   * síntesis, que es lo que permite editar una nota y re-renderizar sin volver
   * a analizar.
   */
  ratioCurve?: Float32Array;
  /** Curva ya detectada (la de `ratioCurve`); si falta se detecta aquí. */
  track?: PitchTrack;
}

/** Mezcla mono de dos canales (o copia si son el mismo array). */
export function monoOf(left: Float32Array, right: Float32Array): Float32Array {
  const n = Math.min(left.length, right.length);
  if (left === right) return left.length === n ? left : left.subarray(0, n);
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) mono[i] = (left[i]! + right[i]!) * 0.5;
  return mono;
}

/** Margen de la histéresis del snap, en semitonos. */
const SNAP_HYSTERESIS = 0.2;

/**
 * Curva de ratio por frame a partir de la nota más cercana de una escala (el
 * modo «Afinar» de siempre): snap por frame con un glide exponencial.
 */
function snapRatioCurve(track: PitchTrack, opts: CorrectPitchOptions): Float32Array {
  const strength = clamp01(opts.strength ?? 1);
  const transpose = opts.transpose ?? 0;
  const glide = Math.max(0, opts.glideSec ?? 0.02);
  const scale = opts.scale && opts.scale.length > 0 ? opts.scale : null;
  const alpha = glide > 0 ? 1 - Math.exp(-track.hop / (glide * track.sampleRate)) : 1;
  const out = new Float32Array(track.f0.length);
  let ratio = 1;
  /** Última nota elegida: histéresis contra el bamboleo entre dos vecinas. */
  let held = NaN;
  for (let f = 0; f < track.f0.length; f++) {
    const f0 = track.f0[f]!;
    let target = Math.pow(2, transpose / 12);
    if (f0 > 0) {
      const midi = 69 + 12 * Math.log2(f0 / 440);
      // Una nota a medio camino entre dos grados (o un vibrato que cruza la
      // mitad) saltaba de una a otra frame a frame y la corrección se anulaba
      // sola. La nota que ya se tenía se conserva mientras no quede más de
      // SNAP_HYSTERESIS semitonos más lejos que la nueva candidata.
      let snapped = snapToScale(midi, scale);
      if (Number.isFinite(held) && Math.abs(midi - held) <= Math.abs(midi - snapped) + SNAP_HYSTERESIS) {
        snapped = held;
      }
      held = snapped;
      // La transposición va FUERA del interpolado de fuerza: es un traslado
      // pedido a mano, no parte de "cuánto afinamos".
      const corrected = midi + (snapped - midi) * strength + transpose;
      target = Math.pow(2, (corrected - midi) / 12);
    } else {
      held = NaN;
    }
    ratio += (target - ratio) * alpha;
    out[f] = ratio;
  }
  return out;
}

/**
 * Corrige el tono de una toma. Devuelve buffers nuevos del mismo largo.
 * `left`/`right` pueden ser el mismo array (mono).
 */
export function correctPitch(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  opts: CorrectPitchOptions = {},
): { left: Float32Array; right: Float32Array; track: PitchTrack } {
  const mono = monoOf(left, right);
  const track = opts.track ?? detectPitchTrack(mono, sampleRate);
  const ratios = opts.ratioCurve ?? snapRatioCurve(track, opts);
  const { left: outL, right: outR } = psolaShift(left, right, mono, track, ratios);
  return { left: outL, right: outR, track };
}

/**
 * Marcas de época de los tramos con voz: un pico por periodo, guiado por la f0.
 * Devuelve posiciones en samples, crecientes. Un tramo sin voz no tiene marcas.
 */
export function epochMarks(mono: Float32Array, track: PitchTrack): Float64Array {
  const marks: number[] = [];
  const n = mono.length;
  let t = 0;
  while (t < n) {
    const f0 = f0At(track, t);
    if (f0 <= 0) {
      t += Math.max(1, track.hop >> 2);
      continue;
    }
    const period = track.sampleRate / f0;
    // Primera marca del tramo: el pico más alto del primer periodo.
    let best = t;
    const end = Math.min(n, Math.round(t + period));
    for (let i = t; i < end; i++) if (mono[i]! > mono[best]!) best = i;
    marks.push(best);
    let pos = best;
    for (;;) {
      const f = f0At(track, pos);
      if (f <= 0) break;
      const p = track.sampleRate / f;
      const predicted = pos + p;
      if (predicted >= n) break;
      // El pico siguiente, buscado a ±¼ de periodo de donde lo predice la f0.
      const from = Math.max(pos + 1, Math.round(predicted - p * 0.25));
      const to = Math.min(n - 1, Math.round(predicted + p * 0.25));
      let peak = from;
      for (let i = from; i <= to; i++) if (mono[i]! > mono[peak]!) peak = i;
      marks.push(peak);
      pos = peak;
    }
    t = Math.round(pos + Math.max(1, track.hop >> 2));
  }
  return Float64Array.from(marks);
}

/**
 * Peso de voz por muestra (0..1) con rampas de `fade` muestras: 1 donde la
 * detección dice voz, 0 donde no. Es la máscara con la que se pega lo procesado
 * sobre el original.
 */
export function voicedMask(track: PitchTrack, length: number, fade: number): Float32Array {
  const mask = new Float32Array(length);
  const half = track.hop / 2;
  for (let f = 0; f < track.f0.length; f++) {
    if (track.f0[f]! <= 0) continue;
    const from = Math.max(0, Math.floor(f * track.hop + track.offset - half));
    const to = Math.min(length, Math.ceil(f * track.hop + track.offset + half));
    for (let i = from; i < to; i++) mask[i] = 1;
  }
  if (fade <= 1) return mask;
  // Rampa HACIA DENTRO del tramo con voz: el peso es la distancia a la muestra
  // sin voz más cercana, en unidades de `fade`. Fuera del tramo sigue en 0, así
  // que lo que no tiene voz sale idéntico al original.
  const dist = new Float32Array(length);
  let run = 0;
  for (let i = 0; i < length; i++) {
    run = mask[i]! > 0 ? run + 1 : 0;
    dist[i] = run;
  }
  run = 0;
  for (let i = length - 1; i >= 0; i--) {
    run = mask[i]! > 0 ? run + 1 : 0;
    const d = Math.min(dist[i]!, run);
    mask[i] = d >= fade ? 1 : d / fade;
  }
  return mask;
}

/**
 * Pega `processed` sobre `original` con la máscara de voz: donde no hay voz el
 * resultado es el original BIT A BIT (consonantes, respiraciones, silencio).
 */
export function spliceUnvoiced(
  processed: Float32Array,
  original: Float32Array,
  mask: Float32Array,
): Float32Array {
  const n = Math.min(processed.length, original.length, mask.length);
  const out = new Float32Array(original.length);
  out.set(original);
  for (let i = 0; i < n; i++) {
    const m = mask[i]!;
    if (m <= 0) continue;
    out[i] = m >= 1 ? processed[i]! : original[i]! + (processed[i]! - original[i]!) * m;
  }
  return out;
}

/** Rampa de los bordes voz/no-voz: 5 ms. */
const SPLICE_FADE_SEC = 0.005;

/**
 * TD-PSOLA con marcas de época y ratio por frame. El grano de análisis mide dos
 * periodos locales centrados en una marca; las marcas de síntesis avanzan al
 * periodo destino (fraccionario) y cada una toma el grano de la marca de
 * análisis más cercana en el tiempo (sin estirar: la duración no cambia).
 */
function psolaShift(
  left: Float32Array,
  right: Float32Array,
  mono: Float32Array,
  track: PitchTrack,
  ratios: Float32Array,
): { left: Float32Array; right: Float32Array } {
  const n = mono.length;
  const sr = track.sampleRate;
  const outL = new Float32Array(n);
  const outR = new Float32Array(n);
  const wsum = new Float32Array(n);
  const marks = epochMarks(mono, track);
  const stereo = left !== right;

  if (marks.length >= 2) {
    let k = 0;
    let ts = marks[0]!;
    while (ts < n) {
      // Marca de análisis más cercana a la posición de síntesis.
      while (k + 1 < marks.length && Math.abs(marks[k + 1]! - ts) <= Math.abs(marks[k]! - ts)) k++;
      const e = marks[k]!;
      const f0 = f0At(track, e);
      if (f0 <= 0) {
        // Tramo sin voz entre dos con voz: saltar a la marca siguiente.
        if (k + 1 >= marks.length) break;
        ts = marks[k + 1]!;
        k++;
        continue;
      }
      const period = sr / f0;
      const half = Math.max(8, Math.round(period));
      // Grano: Hann de 2 periodos centrado en la marca, pegado en `ts`
      // (fraccionario: el origen se lee con interpolación lineal).
      const base = Math.floor(ts);
      const frac = ts - base;
      for (let j = -half; j <= half; j++) {
        const dst = base + j;
        if (dst < 0 || dst >= n) continue;
        const rel = j - frac;
        if (rel <= -half || rel >= half) continue;
        const w = 0.5 + 0.5 * Math.cos((Math.PI * rel) / half);
        const src = e + rel;
        const s0 = Math.floor(src);
        if (s0 < 0 || s0 + 1 >= n) continue;
        const sf = src - s0;
        outL[dst]! += w * (left[s0]! + (left[s0 + 1]! - left[s0]!) * sf);
        if (stereo) outR[dst]! += w * (right[s0]! + (right[s0 + 1]! - right[s0]!) * sf);
        wsum[dst]! += w;
      }
      const ratio = Math.max(0.25, Math.min(4, frameValueAt(ratios, track, ts)));
      ts += Math.max(2, period / ratio);
      // Si la síntesis salta un tramo sin marcas (un hueco sin voz), retoma en
      // la siguiente marca en vez de pegar granos de la marca vieja.
      if (k + 1 < marks.length && marks[k + 1]! - marks[k]! > 3 * period && ts > marks[k]! + 1.5 * period) {
        ts = Math.max(ts, marks[k + 1]!);
      }
    }
    // Con ratio != 1 los granos ya no se solapan de dos en dos: se normaliza por
    // la suma de ventanas (donde hay suficiente para no amplificar ruido).
    for (let i = 0; i < n; i++) {
      const s = wsum[i]!;
      if (s > 0.05) {
        const g = 1 / s;
        outL[i]! *= g;
        outR[i]! *= g;
      } else {
        wsum[i] = 0;
      }
    }
  }

  // Lo que no tiene voz (o se quedó sin granos) sale como entró.
  const mask = voicedMask(track, n, Math.round(SPLICE_FADE_SEC * sr));
  for (let i = 0; i < n; i++) if (wsum[i]! === 0) mask[i] = 0;
  const L = spliceUnvoiced(outL, left.length === n ? left : left.subarray(0, n), mask);
  const R = stereo ? spliceUnvoiced(outR, right.length === n ? right : right.subarray(0, n), mask) : L;
  return { left: L, right: stereo ? R : L.slice() };
}

/** Nota MIDI más cercana dentro de la escala (o cromática si no hay escala). */
export function snapToScale(midi: number, scale: readonly number[] | null): number {
  const nearest = Math.round(midi);
  if (!scale || scale.length === 0) return nearest;
  const octave = Math.floor(nearest / 12);
  let best = nearest;
  let bestDist = Infinity;
  // Mira la octava de abajo, la propia y la de arriba: en los bordes la nota
  // buena puede estar cruzando el Do.
  for (let o = octave - 1; o <= octave + 1; o++) {
    for (const pc of scale) {
      const candidate = o * 12 + pc;
      const dist = Math.abs(candidate - midi);
      if (dist < bestDist) {
        bestDist = dist;
        best = candidate;
      }
    }
  }
  return best;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Escala mayor/menor como clases de altura, para la UI. */
export function scalePitchClasses(rootPc: number, mode: 'major' | 'minor'): number[] {
  const steps = mode === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10];
  return steps.map((s) => (rootPc + s) % 12);
}
