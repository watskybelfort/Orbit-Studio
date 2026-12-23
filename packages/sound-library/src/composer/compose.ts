/**
 * El compositor: de un género (y opcionalmente un perfil de estilo) a un beat
 * entero, con cada parte por separado.
 *
 * Sale un `BeatPlan` — datos puros, sin ids de proyecto ni comandos — y
 * `plan-commands.ts` lo convierte en canales, patrones, clips y secciones del
 * bus de comandos. Separarlo así permite probar la música (¿el dembow es
 * dembow?, ¿el 808 cae con el bombo?, ¿la melodía está en la escala?) sin
 * montar un proyecto, y que el MCP describa un plan antes de aplicarlo.
 *
 * Dos motores, según el género:
 * - **Con oficio** (trap, reggaetón, neo perreo, boom bap y sus variantes): el
 *   vocabulario está en `craft.ts` y cada parte tiene su módulo —`harmony.ts`,
 *   `melody.ts`, `bassline.ts`, `drums.ts`—. Las partes se escuchan entre sí:
 *   el bajo cae con el bombo que de verdad sale, y la melodía, el bajo y los
 *   acordes leen la misma armonía (`plan.harmony`).
 * - **De patrones** (techno y rave): el de siempre, aquí abajo. Su huella está
 *   acordada; un test comprueba que salen nota por nota iguales.
 */

import { SCALES, keyRootName, scaleLabel, tr } from '@orbit/core';
import { densityOf, planSections, type Section, type SectionKind } from '../pack-structure';
import {
  COMPOSER_ROLES,
  GENRE_PRESETS,
  ROLE_LABELS,
  presetDrumLanes,
  presetLabel,
  resolvePreset,
  type ComposerGenre,
  type ComposerRole,
  type FxChoice,
  type GenrePreset,
  type SoundChoice,
  type StepProb,
} from './genres';
import { fitTempo, styleHint, type StyleHint, type StyleProfile } from './profile';
import { bassForBars, low } from './bassline';
import { craftOf, type GenreCraft } from './craft';
import { drumsForSection, type DrumGroove, type DrumLaneId, type DrumSpec } from './drums';
import { buildHarmony, chordAtBeat, degreePc, harmonyScale, loopFits, sectionHarmony, voiceLead, type Harmony, type PlanChord } from './harmony';
import { describePhrase, melodyForSection, writePhrase, type Phrase, type PhraseSpec } from './melody';
import { createRng, hashString, type Rng } from './rng';
import { factoryInstrument, factorySound } from './factory-index';
import { DRUM_PITCH, kickTune } from './drum-pitch';
import { spreadTakes, takeKey, takesOf } from './drum-takes';

export const BEATS_PER_BAR = 4;
/** Tempos a los que sabe escribir (los del proyecto llegan más lejos). */
export const COMPOSE_BPM = { min: 40, max: 250 } as const;
/** Compases como mucho de un beat (tope de seguridad para MCP y UI). */
export const MAX_COMPOSE_BARS = 128;
const STEP = 0.25; // una semicorchea, en beats

/**
 * El carácter que se le pide al beat, para quien no quiere tocar escalas ni
 * grados. Inclina lo que el género ya permite (escala, progresión, registro,
 * densidad); no lo saca de él.
 */
export const COMPOSER_MOODS = ['auto', 'oscuro', 'emotivo', 'energico'] as const;
export type ComposerMood = (typeof COMPOSER_MOODS)[number];

export function isComposerMood(value: unknown): value is ComposerMood {
  return typeof value === 'string' && (COMPOSER_MOODS as readonly string[]).includes(value);
}

export interface ComposeOptions {
  genre: ComposerGenre;
  /** Variante del género (`GENRE_VARIANTS`); sin ella, el preset de siempre. */
  variant?: string;
  seed: number;
  /** Tempo fijo; si falta, el del perfil o el del género. */
  bpm?: number;
  /** Tónica 0..11; si falta, la del perfil o una al azar del género. */
  keyRoot?: number;
  /** Nombre de escala de `SCALES`; si falta, una del género. */
  scale?: string;
  /**
   * Forma del tema: índice de `planSections`, o `'loop'` para un solo bucle de
   * `loopBars` compases (lo que se quiere para empezar a escribir encima).
   */
  shape?: number | 'loop';
  /** Compases del bucle cuando `shape = 'loop'` (por defecto 8). */
  loopBars?: number;
  /** Partes que se generan (por defecto todas). */
  roles?: readonly ComposerRole[];
  /** Perfil aprendido de audio que empuja el estilo. */
  profile?: StyleProfile | null;
  /** 0..1 — cuánto manda el perfil sobre el género (por defecto 0.5). */
  influence?: number;
  /** 0..1 — cuánto se aleja cada sonido del preset (sonidos nuevos). Por defecto 0.35. */
  soundVariation?: number;
  /** 0..1 — densidad de notas (por defecto 0.5). */
  complexity?: number;
  /** Grados de la escala por compás, para forzar una progresión concreta. */
  progression?: number[];
  /** Carácter del beat (por defecto `auto`: lo que salga del género). */
  mood?: ComposerMood;
}

export interface PlanNote {
  /** Beats desde el inicio del patrón. */
  start: number;
  duration: number;
  key: number;
  velocity: number;
  slide?: boolean;
}

export interface PlanPattern {
  /** Clave única dentro de la parte (p. ej. `drop-8`). */
  id: string;
  name: string;
  bars: number;
  notes: PlanNote[];
}

export interface PlanClip {
  patternId: string;
  startBar: number;
  bars: number;
}

export interface ResolvedSound {
  kind: SoundChoice['kind'];
  preset?: string;
  /**
   * Solo sampler: qué sonido de la librería de fábrica suena en cada tecla
   * (la de DRUM_MAP de la pieza, o 60/62 en los FX). Cada tecla toca su sample
   * a su altura original.
   */
  samples?: Record<number, string>;
  /** Solo sampler de batería: afinación de la zona de cada tecla, en semitonos (el bombo a la tonalidad). */
  tunes?: Record<number, number>;
  /** Solo sampler de batería: volumen de la zona de cada tecla (1 si falta). */
  gains?: Record<number, number>;
  /** Solo sampler de batería: capas extra que suenan en la MISMA tecla (el click del bombo de trap). */
  layers?: { key: number; sampleId: string }[];
  /**
   * Solo sampler: un instrumento multisampleado de fábrica (`instrumentos/…`)
   * con sus tomas por altura y por fuerza. Se toca como cualquier instrumento:
   * el keymap reparte el teclado entre las raíces de las tomas.
   */
  zones?: { sampleId: string; keyRoot: number; velLow: number; velHigh: number }[];
  /** Parámetros del canal que se sobrescriben sobre los del preset/instrumento. */
  params: Record<string, number>;
  volume: number;
}

export interface PlanPart {
  role: ComposerRole;
  name: string;
  sound: ResolvedSound;
  fx: FxChoice[];
  patterns: PlanPattern[];
  clips: PlanClip[];
  /** Solo la melodía: su idea contada en una frase, para quien no lee partituras. */
  idea?: string;
}

export interface PlanSection {
  kind: SectionKind;
  name: string;
  startBar: number;
  bars: number;
}

export interface BeatPlan {
  genre: ComposerGenre;
  /** Variante usada (solo si se pidió una). */
  variant?: string;
  seed: number;
  bpm: number;
  swing: number;
  keyRoot: number;
  scaleName: string;
  /** Grados por compás del bucle armónico (se repite). */
  progression: number[];
  /**
   * Los acordes de verdad (préstamos, séptimas y el giro de medio compás),
   * en los géneros con oficio. Un plan sin esto —techno, rave o uno viejo—
   * se lee por `progression`.
   */
  harmony?: PlanChord[];
  /** Carácter pedido (solo si no es `auto`). */
  mood?: ComposerMood;
  /** Forma usada (índice de `planSections` o `'loop'`), para recomponer encima. */
  shape: number | 'loop';
  loopBars: number;
  sections: PlanSection[];
  totalBars: number;
  parts: PlanPart[];
  master: FxChoice[];
  /** Qué se usó del perfil (para contarlo en la UI y el MCP). */
  style: { profile: string; matched: number; grooved: number; influence: number } | null;
}

export const SECTION_LABELS: Record<SectionKind, string> = {
  intro: 'Intro',
  build: 'Subida',
  drop: 'Drop',
  break: 'Puente',
  outro: 'Final',
  verse: 'Verso',
  hook: 'Hook',
};

/**
 * Formas de canción de rap del compositor, además de las tres de club del
 * pack (0..2): versos de 16 y hooks de 8, sin subida ni redoble de caja
 * (eso es de EDM). La transición al hook es un corte: el bombo y el bajo se
 * callan en la segunda mitad del último compás del verso.
 */
