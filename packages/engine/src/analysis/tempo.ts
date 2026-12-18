/**
 * Detección de tempo y rejilla de pulsos.
 *
 * El método tiene tres pasos, y los tres existen por un error concreto:
 *
 * 1. **Autocorrelación + peine de armónicos** sobre la envolvente de onsets.
 *    Da los candidatos de periodo, pero por sí sola confunde 87 con 174: la
 *    autocorrelación de un pulso también tiene pico en el doble de su periodo.
 * 2. **Seguimiento de pulsos por programación dinámica** (estilo Ellis). Para
 *    cada candidato se busca la secuencia de pulsos que mejor encaja con los
 *    ataques, penalizando las desviaciones de periodo. Esto descarta un
 *    candidato que solo tiene un pico de autocorrelación pero no una rejilla
 *    real: un pad con un golpe cada dos compases no se convierte en 120 BPM.
 * 3. **Regresión sobre los pulsos encontrados**. El periodo se afina con todos
 *    los intervalos, no con un lag entero, y por eso el BPM sale con decimales
 *    estables en vez de saltar entre 127 y 128.
 *
 * La ambigüedad de octava que queda se resuelve con un prior log-normal
 * (centrado en `tempoPriorBpm`) y se muestra al usuario como alternativas, que
 * es más honesto que esconder que 87 y 174 son la misma rejilla.
 */

import { countAttacks, type OnsetEnvelope } from './onset';
import { clamp01 } from './signal';
import {
  MAX_GRID_BEATS,
  type BeatGrid,
  type TempoCandidate,
  type TempoEstimate,
} from './types';

export interface TempoOptions {
  minBpm?: number;
  maxBpm?: number;
  tempoPriorBpm?: number;
  tempoPriorOctaves?: number;
  barPrior?: boolean;
  /** Duración real del audio analizado (para el cuadre por compases). */
  durationSec?: number;
  /** `true` si se analizó el archivo entero (si se recortó, el cuadre no vale). */
  fullFile?: boolean;
  /**
   * Tempo del proyecto al que entra el audio. Solo elige entre la mitad y el
   * doble de la misma rejilla: un beat de 70/140 que entra en un proyecto a
   * 140 se lee a 140. Nunca convierte un 90 en 140 (no es la misma rejilla).
   */
  contextBpm?: number;
  /**
   * Rango en el que se lee el pulso cuando la mitad y el doble explican la
   * señal parecido. Por defecto 80–170: trap, reggaetón y boom bap.
   */
  preferredMinBpm?: number;
  preferredMaxBpm?: number;
}

/** Mínimo de ataques para hablar de pulso. */
const MIN_ATTACKS = 4;
/** Centro y anchura por defecto del prior de tempo. */
const DEFAULT_PRIOR_BPM = 118;
const DEFAULT_PRIOR_OCTAVES = 0.75;
/** Rigidez del seguimiento de pulsos: cuánto castiga salirse del periodo. */
const TRACK_TIGHTNESS = 55;
/** Compases de 4/4 que se consideran "loop" para el desempate. */
const LOOP_BARS = [1, 2, 4, 8, 16];
const LOOP_TOL_BARS = 0.02;
const LOOP_MAX_SEC = 32;
/** Rango natural del pulso en el flujo de Orbit (trap, reggaetón, boom bap). */
const DEFAULT_PREFERRED_MIN_BPM = 80;
const DEFAULT_PREFERRED_MAX_BPM = 170;
/** Tolerancia para dar por igual un tempo y el del proyecto, en octavas (~3,5 %). */
const CONTEXT_TOLERANCE = 0.05;
/**
 * Lo mínimo que tiene que sostener la otra octava para poder elegirla por
 * contexto: casi todos sus pulsos con ataque y no mucho menos que la elegida.
 * Un doble que deja la mitad de los pulsos vacíos (soporte ~0,5) no pasa.
 */
const OCTAVE_MIN_SUPPORT = 0.6;
const OCTAVE_MAX_SUPPORT_DROP = 0.3;
const OCTAVE_MIN_BASE_RATIO = 0.85;
/** Ni una rejilla mucho más irregular: un camino que salta de golpe en golpe no es un pulso. */
const OCTAVE_MAX_STABILITY_DROP = 0.1;
/**
 * Subdivisiones del pulso que se buscan (corcheas, tresillos, semicorcheas) y
 * cuánto pesa en la calidad que la música caiga en ellas. Ver `trackBeats`.
 */
const SUBDIVISIONS = [2, 3, 4] as const;
const SUBDIVISION_WEIGHT = 0.3;
/** Separación mínima entre candidatos, en octavas (2 %). */
const CANDIDATE_SEPARATION = 0.025;

interface ACF {
  values: Float64Array;
  minLag: number;
  maxLag: number;
  rawEnergy: number;
}

function buildAcf(env: Float32Array, rate: number, minBpm: number, maxBpm: number): ACF | null {
  const n = env.length;
  if (n < 3) return null;
  const minLag = Math.max(2, Math.floor((60 / maxBpm) * rate) - 1);
  const maxLag = Math.min(n - 2, Math.ceil((60 / minBpm) * rate) + 2);
  if (maxLag <= minLag + 1) return null;

  const cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) cum[i + 1] = cum[i]! + env[i]! * env[i]!;
  if (cum[n]! <= 1e-12) return null;

  const values = new Float64Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    const len = n - lag;
    let dot = 0;
    for (let i = 0; i < len; i++) dot += env[i]! * env[i + lag]!;
    const ea = cum[len]!;
    const eb = cum[n]! - cum[lag]!;
    const den = Math.sqrt(ea * eb);
    values[lag] = den > 1e-12 ? dot / den : 0;
  }
  return { values, minLag, maxLag, rawEnergy: cum[n]! };
}

