/**
 * «Afinar al tema»: la voz en NOTAS, corregida contra la armonía del proyecto.
 *
 * El afinador anterior ajustaba cada frame a la nota más cercana con un glide
 * exponencial: el vibrato (±50-100 cents a 5-6 Hz) se aplanaba porque la
 * corrección lo seguía y lo anulaba, un vibrato ancho que cruzaba la mitad del
 * semitono saltaba de nota, y los portamentos salían en escalones. Aquí la
 * corrección es POR NOTA:
 *
 * 1. `segmentNotes`: la curva de f0 (`analysis/pitch-yin.ts`) se suaviza a una
 *    escala de tiempo más larga que un ciclo de vibrato; los tramos estables
 *    (pendiente baja durante ≥ 40 ms) son notas y lo que hay entre ellos son
 *    transiciones. Cada nota guarda su centro (mediana ponderada por la
 *    probabilidad de voz), su deriva y su vibrato.
 * 2. `chooseTargets`: el destino de cada nota es la nota de la ESCALA o del
 *    ACORDE que suena debajo (`analysis/harmony.ts`) más cercana a su centro;
 *    entre dos casi igual de cerca gana la del acorde.
 * 3. `planCorrection`: la curva destino es
 *    `destino + (f0(t) − centro) · keepVariation`: solo se desplaza el centro,
 *    el vibrato y la deriva sobreviven en la proporción del estilo. Las
 *    transiciones se desplazan interpolando el desplazamiento de la nota de
 *    antes al de la de después (el portamento sigue siendo un portamento), salvo
 *    en el estilo duro, que las convierte en un escalón de pocos ms: el efecto
 *    autotune de trap y reggaetón. `retuneMs` es cuánto tarda la corrección en
 *    llegar al empezar cada nota; `humanize` lo alarga en las notas largas, para
 *    que lo sostenido no suene robótico.
 * 4. `renderTune`: TD-PSOLA con marcas de época (`pitch.ts`) para correcciones
 *    pequeñas, o vocoder de fase con preservación de formantes
 *    (`pitch-pvoc.ts`) cuando alguna nota se mueve más de 4 semitonos —ahí el
 *    PSOLA ya suena a ardilla—. Los tramos sin voz salen idénticos.
 *
 * `tuneToSong` lo encadena todo contra un proyecto y un clip, y devuelve las
 * notas, los destinos, el buffer corregido y el `VocalTune` listo para el bus.
 *
 * Offline, puro y determinista (corre en `ui/src/state/tune-worker.ts`).
 */

import {
  beatsInBar,
  clipSourceToSongBeat,
  projectKeyFromDetection,
  projectKeyLabel,
  printedTakeOf,
  projectKeyPitchClasses,
  resolveTuneKey,
  tuneSourceOf,
  vocalTuneOf,
  type Clip,
  type Project,
  type ProjectKey,
  type TunedNote,
  type VocalTune,
  type VocalTuneStyle,
} from '@orbit/core';
import { chordAt, harmonyFromAudio, harmonyFromNotes, type HarmonyAnalysis } from '../analysis/harmony';
import { keyFromProfile, chromaClarity } from '../analysis/key';
import { detectPitchTrack, correctPitch, monoOf, type PitchTrack } from './pitch';
import { pvocShiftPitch } from './pitch-pvoc';

// ── Estilos ──────────────────────────────────────────────────────────────────

export interface TuneStylePreset {
  /** Tiempo de llegada a la nota al empezarla, ms (0 = escalón). */
  retuneMs: number;
  /** Cuánto vibrato/deriva se conserva (1 = todo, 0 = recta). */
  keepVariation: number;
  /** 0..1: retune más lento en las notas largas (> 300 ms). */
  humanize: number;
  /**
   * Transición entre notas: `glide` conserva el portamento desplazado; `step` es
   * un escalón que dura un frame de análisis (5,8 ms a 44,1 kHz: la síntesis
   * interpola el ratio entre frames), dentro de los 5-10 ms del efecto.
   */
  transition: 'glide' | 'step';
}

/**
 * Los tres estilos como números. Natural: corrige el centro y deja la voz
 * intacta; Moderno: el pop actual, rápido y con algo menos de vibrato; Duro: el
 * autotune audible de trap/reggaetón (retune 0, recto, escalones de un frame).
 */