export const RAP_SHAPES: readonly { kind: SectionKind; bars: number }[][] = [
  [
    { kind: 'intro', bars: 8 }, { kind: 'hook', bars: 8 }, { kind: 'verse', bars: 16 }, { kind: 'hook', bars: 8 },
    { kind: 'verse', bars: 16 }, { kind: 'hook', bars: 8 }, { kind: 'outro', bars: 4 },
  ],
  [
    { kind: 'intro', bars: 4 }, { kind: 'verse', bars: 16 }, { kind: 'hook', bars: 8 }, { kind: 'verse', bars: 16 },
    { kind: 'hook', bars: 8 }, { kind: 'outro', bars: 4 },
  ],
  // Larga (80 compases: 2:08 a 150), con un breakdown de 4 sin 808 antes del
  // último hook. El crítico: 90 s sin un corte, con 1-2 LU de rango, era plano.
  [
    { kind: 'intro', bars: 8 }, { kind: 'hook', bars: 8 }, { kind: 'verse', bars: 16 }, { kind: 'hook', bars: 8 },
    { kind: 'verse', bars: 16 }, { kind: 'hook', bars: 8 }, { kind: 'break', bars: 4 }, { kind: 'hook', bars: 8 },
    { kind: 'outro', bars: 4 },
  ],
];
/** Índice de la primera forma de rap (las 0..2 son las de club). */
export const RAP_SHAPE_BASE = 3;
export const SHAPE_TOTAL = RAP_SHAPE_BASE + RAP_SHAPES.length;

/** ¿Suena esta sección con la batería entera (drop de club, hook o verso)? */
function isFull(kind: SectionKind): boolean {
  return kind === 'drop' || kind === 'hook' || kind === 'verse';
}

export const NOTE_LABELS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

const mod12 = (x: number): number => ((x % 12) + 12) % 12;
const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
const round3 = (x: number): number => Math.round(x * 1000) / 1000;

// ── Entrada saneada ───────────────────────────────────────────────────────────

/** Comprueba y normaliza las opciones; lanza `Error` con un motivo legible. */
export function normalizeComposeOptions(opts: ComposeOptions): Required<Omit<ComposeOptions, 'bpm' | 'keyRoot' | 'scale' | 'profile' | 'progression' | 'shape' | 'variant'>> &
  Pick<ComposeOptions, 'bpm' | 'keyRoot' | 'scale' | 'profile' | 'progression' | 'shape' | 'variant'> {
  // `Object.hasOwn` y no `GENRE_PRESETS[genre]`: con la segunda, «toString» o
  // «constructor» pasaban como géneros/escalas porque heredan de Object.prototype.
  if (!Object.hasOwn(GENRE_PRESETS, opts.genre)) {
    throw new Error(`género desconocido "${String(opts.genre)}" (válidos: ${Object.keys(GENRE_PRESETS).join(', ')})`);
  }
  if (opts.variant !== undefined && typeof opts.variant !== 'string') throw new Error('variant debe ser texto');
  // Lanza si la variante no existe para el género.
  resolvePreset(opts.genre, opts.variant);
  if (!Number.isFinite(opts.seed)) throw new Error('seed debe ser un número');
  if (opts.bpm !== undefined && !(opts.bpm >= COMPOSE_BPM.min && opts.bpm <= COMPOSE_BPM.max)) {
    throw new Error(`bpm fuera de ${COMPOSE_BPM.min}..${COMPOSE_BPM.max}`);
  }
  if (opts.keyRoot !== undefined && !(Number.isInteger(opts.keyRoot) && opts.keyRoot >= 0 && opts.keyRoot < 12)) {
    throw new Error('keyRoot debe ser un entero 0..11');
  }
  if (opts.scale !== undefined && (typeof opts.scale !== 'string' || !Object.hasOwn(SCALES, opts.scale))) {
    throw new Error(`escala desconocida "${String(opts.scale)}" (${Object.keys(SCALES).join(', ')})`);
  }
  if (opts.mood !== undefined && !isComposerMood(opts.mood)) throw new Error(`mood desconocido "${String(opts.mood)}" (${COMPOSER_MOODS.join(', ')})`);
  const loopBars = opts.loopBars ?? 8;
  if (!(Number.isInteger(loopBars) && loopBars >= 1 && loopBars <= 32)) throw new Error('loopBars debe ser un entero 1..32');
  const roles = opts.roles ?? COMPOSER_ROLES;
  if (!Array.isArray(roles)) throw new Error('roles debe ser una lista de partes');
  if (roles.length === 0) throw new Error('hay que pedir al menos una parte');
  for (const r of roles) if (!COMPOSER_ROLES.includes(r)) throw new Error(`parte desconocida "${String(r)}"`);
  if (opts.progression !== undefined) {
    if (!Array.isArray(opts.progression) || opts.progression.length < 1 || opts.progression.length > 16) {
      throw new Error('progression: de 1 a 16 grados');
    }
    for (const d of opts.progression) if (!(Number.isInteger(d) && d >= 0 && d <= 6)) throw new Error('progression: grados enteros 0..6');
  }
  const shape = opts.shape;
  if (shape !== undefined && shape !== 'loop' && !(Number.isInteger(shape) && shape >= 0 && shape < SHAPE_TOTAL)) {
    throw new Error(`shape: índice de forma 0..${SHAPE_TOTAL - 1} o "loop"`);
  }
  if (opts.profile !== undefined && opts.profile !== null) {
    if (typeof opts.profile !== 'object' || !Array.isArray((opts.profile as { tracks?: unknown }).tracks)) {
      throw new Error('profile debe ser un perfil válido con "tracks" (usa parseProfile)');
    }
  }
  const unit = (value: number | undefined, name: string, fallback: number): number => {
    if (value === undefined) return fallback;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`${name} debe ser un número entre 0 y 1`);
    }
    return clamp(value, 0, 1);
  };
  return {
    genre: opts.genre,
    variant: opts.variant || undefined,
    seed: Math.floor(Math.abs(opts.seed)) >>> 0,
    bpm: opts.bpm,
    keyRoot: opts.keyRoot,
    scale: opts.scale,
    shape,
    loopBars,
    roles: [...new Set(roles)],
    profile: opts.profile ?? null,
    influence: unit(opts.influence, 'influence', 0.5),
    soundVariation: unit(opts.soundVariation, 'soundVariation', 0.35),
    complexity: unit(opts.complexity, 'complexity', 0.5),
    progression: opts.progression,
    mood: opts.mood ?? 'auto',
  };
}

// ── Armonía ───────────────────────────────────────────────────────────────────

/**
 * Acorde por terceras apiladas sobre la escala (funciona igual en pentatónicas
 * y blues: apila «cada dos notas» de la escala que haya). Semitonos relativos
 * a la tónica, sin octava fija.
 */
export function chordTones(scale: readonly number[], degree: number, seventh: boolean): number[] {
  const tones = [degreePc(scale, degree), degreePc(scale, degree + 2), degreePc(scale, degree + 4)];
  if (seventh) tones.push(degreePc(scale, degree + 6));
  return tones;
}

/** Coloca el acorde en la inversión más cercana a `center` (MIDI). */
function voiceChord(pcs: number[], keyRoot: number, center: number): number[] {
  let best: number[] = [];
  let bestScore = Infinity;
  for (let inv = 0; inv < pcs.length; inv++) {
    for (let oct = 2; oct <= 7; oct++) {
      const notes: number[] = [];
      let prev = -Infinity;
      for (let i = 0; i < pcs.length; i++) {
        const pc = pcs[(i + inv) % pcs.length]!;
        let key = keyRoot + pc + 12 * oct;
        while (key <= prev) key += 12;
        notes.push(key);
        prev = key;
      }
      const mid = (notes[0]! + notes[notes.length - 1]!) / 2;
      const score = Math.abs(mid - center) + (notes[notes.length - 1]! - notes[0]!) * 0.05;
      if (score < bestScore) {
        bestScore = score;
        best = notes;
      }
    }
  }
  return best;
}

/** Tecla de bajo para una nota de la escala: en 27..38, como el 808 de la plantilla. */
function bassKey(keyRoot: number, pc: number): number {
  const key = 24 + ((((keyRoot + pc) % 12) + 12) % 12);
  return key < 27 ? key + 12 : key;
}

/** Lleva una nota al rango por octavas (sin salirse de la escala, al contrario que recortar). */
function foldOctave(key: number, lo: number, hi: number): number {
  let k = key;
  while (k > hi) k -= 12;
  while (k < lo) k += 12;
  return k;
}

/** Nota de la escala más cercana a `key` (MIDI), para no salirse nunca. */
function snapToScale(key: number, keyRoot: number, scale: readonly number[]): number {
  for (let d = 0; d <= 6; d++) {
    for (const k of [key - d, key + d]) {
      const rel = (((k - keyRoot) % 12) + 12) % 12;
      if (scale.includes(rel)) return k;
    }
  }
  return key;
}

// ── Batería ───────────────────────────────────────────────────────────────────

/** Mezcla las probabilidades del género con las del perfil, sin perder los anclajes. */
function blendLane(genre: StepProb[], learned: number[] | null, influence: number): StepProb[] {
  if (!learned || influence <= 0) return genre;
  return genre.map((s, i) => {
    const l = learned[i] ?? 0;
    // Un anclaje del género (p=1) se queda: el dembow no deja de tener su bombo
    // en el 1 por mucho que la referencia lo esconda.
    const p = s.p >= 1 ? 1 : clamp((1 - influence) * s.p + influence * (l > 0.18 ? l : 0), 0, 1);
    const vel = s.vel > 0 ? s.vel : 0.72;
    return { p, vel };
  });
}

/** Un compás de 16 pasos sorteado: velocidad por paso (0 = silencio). */
function rollBar(lane: StepProb[], rng: Rng, densityBoost: number): number[] {
  return lane.map((s) => {
    const p = s.p >= 1 ? 1 : clamp(s.p * (0.6 + densityBoost * 0.8), 0, 1);
    return rng.chance(p) ? s.vel : 0;
  });
}