function acfAt(acf: ACF, lag: number): number {
  if (lag < acf.minLag || lag >= acf.maxLag) return 0;
  const i = Math.floor(lag);
  const t = lag - i;
  return acf.values[i]! * (1 - t) + acf.values[i + 1]! * t;
}

/** Peine: un periodo real también correlaciona en 2×, 3× y 4× su lag. */
function combAt(acf: ACF, lag: number): number {
  const r1 = acfAt(acf, lag);
  if (r1 <= 0) return 0;
  const r2 = Math.max(0, acfAt(acf, lag * 2));
  const r3 = Math.max(0, acfAt(acf, lag * 3));
  const r4 = Math.max(0, acfAt(acf, lag * 4));
  return r1 * (1 + 0.5 * r2 + 0.18 * r3 + 0.25 * r4);
}

function priorWeight(bpm: number, centre: number, octaves: number): number {
  const z = Math.log2(bpm / centre) / Math.max(0.05, octaves);
  return Math.exp(-0.5 * z * z);
}

/** Cuánto cuadra el archivo entero en un número entero de compases de 4/4. */
function loopBarFit(bpm: number, durationSec: number): number {
  if (!(durationSec > 0)) return 1;
  const bars = (durationSec * bpm) / 60 / 4;
  let best = 0;
  for (const b of LOOP_BARS) {
    const d = (bars - b) / LOOP_TOL_BARS;
    const fit = Math.exp(-0.5 * d * d);
    if (fit > best) best = fit;
  }
  return 1 + 0.5 * best;
}

interface BeatPath {
  /** Frames de los pulsos, ordenados. */
  frames: number[];
  /** Periodo refinado, en frames. */
  period: number;
  bpm: number;
  /** Fuerza media de onset en los pulsos (0..1). */
  strength: number;
  /** Fracción de pulsos con un ataque claro. */
  support: number;
  /** 0..1 — regularidad de los intervalos. */
  stability: number;
  /** 0..1 — fracción de la energía de ataques que la rejilla explica. */
  coverage: number;
  /** Calidad combinada 0..1. */
  quality: number;
}

/**
 * Sigue la rejilla de pulsos que mejor explica la envolvente para un periodo
 * dado. Devuelve `null` si no encuentra al menos cuatro pulsos encadenados.
 */