export const TUNE_STYLE_PRESETS: Record<VocalTuneStyle, TuneStylePreset> = {
  natural: { retuneMs: 80, keepVariation: 1, humanize: 0.3, transition: 'glide' },
  moderno: { retuneMs: 25, keepVariation: 0.6, humanize: 0.15, transition: 'glide' },
  duro: { retuneMs: 0, keepVariation: 0, humanize: 0, transition: 'step' },
};

// ── Segmentación ─────────────────────────────────────────────────────────────

export interface VocalNote {
  /** Id estable dentro de la toma (`n0`, `n1`…), el de `TunedNote`. */
  id: string;
  /** Frames de `track`: [startFrame, endFrame). */
  startFrame: number;
  endFrame: number;
  /** Segundos del sample. */
  start: number;
  end: number;
  /** Centro en cents MIDI (6900 = 440 Hz). */
  centerCents: number;
  /** Tendencia lineal dentro de la nota, cents/s. */
  driftCentsPerSec: number;
  /** Vibrato: frecuencia (Hz, 0 si no hay) y profundidad (cents, pico). */
  vibratoRate: number;
  vibratoDepth: number;
}

export interface SegmentOptions {
  /** Ataques en segundos del sample (p. ej. de `onsetEnvelope`): parten notas a la misma altura. */
  onsets?: readonly number[];
  /** Duración mínima de una nota, s. Por defecto 0,04. */
  minNoteSec?: number;
  /** Pendiente máxima (cents/s) de la curva suavizada para contar como nota. Por defecto 450. */
  maxSlope?: number;
  /** Ventana de suavizado, s (más larga que un ciclo de vibrato). Por defecto 0,16. */
  smoothSec?: number;
  /** Dos tramos estables a menos de esto (cents) y sin hueco son la misma nota. Por defecto 60. */
  mergeCents?: number;
}

export function hzToCents(hz: number): number {
  return 1200 * Math.log2(hz / 440) + 6900;
}

/** Segundo del sample del frame `f`. */
export function frameTime(track: Pick<PitchTrack, 'hop' | 'offset' | 'sampleRate'>, f: number): number {
  return (f * track.hop + track.offset) / track.sampleRate;
}

/** Mediana ponderada. */
function weightedMedian(values: number[], weights: number[]): number {
  const idx = values.map((_, i) => i).sort((a, b) => values[a]! - values[b]!);
  let total = 0;
  for (const w of weights) total += w;
  let acc = 0;
  for (const i of idx) {
    acc += weights[i]!;
    if (acc >= total / 2) return values[i]!;
  }
  return values[idx[idx.length - 1]!] ?? 0;
}

/** Vibrato de una desviación (cents) por autocorrelación en 3,5..9 Hz. */
function vibratoOf(dev: number[], frameRate: number): { rate: number; depth: number } {
  const n = dev.length;
  if (n < 8) return { rate: 0, depth: 0 };
  let energy = 0;
  for (const d of dev) energy += d * d;
  const rms = Math.sqrt(energy / n);
  if (rms < 3) return { rate: 0, depth: 0 };
  const minLag = Math.max(2, Math.floor(frameRate / 9));
  const maxLag = Math.min(n - 2, Math.ceil(frameRate / 3.5));
  let best = 0;
  let bestLag = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let c = 0;
    for (let i = 0; i + lag < n; i++) c += dev[i]! * dev[i + lag]!;
    c /= energy;
    if (c > best) {
      best = c;
      bestLag = lag;
    }
  }
  if (best < 0.3 || bestLag === 0) return { rate: 0, depth: 0 };
  return { rate: frameRate / bestLag, depth: rms * Math.SQRT2 };
}

/**
 * Corta la curva de f0 en notas. Las notas no se solapan y van ordenadas; lo
 * que queda entre dos notas de un mismo tramo con voz es su transición.
 */
