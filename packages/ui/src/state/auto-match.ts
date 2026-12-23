/**
 * «Cuadrar al proyecto»: el plan para que un loop de otra canción entre a
 * tempo, en tono, con su 1 sobre la barra y a un nivel sensato, en un solo
 * paso que se deshace entero.
 *
 * Es el caso que más tiempo come en el flujo del producto: una melodía ya
 * puesta y, encima, un set de drums de otro tema a otro BPM y otro nivel. El
 * motor ya mide todo lo necesario (tempo con rejilla al milisegundo, 1 del
 * compás, tonalidad, desafinación, LUFS); lo que faltaba era DECIDIR con esos
 * datos y escribirlo en el proyecto. Este módulo decide y traduce a comandos.
 *
 * Es PURO —sin DOM, sin zustand, sin worker— a propósito: la aritmética que
 * puede romper una regresión silenciosa (la octava del tempo, el intervalo más
 * corto, la anacrusa, la ganancia con techo) se prueba en Node tal cual. La UI
 * (soltar en la playlist, el popover del clip, el editor de audio) solo llama
 * a `planAutoMatch` y despacha lo que devuelve `autoMatchCommand`.
 *
 * Toda mutación sale como `Command` del bus de `@orbit/core`: nada toca el
 * store aquí dentro, y el undo y la colaboración lo ven como cualquier otra
 * edición.
 */

import {
  beatsInBar,
  formatNumber,
  formatUnit,
  spanishKeyName,
  tr,
  trCount,
  type Clip,
  type ClipPatch,
  type Command,
  type Project,
} from '@orbit/core';
import type { KeyMode } from '@orbit/engine';
import {
  CONFIDENCE_HIGH,
  CONFIDENCE_MEDIUM,
  compactKeyName,
  formatBpm,
  hasGrid,
  retimedLengthBeats,
  tempoToApply,
  type AnalysisSummary,
} from './audio-analysis-summary';

// ── Tipos ────────────────────────────────────────────────────────────────────

/**
 * Qué es el audio, para lo que cambia el cuadre:
 * - `drums` / `percussion`: no se transponen (un bombo «en Do» no existe, y
 *   subirle 5 semitonos a un break lo convierte en ardillas);
 * - `bass` (808, bajos), `melodic`, `vocal`, `full` (un beat entero): sí.
 * Cada uno entra a una sonoridad distinta (ver `TARGET_LUFS`).
 */
export type MatchKind = 'drums' | 'percussion' | 'bass' | 'melodic' | 'vocal' | 'full';

/** Tonalidad mínima que el cuadre necesita: tónica 0..11 (0 = Do) y modo. */
export interface MatchKey {
  root: number;
  mode: KeyMode;
}

export interface AutoMatchOptions {
  /** Nombre del archivo, para adivinar el tipo cuando `kind` es 'auto'. */
  name?: string;
  /** Categoría del manifest de la librería ('drums', '808s', …). */
  category?: string;
  /**
   * Tonalidad del proyecto, si quien llama ya la tiene. Si no viene, se lee
   * del proyecto con tolerancia (`readProjectKey`).
   */
  projectKey?: MatchKey | null;
  /** Sonoridad objetivo en LUFS; por defecto la del tipo (`TARGET_LUFS`). */
  targetLufs?: number;
  /** Ganancia automática. Por defecto sí. */
  autoGain?: boolean;
}

export interface AutoMatchPlan {
  kind: MatchKind;
  /** Duración del archivo analizado, en segundos. */
  durationSec: number;
  /**
   * BPM del loop en la octava que se usa (puede ser la mitad o el doble de lo
   * que enseña el análisis), o null si no hay pulso que cuadrar.
   */
  sourceBpm: number | null;
  /** Velocidad de reproducción: tempo del proyecto / `sourceBpm`. 1 sin pulso. */
  stretchRatio: number;
  /** ¿Se activa el time-stretch del clip? */
  stretch: boolean;
  /** Semitonos enteros por el intervalo más corto (-6..+5). 0 en drums. */
  semitones: number;
  /** Corrección de afinación en semitonos (fracción, ±0,5). */
  tuningSemitones: number;
  /** Lo que se escribe en `audioPitch`: semitones + tuningSemitones. */
  pitch: number;
  fromKey: MatchKey | null;
  toKey: MatchKey | null;
  /** El 1 del compás del archivo, en segundos. */
  downbeatSec: number;
  /**
   * Beats del proyecto (ya estirados) que hay entre el principio del archivo y
   * su 1: la anacrusa. El clip arranca esa cantidad ANTES de la barra para que
   * el 1 caiga en ella.
   */
  offsetBeats: number;
  /** Ganancia propuesta en dB (0 = no tocar). */
  gainDb: number;
  /** El ratio sale de 0,75–1,33: cuadrar estira mucho; mejor adoptar el tempo del loop. */
  suggestAdopt: boolean;
  /** 0..1, combinada de tempo, rejilla, 1 del compás y tonalidad. */
  confidence: number;
  /** Por qué se decidió cada cosa, en español, para enseñarlas al usuario. */
  reasons: string[];
  /** Una línea para el aviso: «Cuadrado: 90 → 140 BPM · +3 st (Am → Cm) · …». */
  summary: string;
  /**
   * El tono del clip no se toca (ni se transpone ni se resetea): lo pone
   * `withoutPitch`, para el «Solo tempo» y para no transponer un beat entero
   * sin confirmación (C-05).
   */
  skipPitch?: boolean;
}

export interface AdoptPlan {
  /** Tempo nuevo del proyecto (a la décima, como lo aplica `setTempo`), o null. */
  tempo: number | null;
  /** Tonalidad a adoptar, o null si el loop no la tiene clara (o es percusión). */
  key: MatchKey | null;
  /** Parches que conservan los segundos de los clips de audio sin stretch. */
  retime: ClipPatch[];
  /** Cuántos clips toca (para el aviso antes de confirmar). */
  clipsTouched: number;
  confidence: number;
  reasons: string[];
  summary: string;
}

// ── Constantes ───────────────────────────────────────────────────────────────

/**
 * Sonoridad de entrada por tipo. La regla del producto es la voz por encima
 * del beat: la voz entra a -16, el beat y los drums unos 2-3 dB por debajo y
 * la melodía, que acompaña, más abajo todavía. No son números de master (el
 * master va a -14 después de la cadena): son niveles de ENTRADA con margen
 * para sumar pistas sin clipear el bus.
 */
export const TARGET_LUFS: Readonly<Record<MatchKind, number>> = {
  drums: -18,
  percussion: -20,
  bass: -18,
  melodic: -20,
  vocal: -16,
  full: -18,
};