function trackBeats(env: Float32Array, rate: number, bpm: number): BeatPath | null {
  const n = env.length;
  const period = (60 / bpm) * rate;
  if (!(period >= 2) || n < period * 4) return null;

  let meanEnv = 0;
  for (let i = 0; i < n; i++) meanEnv += env[i]!;
  meanEnv /= n;
  if (meanEnv <= 1e-9) return null;

  const score = new Float64Array(n);
  const back = new Int32Array(n).fill(-1);
  const loBase = Math.max(1, Math.floor(period * 0.5));
  const hiBase = Math.max(loBase + 1, Math.ceil(period * 2));

  for (let t = 0; t < n; t++) {
    let best = -Infinity;
    let bestTau = -1;
    const lo = Math.max(0, t - hiBase);
    const hi = t - loBase;
    for (let tau = lo; tau <= hi; tau++) {
      const ratio = (t - tau) / period;
      const deviation = Math.log(ratio);
      const value = score[tau]! - TRACK_TIGHTNESS * deviation * deviation;
      if (value > best) {
        best = value;
        bestTau = tau;
      }
    }
    score[t] = env[t]! + (bestTau >= 0 ? best : 0);
    back[t] = bestTau;
  }

  // El final se busca en el último par de periodos: una cadena que empieza
  // tarde y termina antes no es la rejilla del tema.
  let end = -1;
  let endScore = -Infinity;
  const from = Math.max(0, n - Math.ceil(period * 2));
  for (let t = from; t < n; t++) {
    if (score[t]! > endScore) {
      endScore = score[t]!;
      end = t;
    }
  }
  if (end < 0) return null;

  const frames: number[] = [];
  for (let t = end; t >= 0 && frames.length <= n; t = back[t]!) {
    frames.push(t);
    if (back[t]! < 0) break;
  }
  frames.reverse();
  if (frames.length < 4) return null;

  // Afina cada pulso al máximo local de la envolvente. El DP cuantiza a frame;
  // el ataque real cae entre dos frames y este ajuste recupera esa fracción.
  const radius = Math.max(1, Math.round(period * 0.07));
  const snapped: number[] = [];
  for (const frame of frames) {
    let bestFrame = frame;
    let bestValue = env[frame]!;
    for (let d = -radius; d <= radius; d++) {
      const i = frame + d;
      if (i < 0 || i >= n) continue;
      if (env[i]! > bestValue) {
        bestValue = env[i]!;
        bestFrame = i;
      }
    }
    // No se acepta un salto grande si el frame original ya tenía ataque: eso
    // sería engancharse al pulso vecino.
    if (bestFrame !== frame && bestValue > env[frame]! * 1.15) snapped.push(bestFrame);
    else snapped.push(frame);
  }
  // Orden y unicidad: dos pulsos no pueden caer en el mismo frame.
  snapped.sort((a, b) => a - b);
  const unique: number[] = [];
  for (const f of snapped) {
    if (unique.length === 0 || f > unique[unique.length - 1]!) unique.push(f);
  }
  if (unique.length < 4) return null;

  // Regresión lineal frame ~ índice: el periodo sale de TODOS los intervalos.
  const count = unique.length;
  let meanI = 0;
  let meanT = 0;
  for (let i = 0; i < count; i++) {
    meanI += i;
    meanT += unique[i]!;
  }
  meanI /= count;
  meanT /= count;
  let cov = 0;
  let varI = 0;
  for (let i = 0; i < count; i++) {
    const di = i - meanI;
    cov += di * (unique[i]! - meanT);
    varI += di * di;
  }
  const fittedPeriod = varI > 0 ? cov / varI : period;
  if (!(fittedPeriod > period * 0.8 && fittedPeriod < period * 1.2)) return null;

  // Intervalos reales (no los del ajuste) para medir estabilidad.
  const intervals: number[] = [];
  for (let i = 1; i < count; i++) intervals.push(unique[i]! - unique[i - 1]!);
  let meanInterval = 0;
  for (const v of intervals) meanInterval += v;
  meanInterval /= Math.max(1, intervals.length);
  let variance = 0;
  for (const v of intervals) variance += (v - meanInterval) * (v - meanInterval);
  variance /= Math.max(1, intervals.length);
  const deviation = meanInterval > 0 ? Math.sqrt(variance) / meanInterval : 1;
  const stability = clamp01(1 - deviation / 0.22);

  let strength = 0;
  let supported = 0;
  for (const frame of unique) {
    strength += env[frame]!;
    if (env[frame]! > 0.12) supported++;
  }
  strength /= count;
  const support = supported / count;
  const clarity = clamp01(strength / (meanEnv * 3.5));
  // La cobertura se mide sobre la rejilla REGULAR de la regresión, no sobre
  // los pulsos del seguimiento: el seguimiento puede estirar cada intervalo
  // entre 0,5 y 2 periodos para engancharse a los golpes, y un camino que
  // salta de bombo en bombo (estabilidad 0,63, medido en N-06) se apuntaba
  // un 0,88 de cobertura sin ser un pulso.
  const origin = meanT - fittedPeriod * meanI;
  const coverage = gridCoverage(env, regularGrid(origin, fittedPeriod, n));
  // Un pulso de verdad tiene sus subdivisiones llenas: a 140, los hats en
  // corcheas y el bombo en semicorcheas caen en la rejilla de 1/2 o 1/4 del
  // pulso. Un candidato a 3/8 o 3/4 del real (52 o 105 en un trap a 140: el
  // bombo 0 · 1,5 · 2,75 los sugiere) puede pasar por los bombos, pero sus
  // subdivisiones caen entre los hats. Medido en N-06 con el kit real: sin
  // esto 52,4 y 105 ganaban a 140 por 0,02 de calidad; con esto pierden por
  // más de 0,1. La tolerancia es de ±1 frame (±12 ms): con ±2 una rejilla de
  // semicorcheas a 140 cubre media línea de tiempo por pura casualidad.
  let subdivision = 0;
  for (const parts of SUBDIVISIONS) {
    const value = gridCoverage(env, regularGrid(origin, fittedPeriod / parts, n), 1);
    if (value > subdivision) subdivision = value;
  }
  // `coverage` es el árbitro de la métrica: un candidato a 4/3 del pulso real
  // puede pasar por los bombos (3+3+2) pero deja la caja sin explicar, y esa
  // energía sin rejilla es exactamente lo que separa 85 de 113.
  const quality =
    clamp01(0.36 * clarity + 0.27 * support + 0.15 * stability + 0.22 * coverage) *
    (1 - SUBDIVISION_WEIGHT + SUBDIVISION_WEIGHT * subdivision);
  const refinedBpm = (60 * rate) / fittedPeriod;

  return {
    frames: unique,
    period: fittedPeriod,
    bpm: refinedBpm,
    strength,
    support,
    stability,
    coverage,
    quality,
  };
}

/** Frames de una rejilla REGULAR (origen y periodo de la regresión) dentro de `[0, n)`. */
function regularGrid(origin: number, period: number, n: number): number[] {
  const frames: number[] = [];
  if (!(period > 0)) return frames;
  let i = Math.ceil(-origin / period);
  for (let t = origin + i * period; t < n; i++, t = origin + i * period) {
    if (t >= 0) frames.push(Math.round(t));
  }
  return frames;
}

/**
 * Fracción de la energía de la envolvente que cae dentro de ±2 frames de un
 * pulso. Se pondera al cuadrado para que un bombo pese más que un hat: si la
 * rejilla solo explica las partes débiles, no es la rejilla del tema.
 */
function gridCoverage(env: Float32Array, frames: number[], radius = 2): number {
  const n = env.length;
  if (n === 0 || frames.length === 0) return 0;
  const near = new Uint8Array(n);
  for (const f of frames) {
    const lo = Math.max(0, f - radius);
    const hi = Math.min(n - 1, f + radius);
    for (let i = lo; i <= hi; i++) near[i] = 1;
  }
  let total = 0;
  let covered = 0;
  for (let i = 0; i < n; i++) {
    const v = env[i]!;
    if (v <= 0.05) continue;
    const energy = v * v;
    total += energy;
    if (near[i]) covered += energy;
  }
  return total > 1e-12 ? clamp01(covered / total) : 0;
}