export function segmentNotes(track: PitchTrack, opts: SegmentOptions = {}): VocalNote[] {
  const frames = track.f0.length;
  const frameRate = track.sampleRate / track.hop;
  const minFrames = Math.max(2, Math.round((opts.minNoteSec ?? 0.04) * frameRate));
  const maxSlope = opts.maxSlope ?? 450;
  const half = Math.max(1, Math.round(((opts.smoothSec ?? 0.16) * frameRate) / 2));
  const mergeCents = opts.mergeCents ?? 60;
  const cents = new Float64Array(frames);
  for (let f = 0; f < frames; f++) cents[f] = track.f0[f]! > 0 ? hzToCents(track.f0[f]!) : NaN;
  const onsetFrames = (opts.onsets ?? [])
    .map((s) => Math.round((s * track.sampleRate - track.offset) / track.hop))
    .filter((f) => f > 0 && f < frames)
    .sort((a, b) => a - b);

  const notes: VocalNote[] = [];
  let f = 0;
  while (f < frames) {
    if (Number.isNaN(cents[f]!)) {
      f++;
      continue;
    }
    // Tramo con voz [a, b).
    const a = f;
    while (f < frames && !Number.isNaN(cents[f]!)) f++;
    const b = f;
    const len = b - a;
    if (len < minFrames) continue;

    // Curva suavizada (media centrada, sin salir del tramo) y su pendiente.
    const smooth = new Float64Array(len);
    for (let i = 0; i < len; i++) {
      const lo = Math.max(0, i - half);
      const hi = Math.min(len - 1, i + half);
      let s = 0;
      for (let j = lo; j <= hi; j++) s += cents[a + j]!;
      smooth[i] = s / (hi - lo + 1);
    }
    const stable = new Uint8Array(len);
    const k = Math.max(1, Math.round(frameRate * 0.012));
    for (let i = 0; i < len; i++) {
      const lo = Math.max(0, i - k);
      const hi = Math.min(len - 1, i + k);
      const slope = hi > lo ? ((smooth[hi]! - smooth[lo]!) * frameRate) / (hi - lo) : 0;
      stable[i] = Math.abs(slope) <= maxSlope ? 1 : 0;
    }

    // Tramos estables → notas candidatas.
    const runs: [number, number][] = [];
    let i = 0;
    while (i < len) {
      if (!stable[i]) {
        i++;
        continue;
      }
      const s = i;
      while (i < len && stable[i]) i++;
      if (i - s >= minFrames) runs.push([a + s, a + i]);
    }
    // Partir por ataques: una sílaba nueva a la misma altura es otra nota.
    const split: [number, number][] = [];
    for (const [s, e] of runs) {
      let from = s;
      for (const o of onsetFrames) {
        if (o - from >= minFrames && e - o >= minFrames) {
          split.push([from, o]);
          from = o;
        }
      }
      split.push([from, e]);
    }
    // Fusionar tramos contiguos a la misma altura (un vibrato ancho que la
    // pendiente cortó, una deriva lenta).
    const merged: [number, number, number][] = [];
    for (const [s, e] of split) {
      const vals: number[] = [];
      const ws: number[] = [];
      for (let j = s; j < e; j++) {
        vals.push(cents[j]!);
        ws.push(Math.max(0.05, track.voicedProb[j] ?? 1));
      }
      const center = weightedMedian(vals, ws);
      const last = merged[merged.length - 1];
      const isOnset = onsetFrames.includes(s);
      if (last && !isOnset && Math.abs(last[2] - center) < mergeCents && s - last[1] <= Math.round(frameRate * 0.08)) {
        last[1] = e;
        // El centro se recalcula abajo sobre la nota entera.
        continue;
      }
      merged.push([s, e, center]);
    }

    for (const [s, e] of merged) {
      const vals: number[] = [];
      const ws: number[] = [];
      for (let j = s; j < e; j++) {
        vals.push(cents[j]!);
        ws.push(Math.max(0.05, track.voicedProb[j] ?? 1));
      }
      const center = weightedMedian(vals, ws);
      // Deriva: recta de mínimos cuadrados; vibrato sobre lo que queda.
      const n = vals.length;
      let sx = 0;
      let sy = 0;
      let sxx = 0;
      let sxy = 0;
      for (let j = 0; j < n; j++) {
        const x = j / frameRate;
        sx += x;
        sy += vals[j]!;
        sxx += x * x;
        sxy += x * vals[j]!;
      }
      const den = n * sxx - sx * sx;
      const slope = den > 1e-12 ? (n * sxy - sx * sy) / den : 0;
      const intercept = (sy - slope * sx) / n;
      const dev = vals.map((v, j) => v - (intercept + (slope * j) / frameRate));
      const vib = vibratoOf(dev, frameRate);
      notes.push({
        id: '',
        startFrame: s,
        endFrame: e,
        start: frameTime(track, s) - track.hop / (2 * track.sampleRate),
        end: frameTime(track, e - 1) + track.hop / (2 * track.sampleRate),
        centerCents: center,
        driftCentsPerSec: slope,
        vibratoRate: vib.rate,
        vibratoDepth: vib.depth,
      });
    }
  }
  notes.forEach((n, i) => {
    n.id = `n${i}`;
    n.start = Math.max(0, n.start);
  });
  return notes;
}