function drumGrooves(
  preset: GenrePreset,
  hint: StyleHint | null,
  influence: number,
  complexity: number,
  rng: Rng,
): Record<DrumLaneId, DrumGroove> {
  const lanes = presetDrumLanes(preset);
  const learned: Record<DrumLaneId, number[] | null> = {
    kick: hint?.lanes?.low ?? null,
    snare: hint?.lanes?.mid ?? null,
    hats: hint?.lanes?.high ?? null,
    perc: null,
  };
  const out = {} as Record<DrumLaneId, DrumGroove>;
  let kickAnchors: boolean[] = new Array(16).fill(false);
  for (const id of ['kick', 'snare', 'hats', 'perc'] as const) {
    const r = rng.fork(`drum-${id}`);
    if (lanes[id].variants.length === 0) {
      out[id] = { main: new Array(16).fill(0), fill: new Array(16).fill(0) };
      continue;
    }
    const variant = r.pick(lanes[id].variants);
    const blended = blendLane(variant, learned[id], influence);
    if (id === 'kick') kickAnchors = blended.map((s) => s.p >= 1);
    const main = rollBar(blended, r, complexity);
    // El relleno parte de OTRA variante del género: el cambio se nota pero no desentona.
    const other = lanes[id].variants[(lanes[id].variants.indexOf(variant) + 1) % lanes[id].variants.length]!;
    const fill = rollBar(blendLane(other, learned[id], influence), r, Math.min(1, complexity + 0.3));
    // El 1 del compás siempre lleva bombo: sin él no hay groove que valga.
    if (id === 'kick') {
      main[0] = Math.max(main[0]!, 0.95);
      fill[0] = Math.max(fill[0]!, 0.95);
    }
    out[id] = { main, fill };
  }
  // Bombo y caja no se pisan en el mismo paso, salvo donde el bombo es un
  // anclaje del género (el cuatro en el suelo lleva bombo Y palmas en el 2 y el 4).
  for (const g of ['main', 'fill'] as const) {
    const k = out.kick[g];
    const s = out.snare[g];
    for (let i = 1; i < 16; i++) if (s[i]! >= 0.8 && k[i]! > 0 && !kickAnchors[i]) k[i] = 0;
  }
  return out;
}

function stepsToNotes(steps: number[], bar: number, key: number, rng: Rng, len = STEP * 0.9): PlanNote[] {
  const notes: PlanNote[] = [];
  steps.forEach((vel, i) => {
    if (vel <= 0) return;
    notes.push({
      start: bar * BEATS_PER_BAR + i * STEP,
      duration: len,
      key,
      velocity: round3(clamp(vel * rng.range(0.9, 1.04), 0.08, 1)),
    });
  });
  return notes;
}

/** Redoble de hats (1/32 o tresillo) sobre un tiempo del compás. */
function hatRoll(bar: number, beat: number, key: number, rng: Rng): PlanNote[] {
  const triplet = rng.chance(0.4);
  const count = triplet ? 6 : rng.pick([4, 8]);
  const span = triplet ? 1 : rng.pick([0.5, 1]);
  const notes: PlanNote[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / count;
    notes.push({
      start: bar * BEATS_PER_BAR + beat + span * t,
      duration: (span / count) * 0.9,
      key,
      velocity: round3(clamp(0.45 + 0.45 * t, 0.1, 1)),
    });
  }
  return notes;
}

// ── Motor de patrones (techno y rave) ────────────────────────────────────────────────────

interface Ctx {
  preset: GenrePreset;
  rng: Rng;
  keyRoot: number;
  scale: number[];
  progression: number[];
  grooves: Record<DrumLaneId, DrumGroove>;
  complexity: number;
  motif: { start: number; duration: number; degree: number; velocity: number }[];
  motifBars: number;
}

function chordAt(ctx: Ctx, absBar: number): number {
  return ctx.progression[absBar % ctx.progression.length]!;
}

function drumPart(
  ctx: Ctx,
  lane: DrumLaneId,
  kind: SectionKind,
  bars: number,
  sectionStartBar: number,
): PlanNote[] {
  const density = densityOf(kind);
  const level = lane === 'hats' ? density.hats : density.drums;
  if (level <= 0) return [];
  const { preset } = ctx;
  const key = preset.drums.keys[lane];
  const groove = ctx.grooves[lane];
  const rng = ctx.rng.fork(`${lane}-${kind}-${bars}-${sectionStartBar}`);
  const notes: PlanNote[] = [];
  for (let b = 0; b < bars; b++) {
    const last = b === bars - 1;
    const phraseEnd = b % 4 === 3;
    let steps = [...(phraseEnd && isFull(kind) ? groove.fill : groove.main)];

    if (kind === 'build') {
      // La subida quita el bombo en su último compás y deja que la caja redoble.
      if (lane === 'kick' && (last || b >= bars - Math.ceil(bars / 2))) steps = steps.map((v, i) => (i === 0 && !last ? v : 0));
      if (lane === 'perc') steps = steps.map(() => 0);
    } else if (kind === 'break' || kind === 'outro') {
      // A media asta: bombo solo en los tiempos fuertes, sin percusión.
      if (lane === 'kick') steps = steps.map((v, i) => (i === 0 || (i === 8 && rng.chance(0.5)) ? v : 0));
      if (lane === 'perc') steps = steps.map((v) => (rng.chance(0.35) ? v : 0));
      if (lane === 'snare' && kind === 'outro' && b >= bars - 1) steps = steps.map(() => 0);
    } else if (kind === 'intro') {
      if (lane !== 'hats') steps = steps.map(() => 0);
    } else if (kind === 'verse' && last && lane === 'kick') {
      // El corte antes del hook: el bombo se calla en la segunda mitad del compás.
      steps = steps.map((v, i) => (i < 8 ? v : 0));
    }

    if (lane === 'hats' && density.doubleHats) {
      // Hats al doble en la subida: todas las semicorcheas, con acento en negras.
      steps = steps.map((_, i) => (i % 4 === 0 ? 0.85 : i % 2 === 0 ? 0.62 : 0.45));
    }
    if (lane === 'hats' && kind === 'intro') steps = steps.map((v) => v * 0.7);

    notes.push(...stepsToNotes(steps, b, key, rng, lane === 'kick' ? STEP * 1.6 : STEP * 0.9));

    // Redobles de hats (trap) en los drops.
    if (lane === 'hats' && isFull(kind) && !(kind === 'verse' && last) && rng.chance(preset.drums.hatRolls * (0.5 + ctx.complexity))) {
      const beat = rng.pick([1, 3, 3.5]);
      const at = b * BEATS_PER_BAR + beat;
      // El redoble sustituye a lo que hubiera en ese tramo.
      for (let i = notes.length - 1; i >= 0; i--) {
        const n = notes[i]!;
        if (n.start >= at && n.start < at + 1) notes.splice(i, 1);
      }
      notes.push(...hatRoll(b, beat, key, rng).filter((n) => n.start < (b + 1) * BEATS_PER_BAR));
    }
    // La entrada del hook se marca: hat abierto en el 1 de su primer compás.
    if (lane === 'hats' && kind === 'hook' && b === 0 && preset.drums.keys.openhat !== undefined) {
      notes.push({ start: 0, duration: 0.9, key: preset.drums.keys.openhat, velocity: 0.75 });
    }
    // Hat abierto a contratiempo.
    if (lane === 'hats' && preset.drums.keys.openhat !== undefined && (isFull(kind) || kind === 'break')) {
      if (rng.chance(preset.drums.openHats)) {
        const at = b * BEATS_PER_BAR + rng.pick(preset.drums.openHats > 0.5 ? [0.5, 1.5, 2.5, 3.5] : [1.5, 3.5]);
        if (preset.drums.openHats > 0.5) {
          for (const off of [0.5, 1.5, 2.5, 3.5]) {
            notes.push({ start: b * BEATS_PER_BAR + off, duration: 0.4, key: preset.drums.keys.openhat, velocity: 0.62 });
          }
        } else {
          notes.push({ start: at, duration: 0.45, key: preset.drums.keys.openhat, velocity: 0.6 });
        }
      }
    }
    // Redoble de caja al cerrar la subida (anuncia el drop).
    if (lane === 'snare' && density.roll && last) {
      for (let i = notes.length - 1; i >= 0; i--) if (notes[i]!.start >= b * BEATS_PER_BAR) notes.splice(i, 1);
      for (let i = 0; i < 16; i++) {
        const t = i / 15;
        notes.push({ start: b * BEATS_PER_BAR + i * STEP, duration: STEP * 0.8, key, velocity: round3(0.35 + 0.6 * t) });
      }
    }
  }
  return notes.sort((a, b) => a.start - b.start || a.key - b.key);
}

/** El último hook de las secciones, o undefined (las formas de club no tienen). */
function lastHookOf(sections: readonly Section[]): Section | undefined {
  for (let i = sections.length - 1; i >= 0; i--) if (sections[i]!.kind === 'hook') return sections[i];
  return undefined;
}

/** Dobla cada nota una octava abajo, más suave (si no baja del registro útil, C3). */
function withOctaveBelow(notes: PlanNote[]): PlanNote[] {
  const doubled = notes.filter((n) => n.key - 12 >= 48).map((n) => ({ ...n, key: n.key - 12, velocity: round3(n.velocity * 0.6) }));
  return [...notes, ...doubled].sort((a, b) => a.start - b.start || a.key - b.key);
}