/** Deduplica candidatos por proximidad en octavas. */
function distinct(bpms: number[], separation = CANDIDATE_SEPARATION): number[] {
  const out: number[] = [];
  for (const bpm of bpms) {
    if (!(bpm > 0)) continue;
    if (out.every((b) => Math.abs(Math.log2(bpm / b)) > separation)) out.push(bpm);
  }
  return out;
}

/** ¿Dos tempos describen la misma rejilla (igual, mitad o doble)? */
function sameGrid(a: number, b: number): boolean {
  if (!(a > 0) || !(b > 0)) return false;
  const ratio = a / b;
  return Math.abs(ratio - 1) <= 0.03 || Math.abs(ratio - 2) <= 0.06 || Math.abs(ratio - 0.5) <= 0.03;
}

interface OctaveEntry {
  path: BeatPath;
  base: number;
  levelScore: number;
}

/**
 * La octava del pulso, con el contexto que la señal sola no tiene.
 *
 * N-06 (crítico ronda 2): un trap a 140 —bombo y palmada a medio tiempo, hats
 * en semicorcheas— salía a 70. No es un error de la rejilla (70 y 140 son la
 * misma) sino del nivel: a 140, los pulsos que solo llevan hat quedan por
 * debajo del umbral de «ataque claro» y el filtro de soporte tiraba la
 * lectura de 140 antes de que el prior pudiera elegirla. Aquí se decide con lo
 * que sí se sabe:
 *
 * 1. Si el proyecto tiene tempo y una lectura de la misma rejilla coincide con
 *    él, esa: el beat entra en un proyecto a 140 y 140 es lo que va a cuadrar.
 * 2. Si no, si la elegida cae fuera del rango natural (80–170) y la otra
 *    octava cae dentro, la de dentro.
 *
 * En los dos casos la otra octava tiene que sostenerse: casi todos sus pulsos
 * con ataque y una calidad parecida. Un doble con medio compás vacío no pasa,
 * que es justo lo que el filtro de soporte protegía.
 */
function pickOctave<T extends OctaveEntry>(chosen: T, ranked: readonly T[], opts: TempoOptions): T {
  const family = ranked.filter((entry) => entry === chosen || sameGrid(entry.path.bpm, chosen.path.bpm));
  const sustains = (entry: T): boolean =>
    entry === chosen ||
    (entry.path.support >= Math.max(OCTAVE_MIN_SUPPORT, chosen.path.support - OCTAVE_MAX_SUPPORT_DROP) &&
      entry.path.stability >= chosen.path.stability - OCTAVE_MAX_STABILITY_DROP &&
      entry.base >= chosen.base * OCTAVE_MIN_BASE_RATIO);

  const context = opts.contextBpm;
  if (context !== undefined && context > 0) {
    const match = family.find(
      (entry) => Math.abs(Math.log2(entry.path.bpm / context)) <= CONTEXT_TOLERANCE && sustains(entry),
    );
    if (match) return match;
  }

  const lo = opts.preferredMinBpm ?? DEFAULT_PREFERRED_MIN_BPM;
  const hi = opts.preferredMaxBpm ?? DEFAULT_PREFERRED_MAX_BPM;
  const inRange = (bpm: number): boolean => bpm >= lo && bpm <= hi;
  if (inRange(chosen.path.bpm)) return chosen;
  let pick = chosen;
  for (const entry of family) {
    if (entry === chosen || !inRange(entry.path.bpm) || !sustains(entry)) continue;
    if (pick === chosen || entry.levelScore > pick.levelScore) pick = entry;
  }
  return pick;
}

/**
 * Estima tempo y rejilla a partir de la envolvente de onsets.
 */