// ── Destinos ─────────────────────────────────────────────────────────────────

export interface TargetContext {
  /** Clases de altura de la escala; `null`/vacío = cromático. */
  scalePcs?: readonly number[] | null;
  /** Clases de altura del acorde que suena en el segundo `sec` del sample. */
  chordPcsAt?: (sec: number) => readonly number[] | null;
  /**
   * Ventaja (semitonos) de una nota del acorde frente a una de la escala a la
   * misma distancia. Por defecto 0,15: una nota cantada justo en un grado de la
   * escala se queda ahí; una a medio camino se va a la del acorde.
   */
  chordBias?: number;
}

/** Nota MIDI destino de cada nota (la del acorde/escala más cercana a su centro). */
export function chooseTargets(notes: readonly VocalNote[], ctx: TargetContext = {}): number[] {
  const scale = ctx.scalePcs && ctx.scalePcs.length > 0 ? new Set(ctx.scalePcs) : null;
  const bias = ctx.chordBias ?? 0.15;
  return notes.map((note) => {
    const center = note.centerCents / 100;
    const mid = (note.start + note.end) / 2;
    const chordList = ctx.chordPcsAt?.(mid) ?? null;
    const chord = chordList && chordList.length > 0 ? new Set(chordList) : null;
    if (!scale && !chord) return Math.round(center);
    let best = Math.round(center);
    let bestCost = Infinity;
    for (let m = Math.floor(center) - 3; m <= Math.ceil(center) + 3; m++) {
      const pc = ((m % 12) + 12) % 12;
      const inChord = chord?.has(pc) ?? false;
      const inScale = scale?.has(pc) ?? false;
      if (!inChord && !inScale) continue;
      const cost = Math.abs(m - center) - (inChord ? bias : 0);
      if (cost < bestCost) {
        bestCost = cost;
        best = m;
      }
    }
    return Math.max(0, Math.min(127, best));
  });
}

// ── Plan de corrección ───────────────────────────────────────────────────────

export interface CorrectionParams {
  retuneMs: number;
  keepVariation: number;
  humanize: number;
  /** 0..1: cuánto del desplazamiento del centro se aplica. */
  strength: number;
  transition: 'glide' | 'step';
}

export interface CorrectionPlan {
  /** Cents destino por frame (NaN = sin voz, no se toca). */
  targetCents: Float32Array;
  /** Relación de altura por frame para la síntesis (1 = no tocar). */
  ratio: Float32Array;
  /** Mayor desplazamiento aplicado, en semitonos (absoluto). */
  maxShiftSemitones: number;
}

/** Los parámetros de un estilo con lo que el usuario haya cambiado encima. */
export function correctionParams(
  style: VocalTuneStyle,
  overrides: Partial<Pick<CorrectionParams, 'retuneMs' | 'keepVariation' | 'humanize' | 'strength'>> = {},
): CorrectionParams {
  const p = TUNE_STYLE_PRESETS[style];
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  return {
    retuneMs: Math.max(0, Math.min(1000, overrides.retuneMs ?? p.retuneMs)),
    keepVariation: clamp01(overrides.keepVariation ?? p.keepVariation),
    humanize: clamp01(overrides.humanize ?? p.humanize),
    strength: clamp01(overrides.strength ?? 1),
    transition: p.transition,
  };
}

/**
 * Curva destino por frame. `targets[i]` es la nota MIDI de `notes[i]`, o `null`
 * para dejarla como se cantó (bypass).
 */
