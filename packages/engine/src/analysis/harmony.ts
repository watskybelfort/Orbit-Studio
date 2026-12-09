/**
 * Armonía del tema POR TRAMO: tonalidad global y el acorde que suena en cada
 * compás. Es lo que hace que «Afinar al tema» sea distinto de «afinar a una
 * escala»: un verso sobre i–VI–III–VII no se corrige igual sobre cada acorde, y
 * una nota larga sobre el VI quiere caer en una nota del VI.
 *
 * Dos fuentes, por orden de fiabilidad:
 *
 * 1. **Notas MIDI** (`harmonyFromNotes`): los clips de patrón de la playlist,
 *    expandidos a tiempo absoluto con la misma ventana que el compilador (sin
 *    swing: el acorde de un compás no cambia por un 1/16 desplazado). La
 *    percusión no cuenta (canales de batería y slicer, y los samplers que tocan
 *    una sola altura: un kick en Do5 no es un Do). El bajo/808 pesa el doble y
 *    decide la fundamental: en trap el 808 ES la raíz del acorde.
 * 2. **Audio del beat** (`harmonyFromAudio`): croma por frame
 *    (`chromaFrames`, la misma pasada de picos que la tonalidad) agrupado por
 *    compás de la rejilla. Para un beat importado sin MIDI. Si el beat trae voz,
 *    hay que pasarle el stem SIN voz (el «resto» de la separación).
 *
 * En los dos casos los acordes salen de plantillas (tríadas, séptimas, sus,
 * quinta sola) puntuadas por coseno contra el croma del tramo, con un premio si
 * el bajo cae en la raíz, y un Viterbi con penalización de cambio para que no
 * parpadee entre el acorde y su relativo cada compás.
 *
 * Puro y determinista. Del modelo solo LEE (regla 6: engine→core, solo modelo).
 */

import { beatsInBar, type Project } from '@orbit/core';
import { chromaClarity, chromaFrames, keyFromProfile, rankKeys, type ChromaOptions, type RankedKey } from './key';
import type { KeyMode } from './types';

export type ChordQuality = 'maj' | 'min' | 'dim' | 'aug' | 'sus2' | 'sus4' | '7' | 'maj7' | 'min7' | '5';

/** Intervalos de cada calidad, con su peso (la raíz y la quinta sostienen). */
const QUALITIES: Record<ChordQuality, readonly (readonly [number, number])[]> = {
  maj: [[0, 1], [4, 1], [7, 0.9]],
  min: [[0, 1], [3, 1], [7, 0.9]],
  dim: [[0, 1], [3, 1], [6, 1]],
  aug: [[0, 1], [4, 1], [8, 1]],
  sus2: [[0, 1], [2, 0.9], [7, 0.9]],
  sus4: [[0, 1], [5, 0.9], [7, 0.9]],
  '7': [[0, 1], [4, 1], [7, 0.8], [10, 0.85]],
  maj7: [[0, 1], [4, 1], [7, 0.8], [11, 0.85]],
  min7: [[0, 1], [3, 1], [7, 0.8], [10, 0.85]],
  '5': [[0, 1], [7, 1]],
};

/**
 * Preferencia a priori: una tríada se prefiere a su versión con séptima salvo
 * que la séptima esté de verdad, y lo raro (aumentado, disminuido) necesita
 * evidencia clara.
 */
const QUALITY_PRIOR: Record<ChordQuality, number> = {
  maj: 1, min: 1, '5': 0.97, '7': 0.96, maj7: 0.96, min7: 0.96, sus2: 0.93, sus4: 0.93, dim: 0.9, aug: 0.85,
};

const QUALITY_LIST = Object.keys(QUALITIES) as ChordQuality[];

export type HarmonySource = 'midi' | 'audio';

export interface ChordSpan {
  /** Beats absolutos de la canción. */
  startBeat: number;
  endBeat: number;
  /** Raíz como clase de altura 0..11. */
  root: number;
  quality: ChordQuality;
  /** Clases de altura del acorde (absolutas, la raíz primero). */
  pcs: number[];
  /** 0..1: cuánto mejor encaja que la alternativa siguiente. */
  confidence: number;
}