export function detectTempo(onset: OnsetEnvelope, opts: TempoOptions = {}): TempoEstimate | null {
  const env = onset.values;
  const rate = onset.rate;
  if (env.length < rate * 1.5) return null;
  if (countAttacks(env, rate) < MIN_ATTACKS) return null;

  const minBpm = Math.max(20, opts.minBpm ?? 40);
  const maxBpm = Math.min(400, opts.maxBpm ?? 220);
  if (!(maxBpm > minBpm)) return null;
  const priorBpm = opts.tempoPriorBpm ?? DEFAULT_PRIOR_BPM;
  const priorOctaves = opts.tempoPriorOctaves ?? DEFAULT_PRIOR_OCTAVES;

  const acf = buildAcf(env, rate, minBpm, maxBpm);
  if (!acf) return null;

  const step = 0.05;
  const gridSize = Math.round((maxBpm - minBpm) / step) + 1;
  const score = new Float64Array(gridSize);
  for (let g = 0; g < gridSize; g++) {
    const bpm = minBpm + g * step;
    const lag = (60 / bpm) * rate;
    const base = combAt(acf, lag);
    if (base <= 0) continue;
    let value = base * priorWeight(bpm, priorBpm, priorOctaves);
    if (opts.barPrior !== false && opts.fullFile && (opts.durationSec ?? 0) <= LOOP_MAX_SEC) {
      value *= loopBarFit(bpm, opts.durationSec ?? 0);
    }
    score[g] = value;
  }

  // Crestas locales con supresión de vecinos: si dos picos están a menos de un
  // 2 %, el que vale es el más alto; el otro es la misma rejilla medida mal.
  const peaks: number[] = [];
  for (let g = 0; g < gridSize; g++) {
    const value = score[g]!;
    if (value <= 0) continue;
    if (g > 0 && score[g - 1]! > value) continue;
    if (g + 1 < gridSize && score[g + 1]! > value) continue;
    peaks.push(g);
  }
  peaks.sort((a, b) => score[b]! - score[a]!);
  const topBpms: number[] = [];
  for (const g of peaks) {
    if (topBpms.length >= 6) break;
    const bpm = minBpm + g * step;
    if (topBpms.every((b) => Math.abs(Math.log2(bpm / b)) > CANDIDATE_SEPARATION)) {
      topBpms.push(bpm);
    }
  }
  // La mitad y el doble también compiten: un tema a 70 con bombo en 1 y 3
  // puede leerse a 140, y queremos que el seguimiento de pulsos decida.
  const seed = topBpms.slice(0, 3);
  for (const bpm of seed) {
    if (bpm / 2 >= minBpm) topBpms.push(bpm / 2);
    if (bpm * 2 <= maxBpm) topBpms.push(bpm * 2);
  }
  const bpms = distinct(topBpms);
  if (bpms.length === 0) return null;

  interface Ranked {
    path: BeatPath;
    /** Calidad de la rejilla sola, sin prior de tempo. */
    base: number;
    periodicity: number;
    prior: number;
    /** Prior con el cuadre de compases: solo elige entre octavas. */
    levelScore: number;
  }

  const ranked: Ranked[] = [];
  for (const bpm of bpms) {
    const path = trackBeats(env, rate, bpm);
    if (!path) continue;
    const lag = (60 / path.bpm) * rate;
    const periodicity = clamp01(acfAt(acf, lag));
    const prior = priorWeight(path.bpm, priorBpm, priorOctaves);
    const base = path.quality;
    let levelScore = prior;
    if (opts.barPrior !== false && opts.fullFile && (opts.durationSec ?? 0) <= LOOP_MAX_SEC) {
      levelScore *= loopBarFit(path.bpm, opts.durationSec ?? 0);
    }
    if (base > 0) ranked.push({ path, base, periodicity, prior, levelScore });
  }
  if (ranked.length === 0) return null;

  // El prior NO elige entre ritmos distintos: un tresillo de la caja fuerte
  // puede parecer un tempo a 4/3 del real, y el prior (centrado en 118) lo
  // preferiría por estar más cerca. Primero manda la rejilla que más energía
  // explica; después, el prior solo desempata las lecturas que son la MISMA
  // rejilla a la mitad o al doble.
  ranked.sort((a, b) => b.base - a.base);
  const top = ranked[0]!;
  // Un tempo al doble que deja la mitad de sus pulsos sin ningún ataque no es
  // una lectura del mismo pulso: es un compás vacío. El prior solo puede
  // desempatar niveles que la señal sostiene parecido.
  const supportFloor = Math.max(0.3, top.path.support - 0.2);
  const equivalent = ranked.filter(
    (entry) => sameGrid(entry.path.bpm, top.path.bpm) && entry.path.support >= supportFloor,
  );
  if (equivalent.length === 0) equivalent.push(top);
  equivalent.sort((a, b) => b.levelScore - a.levelScore);
  const byPrior = equivalent[0]!;
  // Si la rejilla rápida explica MUCHA más energía (un bombo y caja por pulso
  // a 174 no es lo mismo que su mitad), la calidad manda sobre el prior; el
  // prior solo desempata lecturas que explican la señal casi igual de bien.
  const best = pickOctave(top.base >= byPrior.base * 1.3 ? top : byPrior, ranked, opts);

  // Margen sobre la mejor lectura que NO sea la misma rejilla (ni su mitad ni
  // su doble): es lo que separa "claro" de "podría ser cualquiera de estos".
  let rival = 0;
  for (const other of ranked) {
    if (sameGrid(other.path.bpm, best.path.bpm)) continue;
    rival = other.base;
    break;
  }
  const margin = clamp01((best.base - rival) / Math.max(1e-9, best.base));

  const confidence = clamp01(
    0.34 * best.periodicity +
      0.26 * best.path.support +
      0.13 * best.path.stability +
      0.12 * best.path.coverage +
      0.15 * margin,
  );

  const grid = buildGrid(best.path, onset, rate);

  const candidates: TempoCandidate[] = [];
  const ordered = [best, ...ranked.filter((entry) => entry !== best)];
  for (const entry of ordered.slice(0, 8)) {
    const candidateBpm = entry.path.bpm;
    const ratio = candidateBpm / best.path.bpm;
    let octave: -1 | 0 | 1 = 0;
    if (ratio > 1.85 && ratio < 2.15) octave = 1;
    else if (ratio > 0.46 && ratio < 0.54) octave = -1;
    candidates.push({
      bpm: round2(candidateBpm),
      confidence: clamp01(0.45 * entry.periodicity + 0.35 * entry.path.support + 0.2 * entry.path.stability),
      octave,
      score: entry.base,
      periodicity: entry.periodicity,
    });
  }

  return {
    bpm: round2(best.path.bpm),
    confidence,
    grid,
    candidates,
  };
}

