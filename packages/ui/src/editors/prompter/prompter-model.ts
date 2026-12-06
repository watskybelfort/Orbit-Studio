/**
 * Lo que el teleprompter decide sin dibujar nada: qué línea va centrada, cuántas
 * palabras ya se cantaron, qué rango del transcript corresponde a una línea y
 * cómo vuelve a él lo que se escribe, si un drop es una pista, el tamaño de letra.
 *
 * Vive aparte de `Prompter.tsx` por la regla del repo para los tests de UI
 * (CLAUDE.md): el componente se queda con el dibujo y los gestos, y estas reglas
 * —las que una regresión rompería en silencio, como editar la línea equivocada
 * de un clip recortado— se prueban en Vitest sin DOM.
 *
 * Módulo puro: sin React, sin store, sin mutar lo que recibe.
 */

import {
  activeWordAt,
  replaceTranscriptRange,
  shiftTranscriptRange,
  toggleLineBreak,
  type Id,
  type Project,
  type PrompterLine,
  type Transcript,
} from '@orbit/core';
import { TRACK_DRAG_MIME } from './track-drag';

// ── Fuente: qué pista lee ────────────────────────────────────────────────────

export interface PrompterTrackOption {
  id: Id;
  name: string;
  /** Tiene al menos un clip de audio con su sample cargado. */
  hasAudio: boolean;
}

/**
 * Las pistas que se pueden elegir: las del arrangement activo, en el orden en
 * que se ven en la Playlist. Las de otro arrangement no, porque sus clips no
 * suenan en la canción que se está tocando y el teleprompter no avanzaría.
 */
export function prompterTrackOptions(project: Project): PrompterTrackOption[] {
  const withAudio = new Set<Id>();
  for (const clip of Object.values(project.clips)) {
    if (clip.kind === 'audio' && clip.sampleId && project.samples[clip.sampleId]) {
      withAudio.add(clip.playlistTrackId);
    }
  }
  return Object.values(project.playlistTracks)
    .filter((t) => t.arrangementId === project.activeArrangementId)
    .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((t) => ({ id: t.id, name: t.name, hasAudio: withAudio.has(t.id) }));
}

/** ¿El arrastre en curso trae una pista? Solo mira los tipos: en dragover no hay datos. */
export function isTrackDrag(types: readonly string[] | null | undefined): boolean {
  return !!types && Array.from(types).includes(TRACK_DRAG_MIME);
}

/**
 * La pista que se acepta al soltar, o null. Un id que ya no existe (la pista se
 * borró mientras se arrastraba, o el drop viene de otra sesión) no cambia nada:
 * `setPrompterTrack` con un id fantasma dejaría el panel apuntando a la nada.
 */
export function acceptTrackDrop(project: Project, raw: string | null | undefined): Id | null {
  const id = (raw ?? '').trim();
  if (!id) return null;
  return project.playlistTracks[id] ? id : null;
}

// ── Estado de la pista ───────────────────────────────────────────────────────

export type PrompterTrackState =
  /** No hay pista elegida (o la elegida ya no existe). */
  | { kind: 'none' }
  /** La pista no tiene ningún audio. */
  | { kind: 'no-audio' }
  /** Hay audio, pero ninguno tiene letra todavía. */
  | { kind: 'untranscribed'; pending: Id[] }
  /** Hay letra (quizá no en todos los audios: `pending` dice cuáles faltan). */
  | { kind: 'ready'; pending: Id[]; transcribed: Id[] };

/**
 * En qué punto está la pista: decide qué estado vacío pinta el panel. Recibe
 * los samples de audio de la pista (`audioSamplesOfTrack`) para no duplicar esa
 * regla aquí.
 */
export function prompterTrackState(
  project: Project,
  trackId: Id | null | undefined,
  audioSamples: readonly Id[],
): PrompterTrackState {
  if (!trackId || !project.playlistTracks[trackId]) return { kind: 'none' };
  if (audioSamples.length === 0) return { kind: 'no-audio' };
  const transcripts = project.transcripts ?? {};
  const transcribed = audioSamples.filter((id) => transcripts[id] !== undefined);
  const pending = audioSamples.filter((id) => transcripts[id] === undefined);
  if (transcribed.length === 0) return { kind: 'untranscribed', pending };
  return { kind: 'ready', pending, transcribed };
}

// ── Lectura: qué línea, qué palabra ──────────────────────────────────────────

/**
 * La línea que va centrada en `beat`: la que suena; en un hueco entre líneas, la
 * PRÓXIMA (es la que hay que tener delante para entrar a tiempo); pasada la
 * última, la última. -1 si no hay líneas.
 *
 * Recibe el índice activo ya calculado (`activeWordAt` de core) para no repetir
 * la búsqueda que el componente hace igual para resaltar.
 */