/** Las opciones de sonido de una parte; la melodía no repite el timbre de los acordes. */
function timbreChoices(choices: SoundChoice[], role: ComposerRole, preset: GenrePreset, chordsTimbre: string | undefined): SoundChoice[] {
  if (role !== 'melody' || !chordsTimbre) return choices;
  const other = choices.filter((c) => {
    const id = c.preset ?? (c.instrument ? factoryInstrument(c.instrument)?.[0]?.id : undefined);
    return id !== chordsTimbre;
  });
  return other.length > 0 ? other : choices;
}

/**
 * Microtiming fijo por pieza (boom bap): el bombo un poco tarde, la caja un
 * poco adelantada, los hats bastante tarde, y el MISMO desfase en cada compás
 * —así suena una MPC tocada, no un humanizado al azar (Linn, Bonedo, Hein).
 *
 * El motor solo aplica el swing a las notas que caen en la rejilla, y estas
 * dejan de caer en ella al moverlas; por eso se les aplica aquí el swing del
 * beat antes del desfase, con la misma cuenta que `swungStart` del compilador.
 */
function applyFeel(notes: PlanNote[], ms: number, bpm: number, swing: number): void {
  const shift = (ms / 1000) * (bpm / 60);
  for (const n of notes) {
    const step = Math.round(n.start / STEP);
    let start = n.start;
    if (swing > 0 && Math.abs(start - step * STEP) < 1e-4 && step % 2 === 1) start += swing * (STEP / 2);
    n.start = round3(Math.max(0, start + shift));
  }
}

function bassPart(ctx: Ctx, kind: SectionKind, bars: number, sectionStartBar: number): PlanNote[] {
  const density = densityOf(kind);
  if (density.bass <= 0) return [];
  const { preset, keyRoot, scale } = ctx;
  const rng = ctx.rng.fork(`bass-${kind}-${bars}-${sectionStartBar}`);
  const style = preset.bass.style;
  const notes: PlanNote[] = [];
  const activeBars = density.bass < 1 ? Math.max(1, Math.round(bars * density.bass)) : bars;
  for (let b = 0; b < activeBars; b++) {
    const degree = chordAt(ctx, sectionStartBar + b);
    const root = bassKey(keyRoot, degreePc(scale, degree));
    const barStart = b * BEATS_PER_BAR;
    if (style === 'offbeat') {
      for (const step of [2, 6, 10, 14]) {
        notes.push({
          start: barStart + step * STEP,
          duration: round3(STEP * rng.range(1.2, 1.6)),
          key: rng.chance(0.15 + ctx.complexity * 0.2) ? root + 12 : root,
          velocity: round3(rng.range(0.75, 0.92)),
        });
      }
    } else {
      // rolling: todas las semicorcheas menos las del bombo.
      for (let step = 0; step < 16; step++) {
        if (step % 4 === 0) continue;
        notes.push({
          start: barStart + step * STEP,
          duration: STEP * 0.8,
          key: step % 4 === 3 && rng.chance(0.3) ? root + 12 : root,
          velocity: round3(step % 4 === 2 ? 0.9 : 0.72),
        });
      }
    }
  }
  return notes;
}

function chordPart(ctx: Ctx, kind: SectionKind, bars: number, sectionStartBar: number): PlanNote[] {
  const density = densityOf(kind);
  if (density.melody <= 0) return [];
  const { preset, keyRoot, scale } = ctx;
  const rng = ctx.rng.fork(`chords-${kind}-${bars}-${sectionStartBar}`);
  const center = 12 * preset.chords.octave + 7; // ~G de esa octava (C5 = 60)
  const notes: PlanNote[] = [];
  let prevCenter = center;
  const sevenths = rng.chance(preset.chords.sevenths);
  for (let b = 0; b < bars; b++) {
    const degree = chordAt(ctx, sectionStartBar + b);
    const pcs = chordTones(scale, degree, sevenths);
    const voiced = voiceChord(pcs, keyRoot, (prevCenter * 2 + center) / 3);
    prevCenter = (voiced[0]! + voiced[voiced.length - 1]!) / 2;
    const barStart = b * BEATS_PER_BAR;
    const hits: { at: number; len: number; vel: number }[] = [];
    if (preset.chords.style === 'pad') {
      hits.push({ at: 0, len: BEATS_PER_BAR * 0.98, vel: 0.7 });
    } else {
      const offs = [0.5, 1.5, 2.5, 3.5].filter((_, i) => i === 0 || rng.chance(0.55 + ctx.complexity * 0.3));
      for (const at of offs) hits.push({ at, len: 0.3, vel: 0.72 });
    }
    // En la intro y el puente los acordes van más suaves.
    const soft = kind === 'intro' || kind === 'break' ? 0.82 : 1;
    for (const h of hits) {
      for (const key of voiced) {
        notes.push({
          start: barStart + h.at,
          duration: round3(h.len),
          key,
          velocity: round3(clamp(h.vel * soft * rng.range(0.94, 1.03), 0.1, 1)),
        });
      }
    }
  }
  return notes;
}

/** El riff: ritmo y grados relativos al acorde, compuesto una vez por beat. Dos o tres alturas, en semicorcheas sueltas: hipnótico. */
function buildRiff(preset: GenrePreset, rng: Rng, complexity: number): { notes: Ctx['motif']; bars: number } {
  const perBar = clamp(Math.round(preset.melody.density * (0.6 + complexity * 0.8)), 2, 12);
  const pool = rng.pick([[0, 0, 7], [0, 1, 0], [0, 7, 6], [0, 2, 4]]);
  const slots = Array.from({ length: 16 }, (_, i) => i).filter((i) => rng.chance((perBar / 16) * (i % 2 === 0 ? 1.3 : 0.7)));
  if (!slots.includes(0)) slots.unshift(0);
  const notes = slots.map((s) => ({ start: s * STEP, duration: STEP * rng.pick([0.9, 1.8]), degree: rng.pick(pool), velocity: s % 4 === 0 ? 0.84 : 0.7 }));
  return { notes, bars: 1 };
}

function melodyPart(ctx: Ctx, kind: SectionKind, bars: number, sectionStartBar: number): PlanNote[] {
  const density = densityOf(kind);
  // En el puente la melodía calla a ratos: deja respirar.
  if (density.melody < 0.8) return [];
  const { preset, keyRoot, scale } = ctx;
  const rng = ctx.rng.fork(`melody-${kind}-${bars}-${sectionStartBar}`);
  // Convención FL de la casa: octava 5 = C5 = 60.
  const base = 12 * preset.melody.octave;
  const notes: PlanNote[] = [];
  for (let b = 0; b < bars; b += ctx.motifBars) {
    const answer = (b / ctx.motifBars) % 4 === 3 || (ctx.motifBars === 2 && (b / 2) % 2 === 1);
    for (const m of ctx.motif) {
      const absBar = Math.floor(m.start / BEATS_PER_BAR) + b;
      if (absBar >= bars) continue;
      const chordDeg = chordAt(ctx, sectionStartBar + absBar);
      let deg = m.degree + chordDeg;
      // La respuesta: misma rítmica, otra altura, y la última nota a la tónica.
      if (answer) deg += rng.pick([-1, 1, 2]);
      const isLast = answer && m === ctx.motif[ctx.motif.length - 1];
      if (isLast) deg = Math.round(deg / scale.length) * scale.length;
      const key = snapToScale(keyRoot + base + degreePc(scale, deg), keyRoot, scale);
      notes.push({
        start: b * BEATS_PER_BAR + m.start,
        duration: m.duration,
        key: foldOctave(key, 48, 96),
        velocity: round3(clamp(m.velocity * (kind === 'intro' ? 0.85 : 1), 0.1, 1)),
      });
    }
  }
  // En la intro, solo la primera mitad: presenta y deja hueco.
  return kind === 'intro' ? notes.filter((n) => n.start < Math.max(BEATS_PER_BAR, (bars * BEATS_PER_BAR) / 2) || rng.chance(0.5)) : notes;
}

/** Tecla del barrido y del impacto en el sampler de FX. */
export const FX_RISER_KEY = 60;
export const FX_IMPACT_KEY = 62;

/**
 * FX con samples de fábrica: el barrido arranca para TERMINAR justo donde cae
 * el drop (mide lo que mide el archivo, así que se calcula con el tempo), y
 * el impacto cae en el primer tiempo del drop. Nada en intro ni puente.
 */
function fxSamplePart(kind: SectionKind, bars: number, bpm: number, riserId: string, hookImpact: boolean): PlanNote[] {
  if (kind === 'build') {
    const sec = factorySound(riserId)?.durationSec ?? 3.4;
    const len = Math.min(bars * BEATS_PER_BAR, Math.ceil(((sec * bpm) / 60) * 4) / 4);
    return [{ start: bars * BEATS_PER_BAR - len, duration: len, key: FX_RISER_KEY, velocity: 0.75 }];
  }
  // Con `hookImpact`, el verso (y el breakdown) acaba con el barrido que entra al hook.
  if (hookImpact && (kind === 'verse' || kind === 'break')) {
    const sec = factorySound(riserId)?.durationSec ?? 3.4;
    const len = Math.min(BEATS_PER_BAR * 2, Math.ceil(((sec * bpm) / 60) * 4) / 4);
    return [{ start: bars * BEATS_PER_BAR - len, duration: len, key: FX_RISER_KEY, velocity: 0.6 }];
  }
  if (kind === 'drop' || (hookImpact && kind === 'hook')) return [{ start: 0, duration: BEATS_PER_BAR, key: FX_IMPACT_KEY, velocity: 0.8 }];
  return [];
}