export function planCorrection(
  track: PitchTrack,
  notes: readonly VocalNote[],
  targets: readonly (number | null)[],
  params: CorrectionParams,
): CorrectionPlan {
  const frames = track.f0.length;
  const frameRate = track.sampleRate / track.hop;
  const cents = new Float64Array(frames);
  for (let f = 0; f < frames; f++) cents[f] = track.f0[f]! > 0 ? hzToCents(track.f0[f]!) : NaN;
  /**
   * Corrección deseada por frame, en cents (NaN = sin voz), en dos partes: el
   * DESPLAZAMIENTO (llevar el centro al destino), que es lo que la velocidad de
   * retune suaviza, y el APLANADO de la variación (−(1−keep)·desvío), que se
   * aplica tal cual. Suavizar el aplanado con el retune filtraba el vibrato
   * que se quería quitar (medido: Moderno dejaba 37 de 40 cents en vez de 24).
   */
  const want = new Float64Array(frames).fill(NaN);
  const flat = new Float64Array(frames);
  /** Constante de tiempo de la corrección en cada frame, en frames. */
  const tau = new Float64Array(frames);
  const offsetOf = (i: number): number => {
    const t = targets[i];
    if (t === null || t === undefined) return 0;
    return (t * 100 - notes[i]!.centerCents) * params.strength;
  };
  const tauOf = (note: VocalNote): number => {
    const dur = note.end - note.start;
    const slow = params.humanize * 0.4 * Math.max(0, Math.min(1, (dur - 0.3) / 0.7));
    return ((params.retuneMs / 1000 + slow) * frameRate);
  };

  // Dentro de cada nota: desplazar el centro y conservar `keep` de la variación.
  for (let i = 0; i < notes.length; i++) {
    const note = notes[i]!;
    const off = offsetOf(i);
    const bypass = targets[i] === null || targets[i] === undefined;
    const keep = bypass ? 1 : params.keepVariation;
    for (let f = note.startFrame; f < note.endFrame; f++) {
      if (Number.isNaN(cents[f]!)) continue;
      want[f] = off;
      flat[f] = -(1 - keep) * (cents[f]! - note.centerCents);
      tau[f] = tauOf(note);
    }
  }
  // Transiciones: entre dos notas del mismo tramo con voz, y bordes del tramo.
  for (let f = 0; f < frames; f++) {
    if (Number.isNaN(cents[f]!) || !Number.isNaN(want[f]!)) continue;
    // Nota anterior y siguiente dentro del mismo tramo con voz.
    let prev = -1;
    let next = -1;
    for (let i = 0; i < notes.length; i++) {
      if (notes[i]!.endFrame <= f) prev = i;
      else if (notes[i]!.startFrame > f) {
        next = i;
        break;
      }
    }
    const connected = (i: number): boolean => {
      if (i < 0) return false;
      const n = notes[i]!;
      const from = Math.min(f, n.endFrame);
      const to = Math.max(f, n.startFrame);
      for (let g = from; g < to; g++) if (Number.isNaN(cents[g]!)) return false;
      return true;
    };
    const hasPrev = connected(prev);
    const hasNext = connected(next);
    if (!hasPrev && !hasNext) {
      want[f] = 0;
      continue;
    }
    if (hasPrev && hasNext) {
      const a = notes[prev]!;
      const b = notes[next]!;
      const span = b.startFrame - a.endFrame;
      const x = span > 0 ? (f - a.endFrame + 0.5) / span : 0.5;
      if (params.transition === 'step' && targets[prev] != null && targets[next] != null) {
        // Escalón: la nota de antes, recta, hasta la mitad; la de después, recta.
        // Sin constante de tiempo: el salto dura el frame que lo interpola.
        want[f] = (x < 0.5 ? targets[prev]! * 100 : targets[next]! * 100) - cents[f]!;
        tau[f] = 0;
      } else {
        want[f] = offsetOf(prev) + (offsetOf(next) - offsetOf(prev)) * x;
        tau[f] = Math.min(tauOf(a), tauOf(b));
      }
      continue;
    }
    const i = hasPrev ? prev : next;
    if (params.transition === 'step' && targets[i] != null) {
      want[f] = targets[i]! * 100 - cents[f]!;
      tau[f] = 0;
    } else {
      want[f] = offsetOf(i);
      tau[f] = tauOf(notes[i]!);
    }
  }

  // Velocidad de retune: un polo por frame, que arranca de 0 en cada tramo con
  // voz (el ataque entra sin corregir y llega al destino en `tau`).
  const targetCents = new Float32Array(frames).fill(NaN);
  const ratio = new Float32Array(frames).fill(1);
  let state = 0;
  let maxShift = 0;
  let inRun = false;
  for (let f = 0; f < frames; f++) {
    const w = want[f]!;
    if (Number.isNaN(w)) {
      inRun = false;
      continue;
    }
    if (!inRun) {
      state = tau[f]! <= 0.5 ? w : 0;
      inRun = true;
    } else {
      const alpha = tau[f]! <= 0.5 ? 1 : 1 - Math.exp(-1 / tau[f]!);
      state += (w - state) * alpha;
    }
    const shift = state + flat[f]!;
    targetCents[f] = cents[f]! + shift;
    ratio[f] = Math.pow(2, shift / 1200);
    maxShift = Math.max(maxShift, Math.abs(shift) / 100);
  }
  return { targetCents, ratio, maxShiftSemitones: maxShift };
}