export function focusLineIndex(
  lines: readonly PrompterLine[],
  beat: number,
  activeLine: number | null,
): number {
  if (lines.length === 0) return -1;
  if (activeLine !== null && activeLine >= 0 && activeLine < lines.length) return activeLine;
  if (!Number.isFinite(beat)) return 0;
  // Búsqueda binaria: primera línea que empieza después de `beat`.
  let lo = 0;
  let hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid]!.start > beat) hi = mid;
    else lo = mid + 1;
  }
  return lo < lines.length ? lo : lines.length - 1;
}

/**
 * Todo lo que el dibujo necesita saber del playhead, en una pieza comparable:
 * el bucle de requestAnimationFrame la calcula en cada frame y solo re-renderiza
 * cuando cambia (casi nunca: una vez por palabra), no 60 veces por segundo.
 */
export interface PrompterCursor {
  /** Línea que suena, o -1 (hueco o fuera). */
  activeLine: number;
  /** Palabra actual dentro de `activeLine`, o -1. */
  activeWord: number;
  /** Línea centrada (`focusLineIndex`). */
  focus: number;
}

export function prompterCursor(lines: readonly PrompterLine[], beat: number): PrompterCursor {
  const hit = activeWordAt(lines, beat);
  return {
    activeLine: hit?.line ?? -1,
    activeWord: hit?.word ?? -1,
    focus: focusLineIndex(lines, beat, hit ? hit.line : null),
  };
}

export function sameCursor(a: PrompterCursor, b: PrompterCursor): boolean {
  return a.activeLine === b.activeLine && a.activeWord === b.activeWord && a.focus === b.focus;
}

export type LineTone = 'past' | 'active' | 'next' | 'future';

/**
 * El tono de cada línea respecto de la centrada: las pasadas atenuadas, la
 * siguiente visible (para leerla antes de llegar), el resto en tono normal.
 * Si la centrada aún no ha empezado (hueco), es ella la que va como `next`: no
 * se pinta como cantándose algo que todavía no suena.
 */
export function lineTone(index: number, focus: number, focusIsActive: boolean): LineTone {
  if (focus < 0) return 'future';
  if (index < focus) return 'past';
  if (index === focus) return focusIsActive ? 'active' : 'next';
  if (index === focus + 1 && focusIsActive) return 'next';
  return 'future';
}

/**
 * Cuántas palabras de la línea ya se cantaron en `beat` (karaoke): las que ya
 * EMPEZARON, la actual incluida. Antes de la línea, 0; pasada, todas.
 */
export function sungWordCount(line: PrompterLine, beat: number): number {
  if (!Number.isFinite(beat) || beat < line.start) return 0;
  if (beat >= line.end) return line.words.length;
  let n = 0;
  for (const word of line.words) {
    if (word.start <= beat) n++;
    else break;
  }
  return n;
}

/**
 * El `scrollTop` que deja el centro de una línea a `anchor` (0..1) del alto
 * visible. 0.35 y no 0.5: lo que viene detrás importa más que lo ya cantado, así
 * que la línea va algo por encima del centro y deja ver más de las siguientes.
 */
export function scrollTopFor(
  lineTop: number,
  lineHeight: number,
  viewportHeight: number,
  anchor = 0.35,
): number {
  return Math.max(0, Math.round(lineTop + lineHeight / 2 - viewportHeight * anchor));
}

/** Tras un scroll a mano, el autoscroll espera esto antes de volver a mandar. */
export const MANUAL_SCROLL_HOLD_MS = 4000;

export function autoscrollPaused(lastManualAt: number, now: number, holdMs = MANUAL_SCROLL_HOLD_MS): boolean {
  return now - lastManualAt < holdMs;
}

// ── Edición ──────────────────────────────────────────────────────────────────

/**
 * Lo que se edita de una línea: su sample, el rango `[from, to)` en
 * `transcript.words` y su texto. Los índices salen de `word.index` (índices del
 * TRANSCRIPT del sample), no de la posición en la línea: un clip que muestra solo
 * la segunda mitad del audio tiene líneas cuyo primer índice no es 0, y editar
 * "desde 0" reescribiría una línea que ni se ve.
 */
export interface LineTarget {
  sampleId: Id;
  from: number;
  to: number;
  text: string;
}

/**
 * Clave estable de una línea para React y para recordar cuál se edita o está
 * seleccionada: clip + primera palabra. Dos clips del mismo audio repiten
 * palabras (mismos índices), así que el clip tiene que ir en la clave.
 */
export function lineKey(line: PrompterLine): string {
  return `${line.clipId}:${line.words[0]?.index ?? -1}`;
}