function fxPart(kind: SectionKind, bars: number, keyRoot: number): PlanNote[] {
  // Riser en la subida (los dos últimos compases) y un barrido al arrancar la intro.
  const key = 60 + keyRoot;
  if (kind === 'build') {
    const len = Math.min(bars, 2) * BEATS_PER_BAR;
    return [{ start: bars * BEATS_PER_BAR - len, duration: len, key, velocity: 0.8 }];
  }
  if (kind === 'intro') return [{ start: 0, duration: Math.min(bars, 2) * BEATS_PER_BAR, key, velocity: 0.6 }];
  return [];
}

function fxNotes({ fxKit }: GenrePreset, { kind, bars }: Section, bpm: number, keyRoot: number): PlanNote[] {
  return fxKit ? fxSamplePart(kind, bars, bpm, fxKit.riser, fxKit.hookImpact ?? false) : fxPart(kind, bars, keyRoot);
}

// ── Qué patrón toca cada sección ─────────────────────────────────────────────

/**
 * Los dos drops (o las dos subidas) comparten patrón si miden lo mismo, como
 * en un arreglo hecho a mano. Cada verso se compone aparte (otros redobles,
 * otros remates): copiar el primero en el segundo sonaba a bucle. Los hooks sí
 * se repiten iguales, salvo el último de una forma de rap: la melodía se dobla
 * una octava abajo (más cuerpo), para que el cierre no sea copia del resto.
 */
function patternOf(s: Section, role: ComposerRole, sections: readonly Section[]): { pid: string; at: number } {
  if (s.kind === 'verse') return { pid: `${s.kind}-${s.bars}-${s.startBar}`, at: s.startBar };
  const final = role === 'melody' && s.kind === 'hook' && s === lastHookOf(sections);
  return { pid: final ? `${s.kind}-${s.bars}-final` : `${s.kind}-${s.bars}`, at: 0 };
}

/** Quien escribe las notas de cada parte en cada sección. */
interface Score {
  write(role: Exclude<ComposerRole, 'fx'>, s: Section, at: number, pid: string): PlanNote[];
  idea?: string;
}

/** El corte antes del hook, igual que el bombo: el bajo se calla en la segunda mitad del último compás del verso. */
function cutBeforeHook(notes: PlanNote[], bars: number): PlanNote[] {
  const cut = (bars - 1) * BEATS_PER_BAR + 2;
  return notes.filter((n) => n.start < cut).map((n) => (n.start + n.duration > cut ? { ...n, duration: round3(cut - n.start) } : n));
}

/** El motor de patrones: techno y rave. */
function patternScore(ctx: Ctx): Score {
  return {
    write: (role, s, at, pid) => {
      if (role === 'bass') {
        const notes = bassPart(ctx, s.kind, s.bars, at);
        return s.kind === 'verse' ? cutBeforeHook(notes, s.bars) : notes;
      }
      if (role === 'chords') return chordPart(ctx, s.kind, s.bars, at);
      if (role !== 'melody') return drumPart(ctx, role, s.kind, s.bars, at);
      const notes = melodyPart(ctx, s.kind, s.bars, at);
      return pid.endsWith('-final') ? withOctaveBelow(notes) : notes;
    },
  };
}

interface CraftCtx {
  preset: GenrePreset;
  craft: GenreCraft;
  rng: Rng;
  keyRoot: number;
  scale: readonly number[];
  harmony: Harmony;
  grooves: Record<DrumLaneId, DrumGroove>;
  complexity: number;
  register: number;
  bpm: number;
  swing: number;
  sections: readonly Section[];
}

/** Un bucle del género que suene entero en la escala que salió, inclinado por el carácter. */
function pickLoop(preset: GenrePreset, scale: readonly number[], mood: ComposerMood, rng: Rng): number[] {
  const fits = preset.progressions.filter((p) => loopFits(scale, p));
  const loops = fits.length > 0 ? fits : preset.progressions;
  return rng.weighted(loops, loops.map((l) => moodLoopWeight(mood, l)));
}

/** El motor con oficio: las partes se escriben escuchándose. */
function craftScore(ctx: CraftCtx, given: Given | null): Score {
  const { preset, craft, rng, keyRoot, scale, harmony, grooves, complexity } = ctx;
  const drums: DrumSpec = { preset, craft, grooves, complexity, beat: rng.fork('frases-bateria') };
  const lanePattern = (lane: DrumLaneId, s: Section, pid: string): PlanNote[] => {
    const next = ctx.sections[ctx.sections.indexOf(s) + 1];
    return drumsForSection(drums, lane, s.kind, s.bars, rng.fork(`${lane}-${pid}`), next !== undefined && isFull(next.kind));
  };
  /** Las notas ya escritas de una parte que se queda (al rehacer otra). */
  const kept = (role: ComposerRole, pid: string): PlanNote[] | undefined =>
    given?.redo === role ? undefined : given?.parts.find((p) => p.role === role)?.patterns.find((p) => p.id === pid)?.notes;
  // El bombo que de verdad suena: el del plan si ya estaba escrito.
  const kickPart = given?.redo === 'kick' ? undefined : given?.parts.find((p) => p.role === 'kick');
  const kicksOf = (s: Section, pid: string): ((bar: number) => number[]) => {
    const notes = kickPart ? (kickPart.patterns.find((p) => p.id === pid)?.notes ?? []) : lanePattern('kick', s, pid);
    return (bar) => {
      const steps = notes.map((n) => Math.round(n.start / STEP)).filter((i) => Math.floor(i / 16) === bar).map((i) => i % 16);
      // Sin bombo en la sección (la intro), la línea es la del groove.
      const own = steps.length > 0 ? steps : grooves.kick.main.flatMap((v, i) => (v > 0 ? [i] : []));
      return [...new Set(own)].sort((a, b) => a - b);
    };
  };

  const [lo, hi] = preset.melody.range ?? [60, 81];
  const spec: PhraseSpec = { harmony, scale, keyRoot, range: [lo, hi], craft: craft.melody, complexity, register: ctx.register };
  // Sin sonidos de melodía (trap sin melodía) no hay frase que escribir.
  const phrase: Phrase | null = preset.sounds.melody.length > 0 ? writePhrase(spec, rng.fork('frase')) : null;

  /**
   * Rehacer el bombo oye al bajo: donde una nota del bajo caía con el bombo
   * viejo tiene que seguir habiendo bombo. Los golpes nuevos entran donde no se
   * amontonan con esos.
   */
  const kickUnderBass = (notes: PlanNote[], pid: string): PlanNote[] => {
    const old = (role: ComposerRole) => given?.parts.find((p) => p.role === role)?.patterns.find((p) => p.id === pid)?.notes ?? [];
    const step = (n: PlanNote) => Math.round(n.start / STEP);
    const oldKicks = new Set(old('kick').map(step));
    const anchors = new Set(old('bass').filter((n) => !n.slide).map(step).filter((i) => oldKicks.has(i)));
    if (anchors.size === 0) return notes;
    const free = notes.filter((n) => anchors.has(step(n)) || step(n) % 16 === 0 || ![-1, 1].some((d) => anchors.has(step(n) + d)));
    const have = new Set(free.map(step));
    const missing = [...anchors].filter((i) => !have.has(i)).map((i) => ({ start: i * STEP, duration: round3(STEP * 1.6), key: preset.drums.keys.kick, velocity: 0.82 }));
    return [...free, ...missing];
  };

  const harmonyOf = (s: Section): Harmony => sectionHarmony(harmony, scale, s.kind, s.bars);

  const writeBass = (s: Section, pid: string): PlanNote[] => {
    // La intro de un género con `inIntro` lleva el bajo (entero, o su fracción final si es un número).
    const { inIntro } = preset.bass;
    const intro = s.kind === 'intro' ? (inIntro === true ? 1 : typeof inIntro === 'number' ? clamp(inIntro, 0, 1) : 0) : null;
    const level = intro ?? densityOf(s.kind).bass;
    if (level <= 0) return [];
    const active = level < 1 ? Math.max(1, Math.round(s.bars * level)) : s.bars;
    // En la intro el bajo ocupa los ÚLTIMOS compases: entra y empuja al hook.
    const first = intro !== null ? s.bars - active : 0;
    const notes = bassForBars({ preset, craft, harmony: harmonyOf(s), scale: harmonyScale(scale), keyRoot, line: rng.fork('linea-bajo'), complexity, kicks: kicksOf(s, pid) }, first, active);
    // La última palabra del tema: la tónica, sola.
    if (s.kind === 'outro' && active < s.bars) {
      const len = preset.bass.style === '808' ? 3.5 : preset.bass.style === 'walk' ? 2 : (preset.bass.maxLen ?? 0.75);
      const at = chordAtBeat(harmonyOf(s), (s.bars - 1) * BEATS_PER_BAR);
      notes.push({ start: (s.bars - 1) * BEATS_PER_BAR, duration: len, key: low(keyRoot, at.tones[0]!, preset.bass.lowKey ?? 27), velocity: 0.85 });
    }
    return s.kind === 'verse' ? cutBeforeHook(notes, s.bars) : notes;
  };

  const comping = rng.fork('acompanamiento');
  // Los tres compases de un acompañamiento con la vuelta de otro.
  const main: [string, string] = [comping.pick(craft.comps)[0], comping.pick(craft.comps)[1]];
  const verses = [...craft.verseComps];
  const firstVerse = comping.int(0, verses.length - 1);
  /** El acompañamiento de la sección, un compás de 16 pasos por compás. */
  const cellsOf = (s: Section, at: number): string[][] => {
    const verseIndex = s.kind === 'verse' ? ctx.sections.filter((x) => x.kind === 'verse' && x.startBar < at).length : 0;
    const comp =
      s.kind === 'verse' ? verses[(firstVerse + verseIndex) % verses.length]!
        : s.kind === 'intro' || s.kind === 'outro' ? verses[firstVerse]!
          : s.kind === 'break' ? (['X---------------', 'X-------X-------'] as [string, string])
            : main;
    return compCells(harmonyOf(s), comp, s);
  };

  /**
   * El bajo y los acordes de una sección, ya de acuerdo. Un acorde adelantado
   * (`P`) entra con el bajo todavía en el compás viejo, y si el bajo ataca ahí
   * con una nota de paso, la raíz nueva queda a una novena menor: suena a
   * error. El bajo se adelanta con el acorde; si no puede (su nota ya venía
   * sonando, o está escrita y no se toca), el que no se adelanta es el acorde.
   */
  const together = (s: Section, at: number, pid: string): { bass: PlanNote[]; cells: string[][] } => {
    const h = harmonyOf(s);
    const cells = cellsOf(s, at);
    const fixedBass = kept('bass', pid);
    const bass = fixedBass ?? writeBass(s, pid);
    const fixedChords = kept('chords', pid);
    const lo = preset.bass.lowKey ?? 27;
    const rub = (bassKey: number, pcs: readonly number[]) => pcs.some((pc) => mod12(pc - bassKey) === 1);
    const pcsOf = (c: PlanChord) => c.tones.map((t) => t + keyRoot);
    // Rehacer el bajo: los acordes que mandan son los que ya hay.
    if (fixedChords && !fixedBass) {
      for (const n of bass) {
        const struck = fixedChords.filter((c) => Math.abs(c.start - n.start) < 0.03).map((c) => c.key);
        if (n.slide || !rub(n.key, struck)) continue;
        const roots = [chordAtBeat(h, (Math.floor(n.start / 4) + 1) * 4), chordAtBeat(h, n.start)].map((c) => low(keyRoot, c.tones[0]!, lo));
        n.key = roots.find((k) => !rub(k, struck)) ?? n.key;
      }
      return { bass, cells };
    }
    cells.forEach((cell, b) => cell.forEach((c, i) => {
      if (c === '.' || c === '-') return;
      const t = b * BEATS_PER_BAR + i * STEP;
      const now = chordAtBeat(h, t);
      const chord = c === 'P' ? chordAtBeat(h, (b + 1) * BEATS_PER_BAR) : now;
      const hit = bass.find((n) => Math.abs(n.start - t) < 0.03);
      if (hit && !fixedBass && !hit.slide && rub(hit.key, pcsOf(chord))) hit.key = low(keyRoot, chord.tones[0]!, lo);
      const sounding = hit ?? bass.find((n) => n.start < t && n.start + n.duration > t + 0.06);
      if (c === 'P' && sounding && rub(sounding.key, pcsOf(chord))) cell[i] = 'X';
      // Con un bajo que no se toca, el acorde que rozaría su nota de paso se queda sonando desde antes.
      if (fixedBass && cell[i] !== 'P' && hit && rub(hit.key, pcsOf(now))) cell[i] = '-';
    }));
    return { bass, cells };
  };

  const chords = (s: Section, at: number, pid: string): PlanNote[] => {
    if (densityOf(s.kind).melody <= 0) return [];
    const h = harmonyOf(s);
    return compChords(h, voicedLoop(h, keyRoot, preset.chords.center ?? 60), together(s, at, pid).cells, s, rng.fork(`acordes-${pid}`));
  };

  const melody = (s: Section, pid: string): PlanNote[] => {
    if (!phrase) return [];
    const notes = melodyForSection(phrase, { ...spec, harmony: harmonyOf(s) }, s.kind, s.bars, rng.fork(`melodia-${pid}`))
      .map((n) => ({ start: round3(n.at * STEP), duration: round3(n.len * STEP), key: n.key, velocity: round3(n.velocity) }));
    return pid.endsWith('-final') ? withOctaveBelow(notes) : notes;
  };

  return {
    ...(phrase ? { idea: describePhrase(phrase, craft.melody.kind, keyRoot) } : null),
    write: (role, s, at, pid) => {
      if (role === 'bass') return preset.sounds.chords.length > 0 ? together(s, at, pid).bass : writeBass(s, pid);
      if (role === 'chords') return chords(s, at, pid);
      if (role === 'melody') return melody(s, pid);
      const lane = lanePattern(role, s, pid);
      const notes = role === 'kick' && given?.redo === 'kick' && isFull(s.kind) ? kickUnderBass(lane, pid) : lane;
      const feel = preset.drums.feelMs?.[role];
      if (feel) applyFeel(notes, feel, ctx.bpm, ctx.swing);
      return notes.sort((a, b) => a.start - b.start || a.key - b.key);
    },
  };
}