/**
 * Rejilla de pulsos y "1" del compás.
 *
 * El pulso fuerte se busca con la banda grave de la envolvente: en la música
 * que hace Orbit (trap, reggaetón, boom bap) el bombo cae en el 1. Cuando la
 * banda no da una rotación clara (un tema sin bombo, un pad), se queda la
 * primera y la rejilla sigue siendo válida.
 *
 * Hay una tercera pista, y es la que más pesa en un LOOP: casi todos arrancan
 * en el 1. El primer pulso con un ataque grave fuerte recibe un empujón; no
 * decide solo (un loop con anacrusa empieza en el 4), pero desempata las
 * rotaciones que el bombo y la caja dejan casi iguales —el dembow, con bombo
 * en cada pulso, es simétrico cada dos—.
 */
function buildGrid(path: BeatPath, onset: OnsetEnvelope, rate: number): BeatGrid {
  const frames = onBeatPhase(path.frames, path.period, onset);
  const beatTimes: number[] = [];
  for (let i = 0; i < frames.length && i < MAX_GRID_BEATS; i++) {
    beatTimes.push(frames[i]! / rate);
  }

  let downbeatIndex = 0;
  let downbeatConfidence = 0;
  const low = onset.bands[0];
  if (low && low.length > 0 && onset.bands.length >= 3 && frames.length >= 4) {
    // Primer pulso con un golpe grave de verdad (la mitad del más fuerte).
    let lowMax = 0;
    for (const f of frames) lowMax = Math.max(lowMax, bandAt(low, f));
    let firstStrong = -1;
    for (let i = 0; i < frames.length && i < 4; i++) {
      if (bandAt(low, frames[i]!) >= lowMax * 0.5) {
        firstStrong = i;
        break;
      }
    }
    const scores = [0, 0, 0, 0];
    for (let r = 0; r < 4; r++) {
      let value = barScore(frames, path.period, onset, r);
      if (r === firstStrong) value += 0.03 * Math.max(lowMax, 1e-9);
      scores[r] = value;
    }
    let best = 0;
    for (let r = 1; r < 4; r++) if (scores[r]! > scores[best]!) best = r;
    let second = -Infinity;
    for (let r = 0; r < 4; r++) if (r !== best && scores[r]! > second) second = scores[r]!;
    downbeatIndex = best;
    const top = scores[best]!;
    downbeatConfidence = top > 1e-9 ? clamp01(((top - Math.max(0, second)) / top) * 2.5) : 0;
  }

  const beatPeriodSec = path.period / rate;
  return {
    offsetSec: beatTimes[0] ?? 0,
    downbeatSec: beatTimes[downbeatIndex] ?? 0,
    beatsPerBar: 4,
    beatPeriodSec,
    stability: path.stability,
    beatTimes,
    downbeatConfidence,
  };
}

/** Valor de una banda en un frame (fraccionario): el máximo en ±`radius` frames. */
function bandAt(band: Float32Array, frame: number, radius = 1): number {
  const i = Math.round(frame);
  let m = 0;
  for (let d = -radius; d <= radius; d++) {
    const k = i + d;
    if (k >= 0 && k < band.length && band[k]! > m) m = band[k]!;
  }
  return m;
}

/**
 * ¿La rejilla está sobre los pulsos o sobre los contratiempos?
 *
 * El seguimiento de pulsos acierta el PERIODO pero puede quedarse con la fase
 * de las corcheas a contratiempo: en el trap, el bombo 3+3+2 pone golpes en el
 * «y» del 2 y del 4, y con los hats en semicorcheas las dos fases explican casi
 * la misma energía. Lo que no comparten es lo grave y la caja: el bombo del 1 y
 * la caja del 3 caen en el pulso. Si media corchea después hay claramente más
 * grave y medio, la rejilla está desplazada y se corre medio pulso.
 */
function onBeatPhase(frames: number[], period: number, onset: OnsetEnvelope): number[] {
  const low = onset.bands[0];
  const mid = onset.bands[1];
  const midHigh = onset.bands[2];
  if (!low || !mid || !midHigh || frames.length < 4) return frames;
  const half = period / 2;
  // A la cuarta potencia: lo que decide son los golpes MÁS fuertes (la caja
  // del 3, el bombo del 1), no la alfombra de hats ni los bombos sincopados,
  // que en el 3+3+2 del trap caen por igual en las dos fases. Medido en el
  // patrón de trap a 92: al cuadrado las fases empatan (8,44 contra 8,49); a
  // la cuarta, la de la caja gana por 1,7×.
  const weight = (f: number): number => {
    const l = bandAt(low, f, 3);
    const m = bandAt(mid, f, 3);
    const h = bandAt(midHigh, f, 3);
    return l ** 4 + 0.5 * m ** 4 + h ** 4;
  };
  let on = 0;
  let off = 0;
  for (const f of frames) {
    on += weight(f);
    off += weight(f + half);
  }
  if (!(off > on * 1.08)) return frames;
  const n = low.length;
  const shifted: number[] = [];
  for (const f of frames) {
    const g = Math.round(f + half);
    if (g < n) shifted.push(g);
  }
  return shifted.length >= 4 ? shifted : frames;
}