export interface HarmonyKey {
  root: number;
  mode: KeyMode;
  confidence: number;
}

export interface HarmonyAnalysis {
  source: HarmonySource;
  key: HarmonyKey | null;
  /** Clases de altura de la escala de la tonalidad (mayor o menor natural). */
  scalePcs: number[];
  /** Acordes ordenados; los huecos sin armonía no tienen span. */
  chords: ChordSpan[];
  /** Tamaño del tramo de análisis, en beats. */
  segmentBeats: number;
}

export interface HarmonyOptions {
  /** Tramo de análisis en beats. Por defecto, un compás. */
  segmentBeats?: number;
  /** Penalización por cambiar de acorde entre tramos (0..1). Por defecto 0,12. */
  changePenalty?: number;
}

const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11];
const MINOR_STEPS = [0, 2, 3, 5, 7, 8, 10];

export function keyScalePcs(root: number, mode: KeyMode): number[] {
  return (mode === 'major' ? MAJOR_STEPS : MINOR_STEPS).map((s) => (root + s) % 12);
}

/** Clases de altura de un acorde. */
export function chordPcs(root: number, quality: ChordQuality): number[] {
  return QUALITIES[quality].map(([i]) => (root + i) % 12);
}

const NAMES_ES = ['Do', 'Do#', 'Re', 'Mib', 'Mi', 'Fa', 'Fa#', 'Sol', 'Lab', 'La', 'Sib', 'Si'] as const;
const QUALITY_LABEL: Record<ChordQuality, string> = {
  maj: '', min: 'm', dim: 'dim', aug: 'aum', sus2: 'sus2', sus4: 'sus4', '7': '7', maj7: 'maj7', min7: 'm7', '5': '5',
};

/** «Lam», «Fa», «Sol7»: el nombre corto para la tira de acordes. */
export function chordLabel(chord: Pick<ChordSpan, 'root' | 'quality'>): string {
  return `${NAMES_ES[((chord.root % 12) + 12) % 12]}${QUALITY_LABEL[chord.quality]}`;
}

// ── Puntuación de un tramo ───────────────────────────────────────────────────

interface SegmentScores {
  /** Puntuación por estado: 12 raíces × calidades; el último es «sin acorde». */
  scores: Float64Array;
  /** Energía total del tramo (0 = vacío). */
  energy: number;
}

const N_STATES = 12 * QUALITY_LIST.length + 1;
const NO_CHORD = N_STATES - 1;

function scoreSegment(chroma: Float64Array, bass: Float64Array): SegmentScores {
  const scores = new Float64Array(N_STATES);
  let energy = 0;
  let norm = 0;
  for (let i = 0; i < 12; i++) {
    energy += chroma[i]!;
    norm += chroma[i]! * chroma[i]!;
  }
  norm = Math.sqrt(norm);
  let bassTotal = 0;
  let bassTop = 0;
  for (let i = 0; i < 12; i++) {
    bassTotal += bass[i]!;
    if (bass[i]! > bass[bassTop]!) bassTop = i;
  }
  const bassShare = bassTotal > 0 ? bass[bassTop]! / bassTotal : 0;
  if (energy <= 1e-9) {
    scores[NO_CHORD] = 1;
    return { scores, energy: 0 };
  }
  for (let root = 0; root < 12; root++) {
    for (let q = 0; q < QUALITY_LIST.length; q++) {
      const quality = QUALITY_LIST[q]!;
      const tpl = QUALITIES[quality];
      let dot = 0;
      let tnorm = 0;
      for (const [interval, weight] of tpl) {
        dot += chroma[(root + interval) % 12]! * weight;
        tnorm += weight * weight;
      }
      let score = (dot / (norm * Math.sqrt(tnorm))) * QUALITY_PRIOR[quality];
      // El bajo en la raíz: en trap el 808 toca la fundamental del acorde.
      if (bassTotal > 0 && bassTop === root) score += 0.18 * bassShare;
      scores[root * QUALITY_LIST.length + q] = score;
    }
  }
  scores[NO_CHORD] = 0.2;
  return { scores, energy };
}