/** La armonía de un plan, venga de donde venga (sin `harmony`, un acorde por compás según `progression`). */
export function planHarmony(plan: Pick<BeatPlan, 'harmony' | 'progression' | 'scaleName'>): Harmony {
  const scale = SCALES[plan.scaleName]!;
  return {
    bars: plan.progression.length,
    chords: plan.harmony ?? plan.progression.map((degree, bar) => ({ bar, beat: 0, degree, tones: chordTones(scale, degree, false) })),
  };
}

/** Los voicings del bucle, cada uno conducido desde el anterior (y el primero, desde el último: el bucle también enlaza). */
function voicedLoop(harmony: Harmony, keyRoot: number, center: number): Map<PlanChord, number[]> {
  const out = new Map<PlanChord, number[]>();
  let prev: number[] | null = null;
  for (let pass = 0; pass < 2; pass++) {
    for (const c of harmony.chords) {
      prev = voiceLead(prev, c.tones, keyRoot, center);
      out.set(c, prev);
    }
  }
  return out;
}

/** Los compases de un acompañamiento de `craft.ts` (ver ahí la notación) a lo largo de una sección. */
function compCells(harmony: Harmony, comp: readonly [string, string], s: Section): string[][] {
  return Array.from({ length: s.bars }, (_, b) => {
    // El Final termina con el acorde sonando.
    if (s.kind === 'outro' && b === s.bars - 1) return [...'X---------------'];
    let cell = [...(b % 4 === 3 ? comp[1] : comp[0])];
    // Donde el acorde cambia a mitad de compás hay que tocarlo, aunque el patrón lo mantuviera.
    if (chordAtBeat(harmony, b * 4 + 2) !== chordAtBeat(harmony, b * 4) && (cell[8] === '-' || cell[8] === '.')) {
      cell[8] = 'X';
      if (cell[9] === '.') cell[9] = '-';
    }
    // La última nota de la sección no se adelanta a un acorde que ya no es suyo.
    if (b === s.bars - 1) cell = cell.map((c) => (c === 'P' ? 'X' : c));
    return cell;
  });
}

/** Toca los compases de `compCells` con las voces ya conducidas. */
function compChords(harmony: Harmony, voicings: Map<PlanChord, number[]>, cells: readonly string[][], s: Section, rng: Rng): PlanNote[] {
  const notes: PlanNote[] = [];
  const soft = s.kind === 'intro' || s.kind === 'break' || s.kind === 'outro' ? 0.82 : s.kind === 'verse' ? 0.92 : 1;
  for (const [b, cell] of cells.entries()) {
    cell.forEach((c, i) => {
      if (c === '.' || c === '-') return;
      let len = 1;
      while (cell[i + len] === '-') len++;
      const chord = chordAtBeat(harmony, c === 'P' ? (b + 1) * 4 : b * 4 + i * STEP);
      const v = voicings.get(chord)!;
      const keys = c === 'a' ? v.slice(-2) : c === 'b' ? v.slice(0, 1) : v;
      const accent = i === 0 ? 0.77 : i % 4 === 0 ? 0.73 : 0.69;
      const touch = rng.range(0.95, 1.03);
      for (const key of keys) {
        notes.push({
          start: b * BEATS_PER_BAR + i * STEP,
          duration: round3(Math.max(0.3, len * STEP * 0.96)),
          key,
          velocity: round3(clamp(accent * (c === 'a' ? 0.88 : 1) * soft * touch, 0.1, 1)),
        });
      }
    });
  }
  return notes;
}

// ── Sonidos ───────────────────────────────────────────────────────────────────

/**
 * El sonido de una parte: el preset del género, movido por el perfil (brillo,
 * suciedad) y por la semilla. Eso es lo que hace que cada beat estrene sonido
 * sin salirse del carácter: las macros y perillas se mueven dentro de rangos
 * seguros, nunca a un extremo que rompa el preset.
 */