// ── Síntesis ─────────────────────────────────────────────────────────────────

export type TuneSynth = 'auto' | 'psola' | 'pvoc';

/** Por encima de esto (semitonos) el PSOLA mueve la formante: vocoder con preservación. */
export const PVOC_THRESHOLD_SEMITONES = 4;

export function renderTune(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  track: PitchTrack,
  plan: CorrectionPlan,
  opts: { synth?: TuneSynth; formantPreserve?: boolean; formantShift?: number } = {},
): { left: Float32Array; right: Float32Array; synth: 'psola' | 'pvoc' } {
  const synth = opts.synth ?? 'auto';
  const usePvoc =
    synth === 'pvoc' ||
    (synth === 'auto' && (plan.maxShiftSemitones > PVOC_THRESHOLD_SEMITONES || (opts.formantShift ?? 0) !== 0));
  if (usePvoc) {
    const out = pvocShiftPitch(left, right, sampleRate, track, plan.ratio, {
      preserveFormants: opts.formantPreserve !== false,
      formantShift: opts.formantShift ?? 0,
    });
    return { ...out, synth: 'pvoc' };
  }
  const out = correctPitch(left, right, sampleRate, { track, ratioCurve: plan.ratio });
  return { left: out.left, right: out.right, synth: 'psola' };
}

// ── De extremo a extremo ─────────────────────────────────────────────────────

export type TunePhase = 'voz' | 'armonia' | 'notas' | 'sintesis';

export interface TuneToSongOptions {
  style?: VocalTuneStyle;
  retuneMs?: number;
  humanize?: number;
  keepVariation?: number;
  strength?: number;
  formantPreserve?: boolean;
  /** Tonalidad elegida en la herramienta (gana a la del tema y a la detectada). */
  key?: ProjectKey | null;
  /** Armonía ya calculada (p. ej. de un análisis anterior). */
  harmony?: HarmonyAnalysis | null;
  /** Audio del beat SIN voz, para la armonía cuando el proyecto no tiene MIDI. */
  beat?: { mono: Float32Array; sampleRate: number; firstBeatSec?: number } | null;
  /** Ataques (s del sample) para partir notas a la misma altura. */
  onsets?: readonly number[];
  /**
   * Afinación anterior: sus notas `locked` conservan su destino y las `bypass`
   * siguen sin corregir (casadas por solape en el tiempo). Es lo que deja
   * re-analizar sin perder lo que se editó a mano.
   */
  previous?: VocalTune | null;
  synth?: TuneSynth;
  onProgress?: (phase: TunePhase, fraction: number) => void;
}

export interface TuneToSongResult {
  track: PitchTrack;
  notes: VocalNote[];
  /** Nota MIDI destino por nota (`null` = sin corregir). */
  targets: (number | null)[];
  left: Float32Array;
  right: Float32Array;
  synth: 'psola' | 'pvoc';
  /** Tonalidad usada, de dónde salió y su nombre («La menor natural»). */
  key: ProjectKey | null;
  keyLabel: string;
  harmony: HarmonyAnalysis | null;
  /** El objeto del modelo, listo para `setVocalTune` (sin `resultSampleId`). */
  tune: VocalTune;
  /** Error medio |centro − destino| antes y después del plan, en cents. */
  stats: { meanErrorBeforeCents: number; meanErrorAfterCents: number; maxShiftSemitones: number };
}