/** Viterbi con penalización de cambio. Devuelve el estado de cada tramo. */
function smoothChords(segments: SegmentScores[], penalty: number): Int32Array {
  const n = segments.length;
  const path = new Int32Array(n);
  if (n === 0) return path;
  const back: Int32Array[] = [];
  let prev = Float64Array.from(segments[0]!.scores);
  back.push(new Int32Array(N_STATES).fill(-1));
  for (let t = 1; t < n; t++) {
    let bestPrev = 0;
    for (let s = 1; s < N_STATES; s++) if (prev[s]! > prev[bestPrev]!) bestPrev = s;
    const cur = new Float64Array(N_STATES);
    const bk = new Int32Array(N_STATES);
    const sc = segments[t]!.scores;
    for (let s = 0; s < N_STATES; s++) {
      const stay = prev[s]!;
      const jump = prev[bestPrev]! - penalty;
      if (stay >= jump) {
        cur[s] = stay + sc[s]!;
        bk[s] = s;
      } else {
        cur[s] = jump + sc[s]!;
        bk[s] = bestPrev;
      }
    }
    back.push(bk);
    prev = cur;
  }
  let state = 0;
  for (let s = 1; s < N_STATES; s++) if (prev[s]! > prev[state]!) state = s;
  for (let t = n - 1; t >= 0; t--) {
    path[t] = state;
    if (t > 0) state = back[t]![state]!;
  }
  return path;
}

/** Tramos → spans fusionando los consecutivos con el mismo acorde. */
function spansFrom(
  segments: SegmentScores[],
  path: Int32Array,
  firstBeat: number,
  segmentBeats: number,
): ChordSpan[] {
  const spans: ChordSpan[] = [];
  for (let t = 0; t < path.length; t++) {
    const state = path[t]!;
    if (state === NO_CHORD || segments[t]!.energy <= 1e-9) continue;
    const root = Math.floor(state / QUALITY_LIST.length);
    const quality = QUALITY_LIST[state % QUALITY_LIST.length]!;
    const sc = segments[t]!.scores;
    let second = -Infinity;
    for (let s = 0; s < NO_CHORD; s++) if (s !== state && sc[s]! > second) second = sc[s]!;
    const confidence = Math.max(0, Math.min(1, (sc[state]! - second) * 4 + 0.5 * sc[state]!));
    const startBeat = firstBeat + t * segmentBeats;
    const last = spans[spans.length - 1];
    if (last && last.root === root && last.quality === quality && Math.abs(last.endBeat - startBeat) < 1e-9) {
      last.endBeat = startBeat + segmentBeats;
      last.confidence = Math.max(last.confidence, confidence);
      continue;
    }
    spans.push({ startBeat, endBeat: startBeat + segmentBeats, root, quality, pcs: chordPcs(root, quality), confidence });
  }
  return spans;
}

/**
 * Tonalidad global desde un croma acumulado (la misma puntuación que `detectKey`).
 *
 * Con una progresión diatónica, varias tonalidades comparten casi todas las
 * notas y los perfiles casi empatan: i–VI–III–VII en La menor tiene MÁS Do que
 * La (medido: Do mayor 0,92 frente a La menor 0,73), y Lam–Fa a secas cabe
 * entero en Fa mayor. Lo que decide entonces es la música, no el croma: entre
 * las candidatas cercanas cuya escala contiene los acordes, gana
 * la que tiene como acorde de TÓNICA el acorde con el que arranca el ciclo (en
 * un loop de trap, el primero es la tónica) y, si ninguna, la cuya tónica suena
 * más tiempo. `chords` son los acordes ya suavizados.
 */