export function lineEditTarget(line: PrompterLine): LineTarget | null {
  const first = line.words[0];
  if (!first) return null;
  let from = first.index;
  let to = first.index + 1;
  for (const word of line.words) {
    from = Math.min(from, word.index);
    to = Math.max(to, word.index + 1);
  }
  return { sampleId: first.sampleId, from, to, text: line.words.map((w) => w.text).join(' ') };
}

/**
 * Una línea recortada por el borde de un clip deja fuera palabras del transcript
 * que están en la misma "línea" lógica. La edición reemplaza solo lo que se ve,
 * que es lo que el usuario está leyendo y corrigiendo.
 */
export function applyLineEdit(t: Transcript, target: LineTarget, text: string): Transcript {
  return replaceTranscriptRange(t, target.from, target.to, text);
}

export function deleteLine(t: Transcript, target: LineTarget): Transcript {
  return replaceTranscriptRange(t, target.from, target.to, '');
}

/** Adelantar/atrasar una línea entera (segundos del sample). */
export const LINE_NUDGE_SECONDS = 0.1;

export function nudgeLine(t: Transcript, target: LineTarget, deltaSeconds: number): Transcript {
  return shiftTranscriptRange(t, target.from, target.to, deltaSeconds);
}

/**
 * ¿Se puede unir con la siguiente? Solo si la línea termina en un salto de letra
 * (`br`) y hay palabra detrás: las líneas que se cortan por cambio de CLIP no
 * tienen un salto que quitar.
 */
export function canJoinWithNext(t: Transcript, target: LineTarget): boolean {
  const last = t.words[target.to - 1];
  return last?.br === true && target.to < t.words.length;
}

export function joinWithNext(t: Transcript, target: LineTarget): Transcript {
  return canJoinWithNext(t, target) ? toggleLineBreak(t, target.to - 1) : { ...t, words: t.words.map((w) => ({ ...w })) };
}

/** mergeKey para que varios clics de ‹/› sobre la misma línea sean un solo undo. */
export function nudgeMergeKey(target: LineTarget): string {
  return `prompter-nudge:${target.sampleId}:${target.from}:${target.to}`;
}

// ── Toda la letra ────────────────────────────────────────────────────────────

/** La letra entera de un sample, una línea por renglón (los `br` son saltos). */
export function fullLyricsText(t: Transcript): string {
  let out = '';
  t.words.forEach((word, i) => {
    out += word.text;
    if (i < t.words.length - 1) out += word.br === true ? '\n' : ' ';
  });
  return out;
}

/**
 * Lo escrito en "toda la letra" de vuelta al transcript: reemplaza todas las
 * palabras y reparte de nuevo los tiempos sobre el tramo que ocupaba la letra
 * (por eso el panel lo avisa). Sin cambios en el texto, devuelve null: guardar
 * sin tocar nada no puede borrar los tiempos finos que dio Whisper.
 */
export function replaceFullLyrics(t: Transcript, text: string): Transcript | null {
  if (normalizeLyrics(text) === normalizeLyrics(fullLyricsText(t))) return null;
  return replaceTranscriptRange(t, 0, t.words.length, text);
}

/** Espacios y renglones vacíos fuera: lo que cuenta es palabra y salto. */
function normalizeLyrics(text: string): string {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/).filter(Boolean).join(' '))
    .filter((l) => l.length > 0)
    .join('\n');
}

/** Igual que `replaceFullLyrics` pero para una línea: sin cambios, null. */
export function lineEditResult(t: Transcript, target: LineTarget, text: string): Transcript | null {
  if (normalizeLyrics(text) === normalizeLyrics(target.text)) return null;
  return applyLineEdit(t, target, text);
}

// ── Tamaño de letra ──────────────────────────────────────────────────────────

export const FONT_SCALE_KEY = 'orbit.prompter.fontScale';
export const FONT_SCALE_MIN = 0.6;
export const FONT_SCALE_MAX = 2.6;
export const FONT_SCALE_STEP = 0.1;
export const FONT_SCALE_DEFAULT = 1;

/** Acota y redondea a la décima (sin residuos de coma flotante en localStorage). */
export function clampFontScale(value: number): number {
  if (!Number.isFinite(value)) return FONT_SCALE_DEFAULT;
  const v = Math.min(FONT_SCALE_MAX, Math.max(FONT_SCALE_MIN, value));
  return Math.round(v * 10) / 10;
}

/** Lo guardado en localStorage, o el de fábrica si falta o es basura. */
export function parseFontScale(raw: string | null | undefined): number {
  if (raw === null || raw === undefined || raw.trim() === '') return FONT_SCALE_DEFAULT;
  const n = Number(raw);
  return Number.isFinite(n) ? clampFontScale(n) : FONT_SCALE_DEFAULT;
}

export function stepFontScale(value: number, direction: 1 | -1): number {
  return clampFontScale(value + direction * FONT_SCALE_STEP);
}