/** Tope de la ganancia automática, en los dos sentidos. */
export const MAX_AUTO_GAIN_DB = 12;
/** Pico máximo tras la ganancia propuesta, en dBFS. */
const PEAK_CEILING_DB = -1;
/** Fuera de este rango de ratio, mejor adoptar el tempo del loop. */
const COMFORT_RATIO_MIN = 0.75;
const COMFORT_RATIO_MAX = 1.33;
/** Desafinación por debajo de la cual no se corrige (no se oye). */
const MIN_TUNING_CENTS = 8;
/** Acuerdo necesario entre el tempo de la rejilla y el de «compases exactos». */
const WHOLE_BAR_AGREEMENT = 0.004;
/** Un 1 a menos de esto del principio cuenta como «el archivo empieza en el 1». */
const STARTS_ON_ONE_SEC = 0.015;
/**
 * Un clip sin stretch que enseña menos fuente que esto respecto al resto del
 * archivo cuenta como recortado. Holgura para la diferencia entre la duración
 * decodificada al soltar y la del análisis.
 */
const TRIM_TOLERANCE_SEC = 0.02;
/** Etiqueta del paso de undo. */
export const AUTO_MATCH_LABEL = tr('Cuadrar al proyecto', 'Match to project');
export const ADOPT_LABEL = tr('Adoptar tempo y tono del loop', 'Adopt the loop’s tempo and key');

const MINOR_SCALE_HINTS = /menor|minor|d[oó]ric|dorian|frigi|phryg|e[oó]li|aeolian|blues|locri/i;

// ── Lectura tolerante ────────────────────────────────────────────────────────

/**
 * Tonalidad del proyecto, si el modelo la tiene.
 *
 * El campo lo añade otro paquete de trabajo en `@orbit/core` y puede llegar
 * como `project.key = {root, mode}`, `{root, scale}` (con un nombre de
 * `SCALES`) o dentro de `project.harmony.key`. Aquí se lee cualquiera de las
 * tres formas sin depender del tipo, y un proyecto que aún no lo trae devuelve
 * null: el cuadre deja el tono como está y lo dice.
 */
export function readProjectKey(project: Project): MatchKey | null {
  const bag = project as unknown as Record<string, unknown>;
  const harmony = bag['harmony'];
  const candidates: unknown[] = [bag['key']];
  if (typeof harmony === 'object' && harmony !== null) {
    candidates.push((harmony as Record<string, unknown>)['key']);
  }
  for (const raw of candidates) {
    const key = parseKey(raw);
    if (key) return key;
  }
  return null;
}

function parseKey(raw: unknown): MatchKey | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const root = r['root'];
  if (typeof root !== 'number' || !Number.isInteger(root) || root < 0 || root > 11) return null;
  const mode = r['mode'];
  if (mode === 'major' || mode === 'minor') return { root, mode };
  const scale = r['scale'];
  if (typeof scale === 'string') return { root, mode: MINOR_SCALE_HINTS.test(scale) ? 'minor' : 'major' };
  return { root, mode: 'major' };
}

/**
 * Tipo del audio a partir de lo que se sabe de él. Gana la categoría del
 * manifest; después el nombre; y si nada lo dice, la tonalidad: un audio sin
 * tonalidad clara casi siempre es percusión.
 */
export function guessMatchKind(info: {
  name?: string;
  category?: string;
  keyConfidence?: number;
}): MatchKind {
  switch (info.category) {
    case 'drums':
      return 'drums';
    case 'percusion-latina':
      return 'percussion';
    case '808s':
      return 'bass';
    case 'melodic-loops':
    case 'instrumentos':
      return 'melodic';
    default:
      break;
  }
  const name = (info.name ?? '').toLowerCase();
  if (/drum|break|perc|hat|kick|snare|clap|bater[ií]a|bombo|caja|tambor|shaker|conga|bong[oó]|top ?loop|groove/.test(name)) {
    return /perc|conga|bong|shaker|tambor/.test(name) ? 'percussion' : 'drums';
  }
  if (/vox|vocal|voz|acapella|acap|adlib|chorus|coro/.test(name)) return 'vocal';
  if (/808|bass|bajo|sub\b/.test(name)) return 'bass';
  if (/beat|instrumental|full/.test(name)) return 'full';
  if (/melod|piano|keys|guitar|guitarra|synth|pad|lead|chord|acorde|string|cuerda|flute|flauta|bell|pluck|arp/.test(name)) {
    return 'melodic';
  }
  return (info.keyConfidence ?? 0) < CONFIDENCE_MEDIUM ? 'drums' : 'melodic';
}

// ── Aritmética ───────────────────────────────────────────────────────────────

/**
 * Intervalo más corto de `from` a `to` en semitonos, en -6..+5. Subir siete es
 * lo mismo que bajar cinco, y bajar suena mejor que subir siete: menos
 * estiramiento, menos artefactos.
 */
export function shortestInterval(from: number, to: number): number {
  return ((((to - from) % 12) + 18) % 12) - 6;
}

/**
 * Tónica del loop expresada en el modo del proyecto: un loop en La menor
 * sobre un proyecto en mayor se lleva por su relativa (Do mayor), no por La
 * mayor — que cambiaría todas las terceras.
 */
function rootInMode(key: MatchKey, mode: KeyMode): number {
  if (key.mode === mode) return key.root;
  return key.mode === 'minor' ? (key.root + 3) % 12 : (key.root + 9) % 12;
}

/**
 * De las lecturas equivalentes del pulso (mitad, la medida, doble), la que
 * menos estira contra el tempo del proyecto.
 */
export function nearestOctaveBpm(sourceBpm: number, projectTempo: number): number {
  let best = sourceBpm;
  for (const candidate of [sourceBpm / 2, sourceBpm, sourceBpm * 2]) {
    if (Math.abs(Math.log2(projectTempo / candidate)) < Math.abs(Math.log2(projectTempo / best))) {
      best = candidate;
    }
  }
  return best;
}

/** dB → ganancia lineal. */
export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

const num = formatNumber;
/** Un cambio, con su signo a la vista: «+3 st», «−10,0 dB». */
const change = (value: number, unit: string, decimals = 0): string => formatUnit(value, unit, decimals, { signed: true });

/** «Re menor», «Sib mayor»: los nombres de nota de la interfaz (`spanishKeyName` de core). */
export function spanishKeyLabel(key: MatchKey): string {
  return spanishKeyName(key.root, key.mode);
}

/** Las razones del plan hablan como el resto de la interfaz: «Re menor», no «D minor». */
const keyLabel = spanishKeyLabel;