/**
 * Puntuación de que el pulso `r` sea el 1 del compás, con el perfil del compás
 * en semicorcheas (promedio de todos los compases que empiezan en `r`).
 *
 * Tres reglas de la música que hace Orbit, ninguna de un solo género:
 * - en el 1 hay bombo y NO caja (el contratiempo del trap pone caja en el 3, y
 *   leído desde el 3 el compás tendría «caja en el 1»);
 * - la caja vive en el 2 y el 4 (boom bap) o en el 3 (trap a medio tiempo);
 * - el tresillo 3+3+2 (dembow, bombo del trap) acentúa las semicorcheas 3 y 6
 *   de cada medio compás; leído un pulso tarde caería en la 2 y la 7.
 */
function barScore(frames: number[], period: number, onset: OnsetEnvelope, r: number): number {
  const low = onset.bands[0]!;
  const mid = onset.bands[1]!;
  const midHigh = onset.bands[2]!;
  const lo = new Float64Array(16);
  const md = new Float64Array(16);
  let bars = 0;
  for (let b = r; b + 3 < frames.length; b += 4) {
    for (let s = 0; s < 16; s++) {
      const beat = b + (s >> 2);
      const f = frames[beat]! + ((s & 3) / 4) * period;
      lo[s] = lo[s]! + bandAt(low, f, 2);
      md[s] = md[s]! + bandAt(mid, f, 2) + bandAt(midHigh, f, 2);
    }
    bars++;
  }
  if (bars === 0) {
    // Menos de un compás desde `r`: solo el grave del pulso.
    return r < frames.length ? bandAt(low, frames[r]!) : 0;
  }
  for (let s = 0; s < 16; s++) {
    lo[s] = lo[s]! / bars;
    md[s] = md[s]! / bars;
  }
  const kickOnOne = lo[0]!;
  const snareOnOne = md[0]!;
  const backbeat = Math.max(md[8]!, (md[4]! + md[12]!) / 2);
  const tresillo =
    (md[3]! + md[6]! + md[11]! + md[14]! + lo[3]! + lo[6]! + lo[11]! + lo[14]!) -
    (md[2]! + md[7]! + md[10]! + md[15]! + lo[2]! + lo[7]! + lo[10]! + lo[15]!);
  return kickOnOne - 0.6 * snareOnOne + 0.4 * backbeat + 0.08 * tresillo;
}

/** Ventana de búsqueda del ataque alrededor de cada pulso, en segundos. */
const REFINE_BEFORE_SEC = 0.025;
const REFINE_AFTER_SEC = 0.07;
/**
 * Bloques de 1 ms con los que se compara el «antes» de un ataque. Doce y no
 * tres: la cola de un bombo es un seno de 40-60 Hz, y su valor absoluto sube
 * de cero al pico en cada medio periodo (8-12 ms). Mirando solo 3 ms atrás,
 * cada cresta de esa cola parecía un ataque nuevo.
 */
const LOOKBACK_BLOCKS = 12;
/** Residuo máximo para que un pulso refinado cuente en la regresión. */
const REFINE_MAX_RESIDUAL_SEC = 0.012;

/**
 * Lleva la rejilla del frame de la envolvente al SAMPLE del ataque.
 *
 * La envolvente de onsets trabaja en frames de 256 muestras con una FFT de
 * 1024 y un suavizado: el pulso que devuelve cae unos 25-35 ms ANTES del golpe
 * real y el periodo sale con ±0,3 BPM. Para enseñar el tempo basta; para
 * estirar un loop de ocho compases contra la rejilla del proyecto, no —a 140
 * BPM, 0,3 BPM de error son 25 ms de deriva al final del loop, un flam—.
 *
 * Aquí se busca, en la señal de verdad, el mayor salto de amplitud cerca de
 * cada pulso; con esos ataques se rehace la regresión (pulso ~ índice), que da
 * el periodo con décimas de milisegundo y la fase al milisegundo. Los pulsos
 * sin ataque claro (un silencio en el patrón) no votan, y los que se apartan
 * de la recta más de 12 ms (una caja adelantada) tampoco.
 *
 * Determinista y puro. Si no hay al menos cuatro ataques que lo sostengan,
 * devuelve la rejilla tal cual: refinar con dos puntos es inventar.
 */