function keyFromChroma(chroma: Float64Array, bass: Float64Array, chords: readonly ChordSpan[] = []): HarmonyKey | null {
  let max = 0;
  for (let i = 0; i < 12; i++) max = Math.max(max, chroma[i]!);
  if (max <= 1e-9) return null;
  const c = new Float32Array(12);
  for (let i = 0; i < 12; i++) c[i] = chroma[i]! / max;
  let bmax = 0;
  for (let i = 0; i < 12; i++) bmax = Math.max(bmax, bass[i]!);
  const b = new Float32Array(12);
  if (bmax > 0) for (let i = 0; i < 12; i++) b[i] = bass[i]! / bmax;
  const profile = { chroma: c, bass: b, tuningSemitones: 0, clarity: chromaClarity(c) };
  const estimate = keyFromProfile(profile);
  if (!estimate) return null;
  const best: HarmonyKey = { root: estimate.root, mode: estimate.mode, confidence: estimate.confidence };
  if (chords.length === 0) return best;
  const ranked = rankKeys(profile);
  const top = ranked[0]!.score;
  // Candidatas: a menos del 25 % de la mejor Y cuya escala contiene las notas de
  // (casi) todos los acordes. Lo segundo es lo que impide que un ciclo que
  // arranca en el IV (Fa–Sol–Lam–Do) se lea en Fa: a Fa mayor le falta el Si.
  let totalDur = 0;
  for (const ch of chords) totalDur += ch.endBeat - ch.startBeat;
  const fits = (k: RankedKey): boolean => {
    const scale = new Set(keyScalePcs(k.root, k.mode));
    let inside = 0;
    for (const ch of chords) if (ch.pcs.every((pc) => scale.has(pc))) inside += ch.endBeat - ch.startBeat;
    return inside >= 0.95 * totalDur;
  };
  const close = ranked.filter((k) => k.score >= top * 0.75 && fits(k));
  if (close.length < 2) return best;
  const isTonicChord = (ch: ChordSpan, root: number, mode: KeyMode) =>
    ch.root === root && (mode === 'minor' ? MINORISH.has(ch.quality) : MAJORISH.has(ch.quality));
  const pick = (k: RankedKey): HarmonyKey =>
    k.root === best.root && k.mode === best.mode
      ? best
      // La que gana por los acordes no tiene más confianza que la del croma.
      : { root: k.root, mode: k.mode, confidence: best.confidence * 0.9 };
  const first = chords[0]!;
  const byFirst = close.find((k) => isTonicChord(first, k.root, k.mode));
  if (byFirst) return pick(byFirst);
  let winner = close[0]!;
  let winnerDur = -1;
  for (const k of close) {
    let dur = 0;
    for (const ch of chords) if (isTonicChord(ch, k.root, k.mode)) dur += ch.endBeat - ch.startBeat;
    if (dur > winnerDur) {
      winner = k;
      winnerDur = dur;
    }
  }
  return pick(winner);
}

const MINORISH: ReadonlySet<ChordQuality> = new Set(['min', 'min7', '5']);
const MAJORISH: ReadonlySet<ChordQuality> = new Set(['maj', 'maj7', '7', '5']);

function analysisFrom(
  source: HarmonySource,
  segments: SegmentScores[],
  chromaTotal: Float64Array,
  bassTotal: Float64Array,
  firstBeat: number,
  segmentBeats: number,
  penalty: number,
): HarmonyAnalysis | null {
  const path = smoothChords(segments, penalty);
  const chords = spansFrom(segments, path, firstBeat, segmentBeats);
  const key = keyFromChroma(chromaTotal, bassTotal, chords);
  if (!key) return null;
  return { source, key, scalePcs: keyScalePcs(key.root, key.mode), chords, segmentBeats };
}

// ── Desde las notas MIDI ─────────────────────────────────────────────────────

/** Una nota sonando en tiempo absoluto, con su peso armónico. */
interface SoundingNote {
  start: number;
  end: number;
  key: number;
  weight: number;
  bass: boolean;
}

/** Canales que no aportan armonía: percusión, cortes y samplers de una sola altura. */
function harmonicChannels(project: Project): Map<string, { bass: boolean }> {
  const out = new Map<string, { bass: boolean }>();
  // Alturas por canal en todo el proyecto, para descartar los one-shots.
  const pitchClasses = new Map<string, Set<number>>();
  let lowest = Infinity;
  const lowestOf = new Map<string, number>();
  for (const pattern of Object.values(project.patterns)) {
    for (const [channelId, notes] of Object.entries(pattern.notes)) {
      let set = pitchClasses.get(channelId);
      if (!set) pitchClasses.set(channelId, (set = new Set()));
      for (const note of notes) {
        set.add(((note.key % 12) + 12) % 12);
        lowestOf.set(channelId, Math.min(lowestOf.get(channelId) ?? Infinity, note.key));
      }
    }
  }
  for (const [channelId, set] of pitchClasses) {
    const channel = project.channels[channelId];
    if (!channel) continue;
    if (channel.kind === 'drums' || channel.kind === 'slicer') continue;
    if (channel.kind === 'sampler' && set.size <= 1) continue;
    const low = lowestOf.get(channelId) ?? Infinity;
    lowest = Math.min(lowest, low);
    out.set(channelId, { bass: channel.kind === 'sub808' });
  }
  // Sin 808 explícito, el canal más grave (por debajo de Mi3 FL = 52) hace de bajo.
  if (![...out.values()].some((c) => c.bass)) {
    for (const [channelId, info] of out) {
      if ((lowestOf.get(channelId) ?? Infinity) === lowest && lowest < 52) info.bass = true;
    }
  }
  return out;
}