function round(value: number, decimals: number): number {
  const f = Math.pow(10, decimals);
  return Math.round(value * f) / f;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

// ── El plan ──────────────────────────────────────────────────────────────────

/**
 * Decide cómo cuadrar un audio analizado con el proyecto.
 *
 * TEMPO: el BPM sale del periodo exacto de la rejilla (no del BPM redondeado
 * que se enseña) y de sus tres lecturas se queda con la que menos estira. Si
 * el archivo empieza en el 1 y dura casi un número entero de compases, y ese
 * tempo coincide con la rejilla a menos de un 0,4 %, manda el de compases
 * exactos — cuando la rejilla no está refinada es el más preciso de los dos.
 *
 * TONO: la tonalidad del loop se lleva a la del proyecto por el intervalo más
 * corto, pasando por la relativa si los modos no coinciden, y se corrige la
 * desafinación. En drums/percusión, o con una tonalidad poco clara, no se
 * toca el tono.
 *
 * COMPÁS: el 1 del archivo se coloca sobre una barra; la anacrusa queda por
 * delante (ver `autoMatchCommand`).
 *
 * NIVEL: la ganancia lleva el LUFS del loop al objetivo de su tipo, con tope
 * de ±12 dB y sin dejar el pico por encima de -1 dBFS.
 */
export function planAutoMatch(
  project: Project,
  analysis: AnalysisSummary,
  kind: MatchKind | 'auto' = 'auto',
  options: AutoMatchOptions = {},
): AutoMatchPlan {
  const resolvedKind =
    kind === 'auto'
      ? guessMatchKind({ name: options.name, category: options.category, keyConfidence: analysis.keyConfidence })
      : kind;
  const reasons: string[] = [];
  const projectTempo = project.tempo > 0 ? project.tempo : 120;
  const durationSec = analysis.durationSec;

  // ── Tempo ──
  let sourceBpm: number | null = null;
  const period =
    analysis.beatPeriodSec && analysis.beatPeriodSec > 0
      ? analysis.beatPeriodSec
      : analysis.bpm && analysis.bpm > 0
        ? 60 / analysis.bpm
        : null;
  const downbeatSec = analysis.downbeatSec ?? analysis.firstBeatSec ?? 0;
  if (period !== null) {
    const measured = 60 / period;
    const chosen = nearestOctaveBpm(measured, projectTempo);
    sourceBpm = chosen;
    if (Math.abs(chosen - measured) > 0.01) {
      reasons.push(
        tr(
          `Tempo: se lee a ${formatBpm(chosen)} en vez de ${formatBpm(measured)}; es la misma rejilla ${chosen > measured ? 'al doble' : 'a la mitad'} y estira menos.`,
          `Tempo: read as ${formatBpm(chosen)} instead of ${formatBpm(measured)}; same grid at ${chosen > measured ? 'double' : 'half'} speed, and it stretches less.`,
        ),
      );
    }
    if (downbeatSec <= STARTS_ON_ONE_SEC && durationSec > 0) {
      const bars = Math.round((durationSec * chosen) / 240);
      if (bars >= 1) {
        const exact = (240 * bars) / durationSec;
        const agreement = Math.abs(exact - chosen) / chosen;
        if (agreement < WHOLE_BAR_AGREEMENT && !analysis.gridRefined) {
          sourceBpm = exact;
          reasons.push(
            tr(
              `El archivo dura ${bars} ${bars === 1 ? 'compás exacto' : 'compases exactos'}: el tempo se afina a ${num(exact, 2)}.`,
              `The file is exactly ${bars} ${bars === 1 ? 'bar' : 'bars'} long: tempo refined to ${num(exact, 2)}.`,
            ),
          );
        }
      }
    }
    if (!hasGrid(analysis)) {
      reasons.push(
        tr(
          'Análisis antiguo sin rejilla: el tempo sale del BPM redondeado. Vuelve a analizar para cuadrar al milisegundo.',
          'Old analysis without a grid: tempo comes from the rounded BPM. Analyze again to match to the millisecond.',
        ),
      );
    }
  } else {
    reasons.push(tr('Sin pulso medible: se deja a velocidad natural.', 'No measurable beat: left at natural speed.'));
  }
  const stretchRatio = sourceBpm ? projectTempo / sourceBpm : 1;
  const stretch = sourceBpm !== null && Math.abs(stretchRatio - 1) > 1e-6;
  if (sourceBpm !== null) {
    reasons.push(
      stretch
        ? tr(
            `Tempo: el loop va a ${formatBpm(sourceBpm)} BPM; se estira ×${num(stretchRatio, 3)} para sonar a ${formatBpm(projectTempo)}.`,
            `Tempo: the loop runs at ${formatBpm(sourceBpm)} BPM; stretched ×${num(stretchRatio, 3)} to play at ${formatBpm(projectTempo)}.`,
          )
        : tr(`Tempo: el loop ya va a ${formatBpm(projectTempo)} BPM.`, `Tempo: the loop already runs at ${formatBpm(projectTempo)} BPM.`),
    );
  }
  const suggestAdopt = sourceBpm !== null && (stretchRatio < COMFORT_RATIO_MIN || stretchRatio > COMFORT_RATIO_MAX);
  if (suggestAdopt) {
    reasons.push(
      tr(
        `El estiramiento sale de 0,75–1,33 (×${num(stretchRatio, 2)}): quizá conviene adoptar el tempo del loop.`,
        `The stretch falls outside 0.75–1.33 (×${num(stretchRatio, 2)}): consider adopting the loop’s tempo.`,
      ),
    );
  }

  // ── Tonalidad ──
  const tonal = resolvedKind !== 'drums' && resolvedKind !== 'percussion';
  const projectKey = options.projectKey !== undefined ? options.projectKey : readProjectKey(project);
  const loopKey: MatchKey | null =
    analysis.keyRoot !== undefined && analysis.keyMode ? { root: analysis.keyRoot, mode: analysis.keyMode } : null;
  let semitones = 0;
  let tuningSemitones = 0;
  let fromKey: MatchKey | null = null;
  let toKey: MatchKey | null = null;
  if (!tonal) {
    reasons.push(
      resolvedKind === 'drums'
        ? tr('Drums: no se transponen.', 'Drums: not transposed.')
        : tr('Percusión: no se transpone.', 'Percussion: not transposed.'),
    );
  } else if (!loopKey || (analysis.keyConfidence ?? 0) < CONFIDENCE_MEDIUM) {
    reasons.push(
      loopKey
        ? tr(
            `Tonalidad poco clara (confianza ${num(analysis.keyConfidence ?? 0, 2)}): el tono se deja como está.`,
            `Unclear key (confidence ${num(analysis.keyConfidence ?? 0, 2)}): pitch left as is.`,
          )
        : tr('Sin tonalidad medible: el tono se deja como está.', 'No measurable key: pitch left as is.'),
    );
  } else {
    fromKey = loopKey;
    if (!projectKey) {
      reasons.push(
        tr(
          `El loop está en ${keyLabel(loopKey)}, pero el proyecto no tiene tonalidad: el tono se deja como está.`,
          `The loop is in ${keyLabel(loopKey)}, but the project has no key: pitch left as is.`,
        ),
      );
    } else {
      toKey = projectKey;
      const from = rootInMode(loopKey, projectKey.mode);
      semitones = shortestInterval(from, projectKey.root);
      if (loopKey.mode !== projectKey.mode) {
        reasons.push(
          tr(
            `Distinto modo: ${keyLabel(loopKey)} se lleva por su relativa (${keyLabel({ root: from, mode: projectKey.mode })}).`,
            `Different mode: ${keyLabel(loopKey)} is moved via its relative (${keyLabel({ root: from, mode: projectKey.mode })}).`,
          ),
        );
      }
      reasons.push(
        semitones === 0
          ? tr(`Tonalidad: el loop ya está en ${keyLabel(projectKey)}.`, `Key: the loop is already in ${keyLabel(projectKey)}.`)
          : tr(
              `Tonalidad: ${keyLabel(loopKey)} → ${keyLabel(projectKey)}, ${change(semitones, 'st')} (el camino más corto).`,
              `Key: ${keyLabel(loopKey)} → ${keyLabel(projectKey)}, ${change(semitones, 'st')} (shortest path).`,
            ),
      );
    }
    const cents = analysis.tuningCents ?? 0;
    if (Math.abs(cents) >= MIN_TUNING_CENTS) {
      tuningSemitones = round(-cents / 100, 2);
      reasons.push(
        tr(
          `Afinación: el loop está ${num(Math.abs(cents), 0)} cents ${cents > 0 ? 'alto' : 'bajo'}; se corrige ${change(tuningSemitones, 'st', 2)}.`,
          `Tuning: the loop is ${num(Math.abs(cents), 0)} cents ${cents > 0 ? 'sharp' : 'flat'}; corrected by ${change(tuningSemitones, 'st', 2)}.`,
        ),
      );
    }
  }
  const pitch = round(semitones + tuningSemitones, 2);

  // ── Compás ──
  const offsetBeats = sourceBpm ? (downbeatSec * sourceBpm) / 60 : 0;
  if (sourceBpm && downbeatSec > STARTS_ON_ONE_SEC) {
    reasons.push(
      tr(
        `El 1 del compás está a ${formatUnit(downbeatSec, 's', 2)}: la anacrusa queda por delante y el 1 cae en la barra.`,
        `The downbeat is at ${formatUnit(downbeatSec, 's', 2)}: the pickup stays ahead and the 1 lands on the bar line.`,
      ),
    );
  } else if (sourceBpm) {
    reasons.push(tr('El archivo empieza en el 1: el clip arranca en la barra.', 'The file starts on the 1: the clip starts on the bar line.'));
  }

  // ── Nivel ──
  let gainDb = 0;
  const target = options.targetLufs ?? TARGET_LUFS[resolvedKind];
  if (options.autoGain === false) {
    reasons.push(tr('Ganancia automática desactivada.', 'Auto gain turned off.'));
  } else if (analysis.lufs === undefined || analysis.lufs <= -60) {
    reasons.push(tr('Sin sonoridad medida: la ganancia no se toca.', 'No measured loudness: gain left untouched.'));
  } else {
    let wanted = target - analysis.lufs;
    wanted = Math.max(-MAX_AUTO_GAIN_DB, Math.min(MAX_AUTO_GAIN_DB, wanted));
    if (analysis.peakDb !== undefined && analysis.peakDb + wanted > PEAK_CEILING_DB) {
      wanted = Math.min(wanted, PEAK_CEILING_DB - analysis.peakDb);
    }
    gainDb = round(wanted, 1);
    if (Math.abs(gainDb) < 0.5) gainDb = 0;
    reasons.push(
      gainDb === 0
        ? tr(`Ganancia: el loop ya entra cerca de ${formatUnit(target, 'LUFS')}.`, `Gain: the loop already sits near ${formatUnit(target, 'LUFS')}.`)
        : tr(
            `Ganancia: el loop mide ${formatUnit(analysis.lufs, 'LUFS', 1)}; ${change(gainDb, 'dB', 1)} para entrar a ${formatUnit(target, 'LUFS')}.`,
            `Gain: the loop measures ${formatUnit(analysis.lufs, 'LUFS', 1)}; ${change(gainDb, 'dB', 1)} to land at ${formatUnit(target, 'LUFS')}.`,
          ),
    );
  }

  // ── Confianza ──
  const tempoConf = sourceBpm ? clamp01(analysis.bpmConfidence ?? 0.5) : 0;
  const gridConf = analysis.gridRefined ? 1 : hasGrid(analysis) ? 0.75 : 0.5;
  const downConf = clamp01(analysis.downbeatConfidence ?? 0.5);
  const keyConf = toKey ? clamp01(analysis.keyConfidence ?? 0) : 1;
  const confidence = sourceBpm
    ? round(0.45 * tempoConf + 0.2 * gridConf + 0.2 * downConf + 0.15 * keyConf, 3)
    : round(0.5 * keyConf, 3);
  if (sourceBpm && confidence < CONFIDENCE_HIGH) {
    reasons.push(tr('Confianza baja: revisa el resultado a oído.', 'Low confidence: check the result by ear.'));
  }

  const parts: string[] = [];
  if (sourceBpm) parts.push(stretch ? `${formatBpm(sourceBpm)} → ${formatBpm(projectTempo)} BPM` : `${formatBpm(projectTempo)} BPM`);
  if (fromKey && toKey && semitones !== 0) {
    parts.push(
      `${change(semitones, 'st')} (${compactKeyName(keyLabel(fromKey))} → ${compactKeyName(keyLabel(toKey))})`,
    );
  }
  if (tuningSemitones !== 0) parts.push(change(tuningSemitones * 100, 'cents'));
  if (sourceBpm) parts.push(tr('1 en el compás', 'downbeat aligned'));
  if (gainDb !== 0) parts.push(change(gainDb, 'dB', 1));

  return {
    kind: resolvedKind,
    durationSec,
    sourceBpm,
    stretchRatio,
    stretch,
    semitones,
    tuningSemitones,
    pitch,
    fromKey,
    toKey,
    downbeatSec,
    offsetBeats,
    gainDb,
    suggestAdopt,
    confidence,
    reasons,
    summary: parts.length > 0 ? tr(`Cuadrado: ${parts.join(' · ')}`, `Matched: ${parts.join(' · ')}`) : tr('Nada que cuadrar', 'Nothing to match'),
  };
}

/**
 * El parche que aplica el plan a un clip de audio ya puesto.
 *
 * El 1 del archivo se lleva a la barra más cercana a donde cae ahora, y la
 * anacrusa queda por delante. Si por delante no cabe (el clip está en el
 * compás 1), se recorta lo que sobra con `audioOffset`. Un clip que ya
 * empezaba después del 1 (un recorte) se alinea por el siguiente 1 que
 * contiene.
 */
export function autoMatchPatch(plan: AutoMatchPlan, clip: Clip, project: Project): ClipPatch {
  const patch: ClipPatch = { id: clip.id };
  const offset0 = clip.audioOffset ?? 0;
  if (plan.sourceBpm) {
    const bpm = plan.sourceBpm;
    const secPerBeat = 60 / bpm;
    const barSec = beatsInBar(project.timeSig) * secPerBeat;
    // El 1 del archivo que queda dentro del clip.
    let downbeat = plan.downbeatSec;
    if (downbeat < offset0 - 1e-6 && barSec > 0) {
      downbeat += Math.ceil((offset0 - downbeat) / barSec) * barSec;
    }
    const pickupBeats = (downbeat - offset0) / secPerBeat;
    const bar = beatsInBar(project.timeSig);
    const targetBar = Math.round((clip.start + pickupBeats) / bar) * bar;
    let start = targetBar - pickupBeats;
    let offset = offset0;
    if (start < 0) {
      offset = offset0 + -start * secPerBeat;
      start = 0;
    }
    // La ventana de fuente que el clip enseña hoy. Con stretch, el kernel
    // reparte `audioSourceLength ?? (archivo − offset)` sobre el clip; un clip
    // SIN stretch recortado por el final no lleva `audioSourceLength` (a
    // velocidad natural no le hace falta), y sin fijarla aquí el cuadre lo
    // volvía a alargar al archivo entero.
    const sourceLen = shownSourceSec(clip, project, plan.durationSec);
    const available =
      sourceLen !== undefined ? sourceLen - (offset - offset0) : plan.durationSec - offset;
    patch.start = round(start, 6);
    patch.length = Math.max(0.25, round(available / secPerBeat, 6));
    if (Math.abs(offset - offset0) > 1e-9) patch.audioOffset = round(offset, 6);
    if (
      sourceLen !== undefined &&
      (clip.audioSourceLength === undefined || Math.abs(offset - offset0) > 1e-9)
    ) {
      patch.audioSourceLength = round(Math.max(0, available), 6);
    }
    patch.audioStretch = true;
  }
  if (!plan.skipPitch && plan.kind !== 'drums' && plan.kind !== 'percussion' && plan.pitch !== (clip.audioPitch ?? 0)) {
    patch.audioPitch = plan.pitch;
  }
  if (plan.gainDb !== 0) patch.audioGain = round(dbToGain(plan.gainDb), 4);
  return patch;
}

/**
 * Segundos de fuente que enseña el clip, o undefined si enseña el archivo
 * entero desde su `audioOffset` (el caso de un loop recién soltado, cuyo largo
 * es exactamente su duración al tempo del proyecto).
 *
 * Con `audioSourceLength`, esa. Sin ella y con stretch, el archivo entero (es
 * lo que el kernel estira). Sin ninguna de las dos, el clip suena a velocidad
 * natural y su largo en beats al tempo del proyecto dice cuánta fuente se oye:
 * si es menos que lo que queda de archivo, el usuario lo recortó.
 */
function shownSourceSec(clip: Clip, project: Project, durationSec: number): number | undefined {
  if (clip.audioSourceLength !== undefined) return clip.audioSourceLength;
  if (clip.audioStretch) return undefined;
  const tempo = project.tempo > 0 ? project.tempo : 120;
  const shown = (clip.length * 60) / tempo;
  return shown < durationSec - (clip.audioOffset ?? 0) - TRIM_TOLERANCE_SEC ? shown : undefined;
}

/**
 * El cuadre entero como UN comando del bus: un paso de undo con su etiqueta,
 * aunque toque inicio, largo, stretch, tono y ganancia a la vez.
 */
export function autoMatchCommand(plan: AutoMatchPlan, clip: Clip, project: Project): Command {
  return {
    type: 'batch',
    label: AUTO_MATCH_LABEL,
    commands: [{ type: 'patchClips', patches: [autoMatchPatch(plan, clip, project)] }],
  };
}

// ── Modo inverso ─────────────────────────────────────────────────────────────

export interface AdoptOptions {
  /** Igual que en el cuadre: si no viene, se adivina. */
  kind?: MatchKind | 'auto';
  name?: string;
  category?: string;
  /**
   * Clip del propio loop: se deja con stretch y con su largo exacto en el tempo
   * nuevo, para que quede clavado a la rejilla aunque el BPM medido tenga
   * decimales que `setTempo` redondea.
   */
  loopClipId?: string;
}

/**
 * Adoptar el tempo (y la tonalidad) del loop en vez de estirar el loop.
 *
 * Es lo que pide un loop que estiraría más de un tercio, o el primer audio de
 * una idea. El tempo se elige en la octava más cercana al proyecto (un loop a
 * 70 en un proyecto a 140 se adopta a 140), y todos los clips de audio SIN
 * stretch se retiman para que sigan durando los mismos segundos —si no, el
 * cambio de tempo los dejaría cortos o pisándose—. Los patrones MIDI no se
 * tocan: sus notas están en beats y siguen la rejilla solas.
 */
export function planAdoptFromLoop(
  project: Project,
  analysis: AnalysisSummary,
  options: AdoptOptions = {},
): AdoptPlan {
  const reasons: string[] = [];
  const kind =
    !options.kind || options.kind === 'auto'
      ? guessMatchKind({ name: options.name, category: options.category, keyConfidence: analysis.keyConfidence })
      : options.kind;
  const from = project.tempo > 0 ? project.tempo : 120;
  const period =
    analysis.beatPeriodSec && analysis.beatPeriodSec > 0
      ? analysis.beatPeriodSec
      : analysis.bpm && analysis.bpm > 0
        ? 60 / analysis.bpm
        : null;
  let tempo: number | null = null;
  let exactBpm: number | null = null;
  if (period !== null) {
    exactBpm = nearestOctaveBpm(60 / period, from);
    tempo = tempoToApply(exactBpm);
    reasons.push(
      tr(
        `Tempo: el proyecto pasa de ${formatBpm(from)} a ${formatBpm(tempo)} BPM.`,
        `Tempo: the project goes from ${formatBpm(from)} to ${formatBpm(tempo)} BPM.`,
      ),
    );
  } else {
    reasons.push(tr('El loop no tiene pulso medible: el tempo no cambia.', 'The loop has no measurable beat: tempo unchanged.'));
  }

  let key: MatchKey | null = null;
  const tonal = kind !== 'drums' && kind !== 'percussion';
  if (tonal && analysis.keyRoot !== undefined && analysis.keyMode && (analysis.keyConfidence ?? 0) >= CONFIDENCE_MEDIUM) {
    key = { root: analysis.keyRoot, mode: analysis.keyMode };
    reasons.push(tr(`Tonalidad: ${spanishKeyLabel(key)}.`, `Key: ${spanishKeyLabel(key)}.`));
  } else if (tonal) {
    reasons.push(tr('La tonalidad del loop no está clara: no se adopta.', 'The loop’s key is unclear: not adopted.'));
  }

  const retime: ClipPatch[] = [];
  if (tempo !== null && Math.abs(tempo - from) > 1e-9) {
    for (const clip of Object.values(project.clips)) {
      if (clip.kind !== 'audio' || clip.id === options.loopClipId) continue;
      if (clip.audioStretch) continue;
      retime.push({ id: clip.id, length: round(retimedLengthBeats(clip.length, from, tempo), 6) });
    }
  }
  if (options.loopClipId && exactBpm !== null) {
    const loop = project.clips[options.loopClipId];
    if (loop && loop.kind === 'audio') {
      const offset = loop.audioOffset ?? 0;
      // Lo que el clip enseña hoy: un recorte sin stretch se conserva (ver
      // `shownSourceSec`), no se vuelve a alargar al archivo entero.
      const shown = shownSourceSec(loop, project, analysis.durationSec);
      const seconds = shown ?? analysis.durationSec - offset;
      retime.push({
        id: loop.id,
        length: Math.max(0.25, round((seconds * exactBpm) / 60, 6)),
        audioStretch: true,
        ...(shown !== undefined && loop.audioSourceLength === undefined
          ? { audioSourceLength: round(shown, 6) }
          : {}),
      });
    }
  }
  if (retime.length > 0) {
    reasons.push(
      trCount(
        retime.length,
        `${retime.length} clip de audio se retima para conservar sus segundos.`,
        `${retime.length} clips de audio se retiman para conservar sus segundos.`,
        `${retime.length} audio clip is retimed to keep its length in seconds.`,
        `${retime.length} audio clips are retimed to keep their length in seconds.`,
      ),
    );
  }

  const confidence = round(
    (tempo !== null ? 0.7 * clamp01(analysis.bpmConfidence ?? 0.5) : 0) +
      (key ? 0.3 * clamp01(analysis.keyConfidence ?? 0) : tempo !== null ? 0.3 : 0),
    3,
  );
  const parts: string[] = [];
  if (tempo !== null) parts.push(`${formatBpm(tempo)} BPM`);
  // Los nombres de nota de la interfaz («La menor»): esto sale en el aviso y
  // en el historial, al lado de la oferta que ya dice «La menor».
  if (key) parts.push(spanishKeyLabel(key));
  return {
    tempo,
    key,
    retime,
    clipsTouched: retime.length,
    confidence,
    reasons,
    summary: parts.length > 0 ? tr(`Proyecto a ${parts.join(' · ')}`, `Project set to ${parts.join(' · ')}`) : tr('Nada que adoptar', 'Nothing to adopt'),
  };
}

/**
 * El comando del bus que escribe la tonalidad adoptada en el proyecto
 * (`setProjectKey` de `@orbit/core`). La escala sale del modo: el análisis del
 * audio solo distingue mayor y menor, así que «menor» es la menor natural —la
 * del trap y el reggaetón—. `source: 'audio'` deja dicho de dónde salió, para
 * que una detección posterior sepa que puede reemplazarla.
 */
export function projectKeyCommand(key: MatchKey, confidence?: number): Command {
  return {
    type: 'setProjectKey',
    key: {
      root: key.root,
      scale: key.mode === 'minor' ? 'Menor natural' : 'Mayor',
      source: 'audio',
      ...(confidence !== undefined ? { confidence: clamp01(confidence) } : {}),
    },
  };
}

/**
 * Los comandos del modo inverso en UN paso de undo: tempo, retimado de los
 * clips de audio y tonalidad del proyecto. La tonalidad va por
 * `projectKeyCommand` salvo que quien llama pase otro `keyCommand` (o `null`
 * para no escribirla).
 */
export function adoptCommand(
  plan: AdoptPlan,
  options: { keyCommand?: ((key: MatchKey) => Command) | null } = {},
): Command | null {
  const commands: Command[] = [];
  if (plan.tempo !== null) commands.push({ type: 'setTempo', tempo: plan.tempo });
  if (plan.retime.length > 0) commands.push({ type: 'patchClips', patches: plan.retime });
  const keyCommand =
    options.keyCommand === undefined
      ? (key: MatchKey) => projectKeyCommand(key, plan.confidence)
      : options.keyCommand;
  if (plan.key && keyCommand) commands.push(keyCommand(plan.key));
  if (commands.length === 0) return null;
  return { type: 'batch', label: ADOPT_LABEL, commands };
}

// ── ¿Cuadra con el proyecto? ─────────────────────────────────────────────────

/** Lo que el Navegador sabe de un sonido sin volver a medirlo. */
export interface MatchProbe {
  bpm?: number;
  key?: MatchKey | null;
  kind?: MatchKind;
}

export type FitLevel = 'cuadra' | 'cerca' | 'lejos' | 'sin-datos';

export interface ProjectFit {
  level: FitLevel;
  /** Ratio de stretch tras elegir la octava del pulso (1 = mismo tempo). */
  ratio: number | null;
  /** Semitonos por el intervalo más corto (0 en drums o sin tonalidad). */
  semitones: number;
  /** Pasos en la rueda Camelot entre las dos tonalidades (0 = la misma o su relativa). */
  camelotSteps: number | null;
  /** «+2 st · ×1,05», para el distintivo. Vacío sin datos. */
  label: string;
}

/** Distancia BPM que todavía «cuadra» (tras elegir la octava). */
export const FIT_BPM_TOLERANCE = 0.08;

/** Posición en la rueda Camelot (0..11) de una tonalidad; mayor y su relativa comparten número. */
function camelotNumber(key: MatchKey): number {
  // 8B = Do mayor, 8A = La menor; cada quinta suma uno.
  const majorRoot = key.mode === 'major' ? key.root : (key.root + 3) % 12;
  return (((majorRoot * 7) % 12) + 12) % 12;
}

function camelotDistance(a: MatchKey, b: MatchKey): number {
  const d = Math.abs(camelotNumber(a) - camelotNumber(b));
  return Math.min(d, 12 - d);
}

/**
 * ¿Cuadra un sonido con el proyecto? Es la cuenta del distintivo y el filtro
 * «Cuadra con el proyecto» del Navegador, y usa la MISMA aritmética que el
 * cuadre (`nearestOctaveBpm`, `shortestInterval` y la relativa entre modos),
 * así que lo que promete el distintivo es lo que luego hace el cuadre.
 *
 * - `cuadra`: tempo a ≤ 8 % tras la octava y tonalidad igual o a un paso de
 *   Camelot (o un sonido sin tono, como los drums).
 * - `cerca`: el tempo cuadra pero la tonalidad está más lejos (el cuadre la
 *   transpone), o al revés.
 * - `lejos`: ni una cosa ni la otra.
 */
export function projectFit(project: Project, probe: MatchProbe): ProjectFit {
  const projectTempo = project.tempo > 0 ? project.tempo : 120;
  const projectKey = readProjectKey(project);
  const tonal = probe.kind !== 'drums' && probe.kind !== 'percussion';
  let ratio: number | null = null;
  let tempoOk: boolean | null = null;
  if (probe.bpm !== undefined && probe.bpm > 0) {
    ratio = projectTempo / nearestOctaveBpm(probe.bpm, projectTempo);
    tempoOk = Math.abs(ratio - 1) <= FIT_BPM_TOLERANCE;
  }
  let semitones = 0;
  let camelotSteps: number | null = null;
  let keyOk: boolean | null = null;
  if (!tonal) keyOk = true;
  else if (probe.key && projectKey) {
    camelotSteps = camelotDistance(probe.key, projectKey);
    semitones = shortestInterval(rootInMode(probe.key, projectKey.mode), projectKey.root);
    keyOk = camelotSteps <= 1;
  }
  const parts: string[] = [];
  if (semitones !== 0) parts.push(change(semitones, 'st'));
  if (ratio !== null && Math.abs(ratio - 1) >= 0.005) parts.push(`×${num(ratio, 2)}`);
  let level: FitLevel;
  if (tempoOk === null && (keyOk === null || !tonal)) level = 'sin-datos';
  else if ((tempoOk ?? true) && (keyOk ?? true)) level = 'cuadra';
  else if (tempoOk === true || keyOk === true) level = 'cerca';
  else level = 'lejos';
  return { level, ratio, semitones, camelotSteps, label: parts.join(' · ') };
}

// ── Al soltar audio: qué hacer ───────────────────────────────────────────────

/** Preferencia de «Cuadrar al soltar»: se guarda en settings.json. */
export type MatchOnDrop = 'siempre' | 'preguntar' | 'nunca';

export const MATCH_ON_DROP_OPTIONS: readonly { id: MatchOnDrop; label: string; title: string }[] = [
  {
    id: 'siempre',
    label: tr('Cuadrar siempre', 'Always match'),
    title: tr(
      'Un loop que sueltas sobre un proyecto con tempo se cuadra solo (con Deshacer en el aviso)',
      'A loop dropped on a project with a tempo matches itself (with Undo in the notice)',
    ),
  },
  {
    id: 'preguntar',
    label: tr('Preguntar', 'Ask'),
    title: tr(
      'El aviso dice qué cambiaría (BPM, semitonos, dB) y ofrece «Cuadrar» o «Solo tempo»; no se toca nada hasta que lo pulses',
      'The notice says what would change (BPM, semitones, dB) and offers “Match” or “Tempo only”; nothing changes until you click it',
    ),
  },
  {
    id: 'nunca',
    label: tr('Nunca', 'Never'),
    title: tr('El audio entra tal cual; «Cuadrar al proyecto…» sigue en el menú Audio', 'Audio comes in as is; “Match to project…” stays in the Audio menu'),
  },
];

/**
 * Por defecto se PREGUNTA. Antes era «Cuadrar siempre» («que lo haga solo»),
 * y el crítico (C-05) importó su propio beat y le cambió tempo, tono y
 * ganancia sin pedirlo. Quien eligió «Cuadrar siempre» lo tiene guardado en
 * settings.json (`setMatchOnDrop` solo escribe lo que el usuario elige), así
 * que su preferencia se respeta: esto solo cambia lo que ve quien nunca la tocó.
 */
export const DEFAULT_MATCH_ON_DROP: MatchOnDrop = 'preguntar';

/** Lectura saneada de settings.json: cualquier otra cosa es el valor por defecto. */
export function parseMatchOnDrop(raw: unknown): MatchOnDrop {
  return raw === 'siempre' || raw === 'preguntar' || raw === 'nunca' ? raw : DEFAULT_MATCH_ON_DROP;
}

/**
 * ¿Tiene el proyecto material con tempo, aparte de `exceptClipIds`? Un clip
 * de patrón con notas o cualquier otro clip de audio del arreglo activo: con
 * eso, el tempo del proyecto ya es una decisión y el loop nuevo se cuadra a
 * él. Sin nada, el loop es el primero y se ofrece adoptar SU tempo.
 */
export function projectHasTempoMaterial(project: Project, exceptClipIds: readonly string[] = []): boolean {
  const except = new Set(exceptClipIds);
  const active = new Set(
    Object.values(project.playlistTracks)
      .filter((t) => t.arrangementId === project.activeArrangementId)
      .map((t) => t.id),
  );
  for (const clip of Object.values(project.clips)) {
    if (except.has(clip.id) || !active.has(clip.playlistTrackId)) continue;
    if (clip.kind === 'audio') return true;
    if (clip.kind === 'pattern' && clip.patternId) {
      const pattern = project.patterns[clip.patternId];
      if (pattern && Object.values(pattern.notes).some((notes) => notes.length > 0)) return true;
    }
  }
  // Un patrón con notas aún sin colocar también fija el tempo (suena en modo patrón).
  return Object.values(project.patterns).some((p) => Object.values(p.notes).some((n) => n.length > 0));
}

/** ¿El plan no cambiaría nada audible? */
export function matchIsNoop(plan: AutoMatchPlan): boolean {
  return !plan.stretch && plan.pitch === 0 && plan.gainDb === 0 && plan.offsetBeats === 0;
}

export type DropDecision = 'match' | 'ask' | 'offer-adopt' | 'none';

/**
 * Qué hacer con un loop recién soltado e ya analizado. Una sola regla para
 * soltar en la Playlist e «Importar audio», que pasan por la misma tubería.
 */
export function decideOnDrop(input: {
  hasMaterial: boolean;
  mode: MatchOnDrop;
  plan: AutoMatchPlan;
  adopt: AdoptPlan;
}): DropDecision {
  if (!input.hasMaterial) return input.adopt.tempo !== null || input.adopt.key ? 'offer-adopt' : 'none';
  if (input.mode === 'nunca' || matchIsNoop(input.plan)) return 'none';
  return input.mode === 'siempre' ? 'match' : 'ask';
}

/** El plan sin tocar el tono del clip (ni transponer ni deshacer un tono puesto). */
export function withoutPitch(plan: AutoMatchPlan): AutoMatchPlan {
  return { ...plan, semitones: 0, tuningSemitones: 0, pitch: 0, toKey: null, skipPitch: true };
}

/** «Solo tempo»: estirar y llevar el 1 a la barra; ni tono ni ganancia. */
export function tempoOnlyPlan(plan: AutoMatchPlan): AutoMatchPlan {
  return { ...withoutPitch(plan), gainDb: 0 };
}

/** ¿Cuadrar transpondría el clip? (los drums nunca se transponen). */
export function planTransposes(plan: AutoMatchPlan): boolean {
  return !plan.skipPitch && plan.kind !== 'drums' && plan.kind !== 'percussion' && plan.semitones !== 0;
}

/**
 * Lo que se aplica SOLO al soltar con «Cuadrar siempre». Un beat entero
 * (`full`) nunca se transpone sin confirmación: se cuadra a tempo y nivel, y
 * los semitonos quedan como oferta en el aviso (`heldSemitones`).
 */
export function autoDropPlan(plan: AutoMatchPlan): { apply: AutoMatchPlan; heldSemitones: number } {
  if (plan.kind === 'full' && planTransposes(plan)) return { apply: withoutPitch(plan), heldSemitones: plan.semitones };
  return { apply: plan, heldSemitones: 0 };
}

/**
 * Qué parte del cuadre: todo, solo el tempo (y el 1 en la barra), o lo que
 * aplica «Cuadrar siempre» al soltar (todo salvo transponer un beat entero,
 * que queda como oferta en el aviso: `autoDropPlan`).
 */
export type MatchScope = 'all' | 'tempo' | 'auto-drop';

/**
 * El aviso de «Preguntar»: lo medido, lo que cambiaría y las dos salidas
 * («Cuadrar» todo, o «Solo tempo» cuando además se transpondría o se tocaría
 * la ganancia). Lo prueba `test/flow-match-model.test.ts`.
 */
export function askMatchToast(
  name: string,
  description: string,
  plan: AutoMatchPlan,
  project: Project,
): { text: string; actions: { label: string; scope: MatchScope }[] } {
  const changes = matchChangesText(plan, project);
  const head = description ? `«${name}» (${description})` : `«${name}»`;
  const text = changes
    ? tr(`${head}. Cuadrarlo al proyecto cambiaría: ${changes}.`, `${head}. Matching it to the project would change: ${changes}.`)
    : tr(`¿Cuadro ${head} al proyecto?`, `Match ${head} to the project?`);
  const actions: { label: string; scope: MatchScope }[] = [{ label: tr('Cuadrar', 'Match'), scope: 'all' }];
  const tempoOnly = tempoOnlyPlan(plan);
  if (plan.stretch && !matchIsNoop(tempoOnly) && matchChangesText(tempoOnly, project) !== changes) {
    actions.push({ label: tr('Solo tempo', 'Tempo only'), scope: 'tempo' });
  }
  return { text, actions };
}

/** «+2 semitonos», «−1 semitono». */
export function semitonesText(n: number): string {
  const abs = Math.abs(n);
  const sign = n > 0 ? '+' : n < 0 ? '−' : '';
  return abs === 1 ? tr(`${sign}1 semitono`, `${sign}1 semitone`) : tr(`${sign}${abs} semitonos`, `${sign}${abs} semitones`);
}

/**
 * Qué cambiaría el cuadre, en palabras, para PREGUNTAR antes: «tempo 92 → 140
 * BPM · +3 semitonos (La menor → Do menor) · bajado 4,5 dB para igualar
 * volumen». Vacío si no cambia nada audible.
 */
export function matchChangesText(plan: AutoMatchPlan, project: Project): string {
  const tempo = project.tempo > 0 ? project.tempo : 120;
  const parts: string[] = [];
  if (plan.stretch && plan.sourceBpm) {
    parts.push(tr(`tempo ${formatBpm(plan.sourceBpm)} → ${formatBpm(tempo)} BPM`, `tempo ${formatBpm(plan.sourceBpm)} → ${formatBpm(tempo)} BPM`));
  }
  if (planTransposes(plan)) {
    const keys =
      plan.fromKey && plan.toKey ? ` (${spanishKeyLabel(plan.fromKey)} → ${spanishKeyLabel(plan.toKey)})` : '';
    parts.push(`${semitonesText(plan.semitones)}${keys}`);
  }
  if (plan.gainDb !== 0) parts.push(matchGainText(plan.gainDb));
  return parts.join(' · ');
}

/**
 * Lo que hizo la ganancia del cuadre, en palabras: «bajado 8,8 dB para igualar
 * volumen». Un «(-8,8 dB)» suelto no decía de qué eran esos decibelios.
 */
export function matchGainText(gainDb: number): string {
  if (gainDb === 0) return '';
  return gainDb < 0
    ? tr(`bajado ${formatUnit(Math.abs(gainDb), 'dB', 1)} para igualar volumen`, `lowered ${formatUnit(Math.abs(gainDb), 'dB', 1)} to match volume`)
    : tr(`subido ${formatUnit(Math.abs(gainDb), 'dB', 1)} para igualar volumen`, `raised ${formatUnit(Math.abs(gainDb), 'dB', 1)} to match volume`);
}

/** «Cuadrado a 140 BPM y Re menor (+3 st · bajado 4,5 dB para igualar volumen)». */
export function matchToastText(plan: AutoMatchPlan, project: Project): string {
  const tempo = project.tempo > 0 ? project.tempo : 120;
  const bpm = plan.sourceBpm ? `${formatBpm(tempo)} BPM` : null;
  // La tonalidad solo se nombra si de verdad se transpuso: «Cuadrado a 141
  // BPM y Re menor» sin mover un semitono hacía creer que se cambió el tono
  // (C-05). Y el detalle dice cuántos semitonos, con palabras.
  const transposed = planTransposes(plan);
  const key = plan.toKey && transposed ? spanishKeyLabel(plan.toKey) : null;
  const text =
    bpm && key
      ? tr(`Cuadrado a ${bpm} y ${key}`, `Matched to ${bpm} and ${key}`)
      : bpm
        ? tr(`Cuadrado a ${bpm}`, `Matched to ${bpm}`)
        : key
          ? tr(`Cuadrado en ${key}`, `Matched to ${key}`)
          : tr('Cuadrado al proyecto', 'Matched to project');
  const detail: string[] = [];
  if (transposed) detail.push(semitonesText(plan.semitones));
  else if (plan.skipPitch) detail.push(tr('sin transponer', 'not transposed'));
  if (plan.gainDb !== 0) detail.push(matchGainText(plan.gainDb));
  return detail.length > 0 ? `${text} (${detail.join(' · ')})` : text;
}

/**
 * «92 BPM · La menor (8A)»: lo que se midió del loop, con los nombres de nota
 * de la interfaz —los mismos de la oferta y del aviso del cuadre—, para que un
 * mismo aviso no diga «A menor» en el texto y «La menor» en el botón.
 *
 * `bpm` es el tempo YA CORREGIDO de doble o medio tiempo (`plan.sourceBpm` del
 * cuadre, o `adopt.tempo` de la oferta): sin él, un loop medido a 45 decía
 * «45 BPM» justo al lado de «Usar 90,1 BPM», dos números para el mismo pulso.
 * Sin corrección (`null`/ausente) se enseña el BPM medido.
 */
export function loopDescription(summary: AnalysisSummary, bpm?: number | null): string {
  const parts: string[] = [];
  const shown = bpm !== undefined && bpm !== null && bpm > 0 ? bpm : summary.bpm;
  if (shown !== undefined) parts.push(`${formatBpm(shown)} BPM`);
  if (summary.keyRoot !== undefined && summary.keyMode) {
    const key = spanishKeyLabel({ root: summary.keyRoot, mode: summary.keyMode });
    parts.push(summary.camelot ? `${key} (${summary.camelot})` : key);
  }
  return parts.join(' · ');
}

/** «Usar 92 BPM y La menor de este loop para el proyecto». */
export function adoptOfferText(plan: AdoptPlan): string {
  const parts: string[] = [];
  if (plan.tempo !== null) parts.push(`${formatBpm(plan.tempo)} BPM`);
  if (plan.key) parts.push(spanishKeyLabel(plan.key));
  return tr(`Usar ${parts.join(' y ')} de este loop para el proyecto`, `Use this loop’s ${parts.join(' and ')} for the project`);
}