export function refineGrid(tempo: TempoEstimate, pcm: Float32Array, sampleRate: number): TempoEstimate {
  const grid = tempo.grid;
  const beats = grid.beatTimes;
  if (!(sampleRate > 0) || pcm.length === 0 || beats.length < 4) return tempo;

  const block = Math.max(8, Math.round(0.001 * sampleRate));
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) {
    const a = Math.abs(pcm[i]!);
    if (a > peak) peak = a;
  }
  if (peak <= 1e-6) return tempo;

  const idx: number[] = [];
  const times: number[] = [];
  const refinedAt: (number | null)[] = [];
  for (let b = 0; b < beats.length; b++) {
    const t = beats[b]!;
    const at = attackNear(pcm, sampleRate, block, peak, t - REFINE_BEFORE_SEC, t + REFINE_AFTER_SEC);
    refinedAt.push(at);
    if (at === null) continue;
    idx.push(b);
    times.push(at);
  }
  if (idx.length < 4) return tempo;

  let fit = linearFit(idx, times, null);
  if (!fit) return tempo;
  const keep: boolean[] = idx.map((i, k) => Math.abs(times[k]! - (fit!.a + fit!.b * i)) <= REFINE_MAX_RESIDUAL_SEC);
  if (keep.filter(Boolean).length >= 4) {
    const again = linearFit(idx, times, keep);
    if (again) fit = again;
  }
  const period = fit.b;
  if (!(period > grid.beatPeriodSec * 0.97 && period < grid.beatPeriodSec * 1.03)) return tempo;

  // Desplazamiento mediano rejilla → ataque, para los pulsos sin ataque propio.
  const shifts: number[] = [];
  for (let k = 0; k < idx.length; k++) shifts.push(times[k]! - beats[idx[k]!]!);
  shifts.sort((a, b) => a - b);
  const medianShift = shifts[Math.floor(shifts.length / 2)]!;

  const beatTimes = beats.map((t, b) => {
    const at = refinedAt[b];
    const onLine = fit!.a + fit!.b * b;
    // Un ataque que se aparta de la recta es una caja adelantada o un
    // golpe vecino: el pulso se queda en la recta, no en ese golpe.
    if (at !== null && at !== undefined && Math.abs(at - onLine) <= REFINE_MAX_RESIDUAL_SEC) return at;
    // Los dos primeros pulsos los recorta el borde de la envolvente (el frame
    // 0 no puede adelantarse más): ahí manda la recta.
    if (b < 2) return Math.max(0, onLine);
    return Math.max(0, t + medianShift);
  });
  let downIndex = 0;
  for (let b = 1; b < beats.length; b++) {
    if (Math.abs(beats[b]! - grid.downbeatSec) < Math.abs(beats[downIndex]! - grid.downbeatSec)) downIndex = b;
  }
  const bpm = round2(60 / period);
  return {
    ...tempo,
    bpm,
    candidates: tempo.candidates.map((c, i) => (i === 0 && c.octave === 0 ? { ...c, bpm } : c)),
    grid: {
      ...grid,
      offsetSec: beatTimes[0]!,
      downbeatSec: beatTimes[downIndex] ?? beatTimes[0]!,
      beatPeriodSec: period,
      beatTimes,
      phaseRefined: true,
    },
  };
}

/**
 * Instante (s) del ataque más fuerte dentro de [fromSec, toSec], o null.
 *
 * Se mide la amplitud por bloques de 1 ms y se busca el mayor salto respecto
 * a los doce bloques anteriores; dentro de ese bloque, el ataque es la primera
 * muestra que pasa del 30 % del pico que viene detrás. Así un bombo de seno
 * grave (que tarda en llegar a su pico) y un click (que llega en una muestra)
 * caen los dos en su arranque, no en su máximo.
 */
function attackNear(
  pcm: Float32Array,
  sr: number,
  block: number,
  peak: number,
  fromSec: number,
  toSec: number,
): number | null {
  // `from` puede ser negativo: un pulso en la muestra 0 necesita «antes»
  // para medir su salto, y antes del archivo hay silencio.
  const from = Math.floor(fromSec * sr) - LOOKBACK_BLOCKS * block;
  const to = Math.min(pcm.length, Math.ceil(toSec * sr) + 3 * block);
  const nBlocks = Math.floor((to - from) / block);
  if (nBlocks < LOOKBACK_BLOCKS + 4) return null;
  const amp = new Float64Array(nBlocks);
  for (let j = 0; j < nBlocks; j++) {
    let m = 0;
    const s = from + j * block;
    for (let i = Math.max(0, s); i < s + block; i++) {
      const a = Math.abs(pcm[i]!);
      if (a > m) m = a;
    }
    amp[j] = m;
  }
  const beforeOf = (j: number): number => {
    let m = 0;
    for (let k = j - LOOKBACK_BLOCKS; k < j; k++) if (amp[k]! > m) m = amp[k]!;
    return m;
  };
  const afterOf = (j: number): number => Math.max(amp[j]!, amp[j + 1]!, amp[j + 2]!);
  let bestJ = -1;
  let bestJump = 0;
  for (let j = LOOKBACK_BLOCKS; j < nBlocks - 2; j++) {
    const jump = afterOf(j) - beforeOf(j);
    if (jump > bestJump) {
      bestJump = jump;
      bestJ = j;
    }
  }
  if (bestJ < 0 || bestJump < peak * 0.04) return null;
  const before = beforeOf(bestJ);
  const after = afterOf(bestJ);
  if (after < before * 1.6) return null;
  const threshold = before + (after - before) * 0.3;
  const start = Math.max(0, from + (bestJ - 1) * block);
  const end = Math.min(pcm.length, from + (bestJ + 3) * block);
  for (let i = start; i < end; i++) {
    if (Math.abs(pcm[i]!) >= threshold) return i / sr;
  }
  return (from + bestJ * block) / sr;
}

/** Recta por mínimos cuadrados t = a + b·i, con máscara opcional. */
function linearFit(
  idx: number[],
  times: number[],
  keep: boolean[] | null,
): { a: number; b: number } | null {
  let n = 0;
  let mi = 0;
  let mt = 0;
  for (let k = 0; k < idx.length; k++) {
    if (keep && !keep[k]) continue;
    n++;
    mi += idx[k]!;
    mt += times[k]!;
  }
  if (n < 2) return null;
  mi /= n;
  mt /= n;
  let cov = 0;
  let vi = 0;
  for (let k = 0; k < idx.length; k++) {
    if (keep && !keep[k]) continue;
    const di = idx[k]! - mi;
    cov += di * (times[k]! - mt);
    vi += di * di;
  }
  if (!(vi > 0)) return null;
  const b = cov / vi;
  return { a: mt - b * mi, b };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