function resolveSound(
  choice: SoundChoice,
  role: ComposerRole,
  preset: GenrePreset,
  hint: StyleHint | null,
  variation: number,
  rng: Rng,
): ResolvedSound {
  const params: Record<string, number> = { ...(choice.params ?? {}) };
  const jitter = (base: number, spread: number, lo: number, hi: number): number =>
    round3(clamp(base + (rng.next() * 2 - 1) * spread * variation, lo, hi));
  const bright = hint ? hint.brightness - 0.5 : 0;
  const grit = hint ? hint.grit - 0.5 : 0;

  if (choice.kind === 'drums') {
    Object.assign(params, preset.kit);
    params['tone'] = jitter(clamp((preset.kit['tone'] ?? 0.5) + bright * 0.4, 0, 1), 0.15, 0, 1);
    params['punch'] = jitter(clamp((preset.kit['punch'] ?? 0.5) + grit * 0.3, 0, 1), 0.15, 0, 1);
    params['decay'] = jitter(preset.kit['decay'] ?? 1, 0.25, 0.3, 1.8);
  } else if (choice.kind === 'sub808') {
    params['drive'] = jitter(clamp((params['drive'] ?? 0.45) + grit * 0.4, 0, 1), 0.15, 0, 1);
    params['decay'] = jitter(params['decay'] ?? 1.2, 0.4, 0.3, 3);
    params['tone'] = Math.round(clamp((params['tone'] ?? 900) * (1 + bright * 0.6) * (1 + (rng.next() * 2 - 1) * 0.25 * variation), 250, 3500));
  } else if (choice.kind === 'nova') {
    params['filter'] = jitter(0.5 + bright * 0.35, 0.18, 0.15, 0.9);
    params['drive'] = jitter(clamp(grit * 0.5, 0, 0.6), 0.12, 0, 0.7);
    params['macro1'] = jitter(0.5, 0.25, 0.1, 0.9);
    params['macro2'] = jitter(0.5, 0.25, 0.1, 0.9);
  } else if (choice.kind === 'prisma') {
    // Las macros de Prisma son el sitio pensado para mover un preset sin romperlo.
    for (let i = 1; i <= 4; i++) params[`macro${i}`] = jitter(0.5 + (i === 2 ? bright * 0.3 : 0), 0.3, 0.05, 0.95);
  }
  // El canal llega a 2. Techno y rave se quedan en el tope de siempre: su sonido está acordado.
  const maxVolume = preset.id === 'techno' || preset.id === 'rave' ? 1.2 : 2;
  const baseVolume = choice.volume ?? (role === 'bass' ? 0.8 : 0.78);
  const takes = choice.instrument ? factoryInstrument(choice.instrument) : undefined;
  return {
    kind: choice.kind,
    ...(takes ? { zones: takes.map((t) => ({ sampleId: t.id, keyRoot: t.rootMidi, velLow: t.velLow, velHigh: t.velHigh })) } : null),
    ...(choice.preset ? { preset: choice.preset } : null),
    params,
    volume: round3(clamp(baseVolume * (1 + (rng.next() * 2 - 1) * 0.05), 0.05, maxVolume)),
  };
}

/**
 * Batería sampleada: un canal sampler por parte con, en cada tecla de las
 * piezas que toca esa parte (bombo; caja + palmas; hat + abierto;
 * percusión), uno de los sonidos de fábrica que el género propone para ella.
 */
function sampledDrum(preset: GenrePreset, lane: DrumLaneId, rng: Rng, keyRoot: number): ResolvedSound {
  const d = preset.drums;
  const keys: number[] =
    lane === 'kick' ? [d.keys.kick]
      : lane === 'snare' ? [d.keys.snare, ...(d.clapLayer !== undefined ? [d.clapLayer] : [])]
        : lane === 'hats' ? [d.keys.hats, ...(d.keys.openhat !== undefined ? [d.keys.openhat] : [])]
          : [...new Set([d.keys.perc, ...(d.timbales ? [d.timbales.hi, d.timbales.lo] : []), ...(d.percLayers ?? []).flatMap((l) => Object.values(l.keys))])];
  const samples: Record<number, string> = {};
  const gains: Record<number, number> = {};
  for (const key of keys) {
    const options = preset.drumKit?.[key];
    if (!options || options.length === 0) continue;
    const id = rng.pick(options);
    const gain = preset.drumGain?.[id] ?? 1;
    samples[key] = id;
    if (gain !== 1) gains[key] = gain;
    takesOf(id).forEach((take, i) => {
      samples[takeKey(key, i)] = take.id;
      gains[takeKey(key, i)] = round3(gain * take.gain);
    });
  }
  const sound: ResolvedSound = { kind: 'sampler', params: {}, volume: 0.8, samples, ...(Object.keys(gains).length > 0 ? { gains } : null) };
  if (lane === 'kick' && d.tuneKick) {
    const id = samples[d.keys.kick];
    const pitch = id ? DRUM_PITCH[id] : undefined;
    const tune = pitch === undefined ? 0 : kickTune(pitch, keyRoot);
    if (tune !== 0) sound.tunes = { [d.keys.kick]: tune };
  }
  if (lane === 'kick' && d.kickLayer) sound.layers = [{ key: d.keys.kick, sampleId: d.kickLayer }];
  return sound;
}

// ── Plan entero ───────────────────────────────────────────────────────────────

function resolveShape(opts: ReturnType<typeof normalizeComposeOptions>, preset: GenrePreset, rng: Rng): number | 'loop' {
  if (opts.shape !== undefined) return opts.shape;
  return preset.shapes.length > 0 ? rng.pick(preset.shapes) : 0;
}

function sectionsFor(shape: number | 'loop', loopBars: number): Section[] {
  if (shape === 'loop') return [{ kind: 'drop', bars: loopBars, startBar: 0 }];
  const rap = RAP_SHAPES[shape - RAP_SHAPE_BASE];
  if (rap) {
    let startBar = 0;
    return rap.map((s) => {
      const section = { kind: s.kind, bars: s.bars, startBar };
      startBar += s.bars;
      return section;
    });
  }
  return planSections(shape);
}

/**
 * ¿Trae el género esta parte con alguna semilla, en esta forma? No basta con que
 * tenga sonidos: el trap tiene batería y ningún ritmo de percusión, y los FX van
 * en las subidas y los drops, que ni una canción de rap ni un bucle de techno
 * tienen. El panel mandaba a probar otra semilla que no existe (V24-09).
 */
export function writesPart(role: ComposerRole, { genre, variant, shape }: Pick<ComposeOptions, 'genre' | 'variant' | 'shape'>): boolean {
  const preset = resolvePreset(genre, variant);
  const { drums, sounds } = preset;
  if (role === 'fx') {
    const sections = (shape === undefined ? preset.shapes : [shape]).flatMap((form) => sectionsFor(form, 1));
    return sounds.fx.length > 0 && sections.some((s) => fxNotes(preset, s, preset.bpm.default, 0).length > 0);
  }
  if (role === 'bass' || role === 'chords' || role === 'melody') return sounds[role].length > 0;
  return drums[role].length > 0 || (role === 'perc' && (drums.timbales ?? drums.percLayers) !== undefined);
}

/** Lo que ya está escrito cuando solo se rehace una parte: el resto del beat manda. */
type Given = Pick<BeatPlan, 'harmony' | 'parts'> & { redo: ComposerRole };

/** Cuánto pesa cada escala y cada bucle según el carácter pedido. */
const MOOD_SCALES: Record<ComposerMood, Partial<Record<string, number>>> = {
  auto: {},
  oscuro: { Frigio: 3, 'Menor armónica': 2, 'Menor natural': 0.7, 'Dórico': 0.2, Mayor: 0 },
  emotivo: { 'Menor natural': 2, 'Dórico': 1.5, Mayor: 1.5, 'Menor armónica': 0.6, Frigio: 0.1 },
  energico: {},
};
function moodLoopWeight(mood: ComposerMood, loop: readonly number[]): number {
  const distinct = new Set(loop).size;
  // Oscuro: pocos acordes que no van a ninguna parte, y el semitono sobre la tónica.
  if (mood === 'oscuro') return (distinct <= 2 ? 4 : distinct === 3 ? 1 : 0.3) * (loop.includes(1) ? 2 : 1);
  if (mood === 'emotivo') return distinct >= 3 ? 3 : 0.4;
  return 1;
}
/** Emotivo pide aire de verdad: con -0,12 la melodía y los hats salían con las mismas notas que en auto. */
const MOOD_COMPLEXITY: Record<ComposerMood, number> = { auto: 0, oscuro: 0, emotivo: -0.45, energico: 0.3 };
const MOOD_REGISTER: Record<ComposerMood, number> = { auto: 0, oscuro: -2, emotivo: 1, energico: 1 };

export function composeBeat(input: ComposeOptions): BeatPlan {
  return compose(input, null);
}