function soundingNotes(project: Project, arrangementId: string): SoundingNote[] {
  const channels = harmonicChannels(project);
  const tracks = new Set(
    Object.values(project.playlistTracks)
      .filter((t) => t.arrangementId === arrangementId && !t.muted)
      .map((t) => t.id),
  );
  const out: SoundingNote[] = [];
  const clips = Object.values(project.clips)
    .filter((c) => c.kind === 'pattern' && !c.muted && c.patternId !== undefined && tracks.has(c.playlistTrackId))
    .sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const clip of clips) {
    const pattern = project.patterns[clip.patternId!];
    if (!pattern) continue;
    const offset = clip.patternOffset ?? 0;
    const winEnd = offset + clip.length;
    for (const [channelId, notes] of Object.entries(pattern.notes)) {
      const info = channels.get(channelId);
      if (!info) continue;
      for (const note of notes) {
        const noteEnd = note.start + note.duration;
        // La misma ventana que `compile.ts` (pushPatternEvents).
        if (noteEnd <= offset || note.start >= winEnd) continue;
        const s = Math.max(note.start, offset) - offset + clip.start;
        const e = Math.min(noteEnd, winEnd) - offset + clip.start;
        out.push({
          start: s,
          end: e,
          key: note.key,
          weight: Math.max(0.05, note.velocity) * (info.bass ? 2 : 1),
          bass: info.bass,
        });
      }
    }
  }
  return out;
}

/**
 * Armonía desde las notas de los patrones colocados en la playlist del
 * arrangement (por defecto el activo). `null` si no hay notas armónicas.
 */
export function harmonyFromNotes(
  project: Project,
  opts: HarmonyOptions & { arrangementId?: string } = {},
): HarmonyAnalysis | null {
  const arrangementId = opts.arrangementId ?? project.activeArrangementId;
  const notes = soundingNotes(project, arrangementId);
  if (notes.length === 0) return null;
  const segmentBeats = opts.segmentBeats ?? beatsInBar(project.timeSig);
  let endBeat = 0;
  for (const n of notes) endBeat = Math.max(endBeat, n.end);
  const count = Math.max(1, Math.ceil(endBeat / segmentBeats - 1e-9));
  const chroma = Array.from({ length: count }, () => new Float64Array(12));
  const bass = Array.from({ length: count }, () => new Float64Array(12));
  const chromaTotal = new Float64Array(12);
  const bassTotal = new Float64Array(12);
  for (const n of notes) {
    const pc = ((n.key % 12) + 12) % 12;
    const first = Math.max(0, Math.floor(n.start / segmentBeats));
    const last = Math.min(count - 1, Math.floor((n.end - 1e-9) / segmentBeats));
    for (let t = first; t <= last; t++) {
      const overlap = Math.min(n.end, (t + 1) * segmentBeats) - Math.max(n.start, t * segmentBeats);
      if (overlap <= 0) continue;
      const w = n.weight * overlap;
      chroma[t]![pc] = chroma[t]![pc]! + w;
      chromaTotal[pc] = chromaTotal[pc]! + w;
      if (n.bass) {
        bass[t]![pc] = bass[t]![pc]! + w;
        bassTotal[pc] = bassTotal[pc]! + w;
      }
    }
  }
  const segments = chroma.map((c, t) => scoreSegment(c, bass[t]!));
  return analysisFrom('midi', segments, chromaTotal, bassTotal, 0, segmentBeats, opts.changePenalty ?? 0.12);
}