/** Tonalidad desde las notas de la propia voz (último recurso). */
function keyFromVoice(notes: readonly VocalNote[]): ProjectKey | null {
  const chroma = new Float32Array(12);
  for (const n of notes) {
    const pc = ((Math.round(n.centerCents / 100) % 12) + 12) % 12;
    chroma[pc] = chroma[pc]! + (n.end - n.start);
  }
  let max = 0;
  for (let i = 0; i < 12; i++) max = Math.max(max, chroma[i]!);
  if (max <= 0) return null;
  for (let i = 0; i < 12; i++) chroma[i] = chroma[i]! / max;
  const est = keyFromProfile({ chroma, bass: new Float32Array(12), tuningSemitones: 0, clarity: chromaClarity(chroma) });
  return est ? projectKeyFromDetection(est.root, est.mode, 'voz', est.confidence) : null;
}

/**
 * Afina la voz de `clip` contra la armonía de `project`. `audio` es el PCM del
 * sample ORIGINAL, sin afinar: el de `tuneSourceSampleId(project, clip)` (si el
 * clip ya se afinó, su sample actual es el resultado, no la fuente). No toca el
 * proyecto: devuelve lo que hay que despachar (`result.tune`) y el audio.
 */
export function tuneToSong(
  project: Project,
  clip: Clip,
  audio: { left: Float32Array; right: Float32Array; sampleRate: number },
  opts: TuneToSongOptions = {},
): TuneToSongResult {
  const progress = opts.onProgress ?? (() => undefined);
  const style = opts.style ?? 'natural';
  // Sin afinación anterior explícita, la que el clip ya tenga en el proyecto.
  const previous = opts.previous === undefined ? vocalTuneOf(project, clip.id) ?? null : opts.previous;
  const sr = audio.sampleRate;

  progress('voz', 0);
  const mono = monoOf(audio.left, audio.right);
  const track = detectPitchTrack(mono, sr);
  progress('voz', 1);

  progress('armonia', 0);
  let harmony = opts.harmony ?? null;
  if (!harmony) harmony = harmonyFromNotes(project);
  if (!harmony && opts.beat) {
    harmony = harmonyFromAudio(opts.beat.mono, opts.beat.sampleRate, {
      bpm: project.tempo,
      firstBeatSec: opts.beat.firstBeatSec ?? 0,
      beatsPerBar: beatsInBar(project.timeSig),
    });
  }
  progress('armonia', 1);

  progress('notas', 0);
  const notes = segmentNotes(track, opts.onsets ? { onsets: opts.onsets } : {});
  const detected = harmony?.key
    ? projectKeyFromDetection(harmony.key.root, harmony.key.mode, harmony.source, harmony.key.confidence)
    : keyFromVoice(notes);
  const key = resolveTuneKey(opts.key ?? null, project, detected);
  const toBeat = clipSourceToSongBeat(project, clip);
  const found = harmony;
  const chordPcsAt =
    found && toBeat ? (sec: number) => chordAt(found, toBeat(sec))?.pcs ?? null : undefined;
  const chosen = chooseTargets(notes, {
    scalePcs: key ? projectKeyPitchClasses(key) : null,
    ...(chordPcsAt ? { chordPcsAt } : {}),
  });
  const targets: (number | null)[] = chosen.slice();
  // Lo editado a mano en una afinación anterior manda sobre la detección.
  const prevNotes = previous?.notes ?? [];
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i]!;
    let bestOverlap = 0;
    let match: TunedNote | null = null;
    for (const p of prevNotes) {
      const overlap = Math.min(n.end, p.end) - Math.max(n.start, p.start);
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        match = p;
      }
    }
    if (!match || bestOverlap < 0.5 * (n.end - n.start)) continue;
    if (match.bypass) targets[i] = null;
    else if (match.locked) targets[i] = match.targetKey;
  }
  const params = correctionParams(style, {
    ...(opts.retuneMs !== undefined ? { retuneMs: opts.retuneMs } : {}),
    ...(opts.keepVariation !== undefined ? { keepVariation: opts.keepVariation } : {}),
    ...(opts.humanize !== undefined ? { humanize: opts.humanize } : {}),
    ...(opts.strength !== undefined ? { strength: opts.strength } : {}),
  });
  const plan = planCorrection(track, notes, targets, params);
  progress('notas', 1);

  progress('sintesis', 0);
  const out = renderTune(audio.left, audio.right, sr, track, plan, {
    ...(opts.synth ? { synth: opts.synth } : {}),
    formantPreserve: opts.formantPreserve !== false,
  });
  progress('sintesis', 1);

  let before = 0;
  let after = 0;
  let counted = 0;
  for (let i = 0; i < notes.length; i++) {
    const t = targets[i];
    if (t === null || t === undefined) continue;
    before += Math.abs(notes[i]!.centerCents - t * 100);
    after += Math.abs(notes[i]!.centerCents + (t * 100 - notes[i]!.centerCents) * params.strength - t * 100);
    counted++;
  }

  const tune: VocalTune = {
    clipId: clip.id,
    // La misma regla que eligió el PCM que llega (`tuneSourceSampleId`): si el
    // clip se editó después de afinarlo, la fuente es lo que suena ahora; y si
    // lo que suena es una toma impresa, su cruda (v3.20).
    sourceSampleId: tuneSourceOf(previous, clip, printedTakeOf(project, clip.id)) ?? '',
    style,
    retuneMs: params.retuneMs,
    humanize: params.humanize,
    keepVariation: params.keepVariation,
    strength: params.strength,
    formantPreserve: opts.formantPreserve !== false,
    ...(key ? { key } : {}),
    notes: notes.map((n, i) => {
      const t = targets[i];
      const tuned: TunedNote = {
        id: n.id,
        start: n.start,
        end: n.end,
        detectedCents: Math.round(n.centerCents * 10) / 10,
        targetKey: t ?? Math.max(0, Math.min(127, Math.round(n.centerCents / 100))),
      };
      if (t === null || t === undefined) tuned.bypass = true;
      const prevLocked = prevNotes.some(
        (p) => p.locked && Math.min(n.end, p.end) - Math.max(n.start, p.start) >= 0.5 * (n.end - n.start),
      );
      if (prevLocked) tuned.locked = true;
      return tuned;
    }),
  };

  return {
    track,
    notes,
    targets,
    left: out.left,
    right: out.right,
    synth: out.synth,
    key,
    keyLabel: key ? projectKeyLabel(key) : 'Cromático',
    harmony,
    tune,
    stats: {
      meanErrorBeforeCents: counted ? before / counted : 0,
      meanErrorAfterCents: counted ? after / counted : 0,
      maxShiftSemitones: plan.maxShiftSemitones,
    },
  };
}