function compose(input: ComposeOptions, given: Given | null): BeatPlan {
  const opts = normalizeComposeOptions(input);
  const preset = resolvePreset(opts.genre, opts.variant);
  const craft = craftOf(opts.genre, opts.variant);
  const { mood } = opts;
  const complexity = clamp(opts.complexity + MOOD_COMPLEXITY[mood], 0, 1);
  const rng = createRng(hashString(opts.variant ? `${opts.genre}/${opts.variant}` : opts.genre, opts.seed));
  const hint = opts.profile ? styleHint(opts.profile, opts.genre) : null;
  const influence = hint ? opts.influence : 0;

  // Tempo: el pedido, o el del perfil (llevado al rango del género), o el del género.
  const tr = rng.fork('tempo');
  let bpm = opts.bpm;
  if (bpm === undefined && hint?.bpm && influence > 0) bpm = fitTempo(hint.bpm, opts.genre) ?? undefined;
  if (bpm === undefined) bpm = preset.bpm.default + tr.int(-3, 3);
  bpm = Math.round(clamp(bpm, COMPOSE_BPM.min, COMPOSE_BPM.max) * 10) / 10;

  // Tonalidad y escala.
  const kr = rng.fork('key');
  let keyRoot = opts.keyRoot;
  if (keyRoot === undefined && hint?.keyRoot !== null && hint?.keyRoot !== undefined && influence > 0) keyRoot = hint.keyRoot;
  if (keyRoot === undefined) {
    keyRoot = preset.roots && preset.roots.length > 0
      ? kr.weighted(preset.roots.map((r) => r.root), preset.roots.map((r) => r.weight))
      : kr.int(0, 11);
  }
  let scaleName = opts.scale;
  if (!scaleName) {
    const candidates = preset.scales;
    // Si el perfil dice mayor, se prefieren las escalas mayores del género (y al revés).
    const weights = candidates.map((s) => {
      const major = SCALES[s.name]![2] === 4;
      const weight = s.weight * (MOOD_SCALES[mood][s.name] ?? 1);
      if (!hint?.keyMode || influence <= 0) return weight;
      return weight * ((hint.keyMode === 'major') === major ? 1 + influence * 3 : 1);
    });
    scaleName = kr.weighted(candidates.map((s) => s.name), weights);
  }
  const scale = SCALES[scaleName]!;
  const progression = opts.progression ?? (craft ? pickLoop(preset, scale, mood, rng.fork('bucle')) : kr.pick(preset.progressions));

  const swing = round3(clamp(hint && influence > 0 ? (1 - influence) * preset.swing + influence * hint.swing : preset.swing, 0, 0.75));
  const shape = resolveShape(opts, preset, rng.fork('shape'));
  const sections = sectionsFor(shape, opts.loopBars);
  const totalBars = sections.reduce((s, x) => s + x.bars, 0);
  if (totalBars > MAX_COMPOSE_BARS) throw new Error(`el tema mide ${totalBars} compases (máximo ${MAX_COMPOSE_BARS})`);

  const grooves = drumGrooves(preset, hint, influence, complexity, rng.fork('grooves'));
  let harmony: Harmony | null = null;
  let score: Score;
  if (craft) {
    harmony = given?.harmony && given.harmony.length > 0
      ? { bars: progression.length, chords: given.harmony }
      : buildHarmony(scale, progression, { ...craft, sevenths: preset.chords.sevenths }, rng.fork('armonia'), opts.progression !== undefined);
    score = craftScore({ preset, craft, rng, keyRoot, scale, harmony, grooves, complexity, register: MOOD_REGISTER[mood], bpm, swing, sections }, given);
  } else {
    const riff = buildRiff(preset, rng.fork('motif'), complexity);
    score = patternScore({ preset, rng, keyRoot, scale, progression, grooves, complexity, motif: riff.notes, motifBars: riff.bars });
  }

  const parts: PlanPart[] = [];
  const sr = rng.fork('sounds');
  // El timbre de los acordes, para no repetirlo en la melodía (dos partes con el
  // mismo piano eléctrico se tapan en la misma banda).
  const givenChords = given?.parts.find((p) => p.role === 'chords')?.sound;
  let chordsTimbre: string | undefined = givenChords?.preset ?? givenChords?.zones?.[0]?.sampleId;
  for (const role of COMPOSER_ROLES) {
    if (!opts.roles.includes(role)) continue;
    const isDrum = role === 'kick' || role === 'snare' || role === 'hats' || role === 'perc';
    const choices = isDrum ? preset.sounds.drums : preset.sounds[role as 'bass' | 'chords' | 'melody' | 'fx'];
    // Un género sin sonidos para una parte no la tiene (boom bap sin FX).
    if (choices.length === 0) continue;
    const roleRng = sr.fork(role);
    const sound = isDrum && preset.drumKit
      ? sampledDrum(preset, role as DrumLaneId, roleRng, keyRoot)
      : role === 'fx' && preset.fxKit
        ? { kind: 'sampler' as const, params: {}, volume: choices[0]!.volume ?? 0.5, samples: { [FX_RISER_KEY]: preset.fxKit.riser, [FX_IMPACT_KEY]: preset.fxKit.impact } }
        : resolveSound(roleRng.pick(timbreChoices(choices, role, preset, chordsTimbre)), role, preset, hint, opts.soundVariation, roleRng);
    if (role === 'chords') chordsTimbre = sound.preset ?? sound.zones?.[0]?.sampleId;

    const patterns: PlanPattern[] = [];
    const clips: PlanClip[] = [];
    const byKey = new Map<string, PlanPattern>();
    for (const s of sections) {
      const { pid, at } = patternOf(s, role, sections);
      let pattern = byKey.get(pid);
      if (!pattern) {
        const notes = role === 'fx' ? fxNotes(preset, s, bpm, keyRoot) : score.write(role, s, at, pid);
        pattern = { id: pid, name: `${ROLE_LABELS[role]} · ${SECTION_LABELS[s.kind]}`, bars: s.bars, notes };
        byKey.set(pid, pattern);
        if (notes.length > 0) patterns.push(pattern);
      }
      if (pattern.notes.length > 0) clips.push({ patternId: pid, startBar: s.startBar, bars: s.bars });
    }
    if (sound.samples) {
      for (const pt of patterns) pt.notes = spreadTakes(pt.notes, sound.samples);
      const playable = new Set(Object.keys(sound.samples).map(Number));
      for (const pt of patterns) pt.notes = pt.notes.filter((n) => playable.has(n.key));
      const emptied = new Set(patterns.filter((pt) => pt.notes.length === 0).map((pt) => pt.id));
      for (let i = patterns.length - 1; i >= 0; i--) if (emptied.has(patterns[i]!.id)) patterns.splice(i, 1);
      for (let i = clips.length - 1; i >= 0; i--) if (emptied.has(clips[i]!.patternId)) clips.splice(i, 1);
    }
    if (clips.length === 0) continue;
    // El volumen de la batería se reparte por pieza, según el balance del género.
    if (isDrum) sound.volume = round3(clamp(sound.volume * preset.drumMix[role as DrumLaneId], 0.1, 1.6));
    parts.push({ role, name: ROLE_LABELS[role], sound, fx: preset.fx[role] ?? [], patterns, clips, ...(role === 'melody' && score.idea ? { idea: score.idea } : null) });
  }

  return {
    genre: opts.genre,
    ...(opts.variant ? { variant: opts.variant } : null),
    seed: opts.seed,
    bpm,
    swing,
    keyRoot,
    scaleName,
    progression,
    ...(harmony ? { harmony: [...harmony.chords] } : null),
    ...(mood !== 'auto' ? { mood } : null),
    shape,
    loopBars: opts.loopBars,
    sections: sections.map((s) => ({ kind: s.kind, name: SECTION_LABELS[s.kind], startBar: s.startBar, bars: s.bars })),
    totalBars,
    parts,
    master: preset.master,
    style: hint && opts.profile ? { profile: opts.profile.name, matched: hint.matched, grooved: hint.grooved, influence } : null,
  };
}

/**
 * Vuelve a componer UNA parte dejando el resto igual: misma tonalidad, tempo,
 * armonía y forma; otra semilla para esa parte. La parte nueva escucha a las
 * que se quedan: un bajo rehecho cae con el bombo que ya hay, no con el que
 * habría salido con su semilla, y un bombo rehecho sigue debajo del bajo. Es el «no me gusta la
 * melodía, dame otra» del MCP y del panel.
 */
export function recomposePart(
  plan: BeatPlan,
  role: ComposerRole,
  seed: number,
  extra: Pick<ComposeOptions, 'profile' | 'influence' | 'soundVariation' | 'complexity'> = {},
): PlanPart | null {
  const options: ComposeOptions = {
    genre: plan.genre,
    variant: plan.variant,
    seed,
    bpm: plan.bpm,
    keyRoot: plan.keyRoot,
    scale: plan.scaleName,
    progression: plan.progression,
    shape: plan.shape,
    loopBars: plan.loopBars,
    roles: [role],
    ...(plan.mood ? { mood: plan.mood } : null),
    ...extra,
  };
  const beat = compose(options, { harmony: plan.harmony, parts: plan.parts, redo: role });
  return beat.parts[0] ?? null;
}

/**
 * Una línea legible del plan («Neo perreo · 98 BPM · Fa# frigio · 40 compases ·
 * 8 partes»), en el idioma de la interfaz. La tonalidad se escribe igual que en
 * el transporte (`projectKeyLabel`): el resumen decía «D Menor natural» al lado
 * de un transporte con «Re menor natural» (crítico ronda 2, N-03).
 */
export function describePlan(plan: BeatPlan): string {
  const name = presetLabel(plan.genre, plan.variant);
  const style = plan.style
    ? tr(` · estilo «${plan.style.profile}» (${plan.style.matched} pistas)`, ` · style “${plan.style.profile}” (${plan.style.matched} tracks)`)
    : '';
  const key = `${keyRootName(plan.keyRoot)} ${scaleLabel(plan.scaleName).toLowerCase()}`;
  const bars = tr(`${plan.totalBars} compases`, `${plan.totalBars} bars`);
  const parts = tr(`${plan.parts.length} partes`, `${plan.parts.length} parts`);
  return `${name} · ${plan.bpm} BPM · ${key} · ${bars} · ${parts}${style}`;
}