// ── Desde el audio del beat ──────────────────────────────────────────────────

export interface BeatGridInput {
  bpm: number;
  /** Segundo del primer pulso (el «1» de la rejilla). Por defecto 0. */
  firstBeatSec?: number;
  /** Beat de la canción en el que cae `firstBeatSec`. Por defecto 0. */
  firstBeat?: number;
  /** Pulsos por compás. Por defecto 4. */
  beatsPerBar?: number;
}

/**
 * Armonía desde el audio de un beat (mono), agrupando el croma por compás de la
 * rejilla. `null` si el audio no tiene contenido tonal.
 */
export function harmonyFromAudio(
  mono: Float32Array,
  sampleRate: number,
  grid: BeatGridInput,
  opts: HarmonyOptions & { chroma?: ChromaOptions } = {},
): HarmonyAnalysis | null {
  if (!(grid.bpm > 0)) return null;
  const result = chromaFrames(mono, sampleRate, { maxFftSize: 8192, ...opts.chroma });
  if (!result || result.frames.length === 0) return null;
  const segmentBeats = opts.segmentBeats ?? grid.beatsPerBar ?? 4;
  const firstSec = grid.firstBeatSec ?? 0;
  const firstBeat = grid.firstBeat ?? 0;
  const secPerBeat = 60 / grid.bpm;
  const beatOf = (sec: number) => firstBeat + (sec - firstSec) / secPerBeat;
  // El primer tramo empieza en el compás que contiene el primer frame.
  const startBeat = firstBeat + Math.floor((beatOf(result.frames[0]!.time) - firstBeat) / segmentBeats) * segmentBeats;
  const endBeat = beatOf(result.frames[result.frames.length - 1]!.time);
  const count = Math.max(1, Math.ceil((endBeat - startBeat) / segmentBeats));
  const chroma = Array.from({ length: count }, () => new Float64Array(12));
  const bass = Array.from({ length: count }, () => new Float64Array(12));
  const chromaTotal = new Float64Array(12);
  const bassTotal = new Float64Array(12);
  for (const frame of result.frames) {
    const t = Math.floor((beatOf(frame.time) - startBeat) / segmentBeats);
    if (t < 0 || t >= count) continue;
    // Cada frame aporta normalizado a su máximo: un golpe fuerte no decide solo.
    let max = 0;
    for (let i = 0; i < 12; i++) max = Math.max(max, frame.chroma[i]!);
    if (max <= 0) continue;
    let bmax = 0;
    for (let i = 0; i < 12; i++) bmax = Math.max(bmax, frame.bass[i]!);
    for (let i = 0; i < 12; i++) {
      const v = frame.chroma[i]! / max;
      chroma[t]![i] = chroma[t]![i]! + v;
      chromaTotal[i] = chromaTotal[i]! + v;
      if (bmax > 0) {
        const b = frame.bass[i]! / bmax;
        bass[t]![i] = bass[t]![i]! + b;
        bassTotal[i] = bassTotal[i]! + b;
      }
    }
  }
  // El croma de un frame de audio tiene algo de todo (armónicos, ruido): se
  // resta el suelo de cada tramo para que la plantilla vea las notas, no la cama.
  for (const c of chroma) {
    let min = Infinity;
    for (let i = 0; i < 12; i++) min = Math.min(min, c[i]!);
    for (let i = 0; i < 12; i++) c[i] = c[i]! - min;
  }
  const segments = chroma.map((c, t) => scoreSegment(c, bass[t]!));
  return analysisFrom('audio', segments, chromaTotal, bassTotal, startBeat, segmentBeats, opts.changePenalty ?? 0.12);
}

// ── Consultas ────────────────────────────────────────────────────────────────

/** El acorde que suena en `beat`, o `null` si ahí no hay armonía. */
export function chordAt(harmony: Pick<HarmonyAnalysis, 'chords'>, beat: number): ChordSpan | null {
  const chords = harmony.chords;
  let lo = 0;
  let hi = chords.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = chords[mid]!;
    if (beat < c.startBeat) hi = mid - 1;
    else if (beat >= c.endBeat) lo = mid + 1;
    else return c;
  }
  return null;
}