/**
 * Re-sintetiza desde un `VocalTune` editado (la vista de notas cambió un
 * destino o dejó una nota sin corregir) sin volver a elegir destinos: las notas
 * del modelo mandan. El análisis de la voz se repite (es determinista) salvo que
 * se pase `track`.
 */
export function renderVocalTune(
  tune: VocalTune,
  audio: { left: Float32Array; right: Float32Array; sampleRate: number },
  opts: { track?: PitchTrack; synth?: TuneSynth; onProgress?: (phase: TunePhase, fraction: number) => void } = {},
): { left: Float32Array; right: Float32Array; synth: 'psola' | 'pvoc'; track: PitchTrack } {
  const progress = opts.onProgress ?? (() => undefined);
  progress('voz', 0);
  const track = opts.track ?? detectPitchTrack(monoOf(audio.left, audio.right), audio.sampleRate);
  progress('voz', 1);
  progress('notas', 0);
  const frameOf = (sec: number) => Math.round((sec * audio.sampleRate - track.offset) / track.hop);
  const notes: VocalNote[] = tune.notes.map((n) => ({
    id: n.id,
    startFrame: Math.max(0, frameOf(n.start + track.hop / (2 * audio.sampleRate))),
    endFrame: Math.min(track.f0.length, frameOf(n.end - track.hop / (2 * audio.sampleRate)) + 1),
    start: n.start,
    end: n.end,
    centerCents: n.detectedCents,
    driftCentsPerSec: 0,
    vibratoRate: 0,
    vibratoDepth: 0,
  }));
  const targets = tune.notes.map((n) => (n.bypass ? null : n.targetKey));
  const base = TUNE_STYLE_PRESETS[tune.style];
  const plan = planCorrection(track, notes, targets, {
    retuneMs: tune.retuneMs,
    keepVariation: tune.keepVariation,
    humanize: tune.humanize,
    strength: tune.strength,
    transition: base.transition,
  });
  progress('notas', 1);
  progress('sintesis', 0);
  const out = renderTune(audio.left, audio.right, audio.sampleRate, track, plan, {
    ...(opts.synth ? { synth: opts.synth } : {}),
    formantPreserve: tune.formantPreserve !== false,
  });
  progress('sintesis', 1);
  return { ...out, track };
}
