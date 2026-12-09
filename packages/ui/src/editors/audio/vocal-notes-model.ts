/**
 * Vista de notas de voz («Melodyne ligero»): la aritmética, sin React ni DOM.
 *
 * El canvas de `VocalNotesView.tsx` pinta tres cosas sobre el tiempo del sample
 * ORIGINAL (el de la afinación, `TunedNote.start/end` van en sus segundos):
 *
 * - la curva de tono detectada (cents MIDI por frame; un hueco donde no hay voz);
 * - cada nota detectada, a la altura de su centro (`detectedCents`);
 * - su destino (`targetKey`), que se arrastra en vertical a otra nota.
 *
 * Todo lo que una regresión podría romper en silencio —qué nota coge un clic,
 * a qué semitono cae un arrastre, cómo se mide lo afinada que quedó una toma—
 * vive aquí y se prueba en `test/vocal-notes-model.test.ts`.
 */

import { midiNoteName, type TunedNote } from '@orbit/core';

/** Curva de tono en cents MIDI (6900 = La 440). `NaN` = frame sin voz. */
export interface PitchCurve {
  cents: Float32Array;
  /** Segundos entre frames. */
  hopSec: number;
  /** Segundo del frame 0. */
  offsetSec: number;
}

/** De la pista del detector (`detectPitchTrack`) a curva en cents. */
export function curveFromTrack(track: {
  f0: Float32Array;
  hop: number;
  offset: number;
  sampleRate: number;
}): PitchCurve {
  const cents = new Float32Array(track.f0.length);
  for (let i = 0; i < cents.length; i++) {
    const hz = track.f0[i]!;
    cents[i] = hz > 0 ? 6900 + 1200 * Math.log2(hz / 440) : NaN;
  }
  return { cents, hopSec: track.hop / track.sampleRate, offsetSec: track.offset / track.sampleRate };
}

/** Segundo del frame `i`. */
export function curveTime(curve: PitchCurve, i: number): number {
  return curve.offsetSec + i * curve.hopSec;
}

// ── Vista ────────────────────────────────────────────────────────────────────

export interface NotesView {
  /** Segundos visibles [t0, t1]. */
  t0: number;
  t1: number;
  /** Cents visibles [lo, hi] (abajo, arriba). */
  lo: number;
  hi: number;
  width: number;
  height: number;
}

/** Margen por arriba y por abajo de lo cantado, en cents. */
const VIEW_PAD_CENTS = 250;
/** Una octava como mínimo: con menos, una nota parece un salto enorme. */
const MIN_SPAN_CENTS = 1200;

/**
 * Encuadre que cabe todo: las notas, sus destinos y la curva, con margen. El
 * tiempo va de 0 a `duration` (el sample entero: la vista es del ORIGINAL, no de
 * la ventana recortada del clip).
 */
export function fitNotesView(
  notes: readonly Pick<TunedNote, 'detectedCents' | 'targetKey'>[],
  curve: PitchCurve | null,
  duration: number,
  width: number,
  height: number,
): NotesView {
  let lo = Infinity;
  let hi = -Infinity;
  for (const n of notes) {
    lo = Math.min(lo, n.detectedCents, n.targetKey * 100);
    hi = Math.max(hi, n.detectedCents, n.targetKey * 100);
  }
  if (curve) {
    for (let i = 0; i < curve.cents.length; i++) {
      const c = curve.cents[i]!;
      if (!Number.isFinite(c)) continue;
      if (c < lo) lo = c;
      if (c > hi) hi = c;
    }
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    // Nada que encuadrar: la voz de pecho media (Do3–Do5).
    lo = 4800;
    hi = 7200;
  }
  lo -= VIEW_PAD_CENTS;
  hi += VIEW_PAD_CENTS;
  if (hi - lo < MIN_SPAN_CENTS) {
    const mid = (hi + lo) / 2;
    lo = mid - MIN_SPAN_CENTS / 2;
    hi = mid + MIN_SPAN_CENTS / 2;
  }
  return { t0: 0, t1: Math.max(1e-3, duration), lo, hi, width: Math.max(1, width), height: Math.max(1, height) };
}

export function timeToX(view: NotesView, sec: number): number {
  return ((sec - view.t0) / (view.t1 - view.t0)) * view.width;
}

export function xToTime(view: NotesView, x: number): number {
  return view.t0 + (x / view.width) * (view.t1 - view.t0);
}

export function centsToY(view: NotesView, cents: number): number {
  return view.height - ((cents - view.lo) / (view.hi - view.lo)) * view.height;
}

export function yToCents(view: NotesView, y: number): number {
  return view.lo + ((view.height - y) / view.height) * (view.hi - view.lo);
}

/** Altura en px de un semitono en esta vista. */
export function semitonePx(view: NotesView): number {
  return (100 / (view.hi - view.lo)) * view.height;
}

/** Las filas de semitono visibles (para la rejilla), de abajo a arriba. */
export function semitoneRows(
  view: NotesView,
  scalePcs?: readonly number[] | null,
): { key: number; y: number; inScale: boolean; isC: boolean }[] {
  const out: { key: number; y: number; inScale: boolean; isC: boolean }[] = [];
  const first = Math.max(0, Math.ceil(view.lo / 100));
  const last = Math.min(127, Math.floor(view.hi / 100));
  for (let key = first; key <= last; key++) {
    const pc = key % 12;
    out.push({
      key,
      y: centsToY(view, key * 100),
      inScale: scalePcs ? scalePcs.includes(pc) : true,
      isC: pc === 0,
    });
  }
  return out;
}

// ── Notas ────────────────────────────────────────────────────────────────────

/** Una nota ya puesta en pantalla. */
export interface NoteBox {
  id: string;
  x0: number;
  x1: number;
  /** Centro de lo cantado. */
  yDetected: number;
  /** Centro del destino. */
  yTarget: number;
  targetKey: number;
  detectedCents: number;
  bypass: boolean;
  locked: boolean;
}

export function noteBoxes(notes: readonly TunedNote[], view: NotesView): NoteBox[] {
  return notes.map((n) => ({
    id: n.id,
    x0: timeToX(view, n.start),
    x1: timeToX(view, n.end),
    yDetected: centsToY(view, n.detectedCents),
    yTarget: centsToY(view, n.targetKey * 100),
    targetKey: n.targetKey,
    detectedCents: n.detectedCents,
    bypass: n.bypass === true,
    locked: n.locked === true,
  }));
}

/**
 * Qué nota cae bajo el puntero. Gana el DESTINO (es lo que se arrastra); si el
 * clic está sobre la barra de lo cantado, también vale: se coge su destino.
 * Con varias candidatas, la más cercana en vertical.
 */
export function hitNote(boxes: readonly NoteBox[], x: number, y: number, view: NotesView): NoteBox | null {
  const half = Math.max(5, semitonePx(view) / 2);
  let best: NoteBox | null = null;
  let bestDist = Infinity;
  for (const b of boxes) {
    if (x < b.x0 - 2 || x > b.x1 + 2) continue;
    const dTarget = Math.abs(y - b.yTarget);
    const dDetected = Math.abs(y - b.yDetected);
    const d = Math.min(dTarget, dDetected);
    if (d > half) continue;
    if (d < bestDist) {
      bestDist = d;
      best = b;
    }
  }
  return best;
}

/**
 * Destino tras arrastrar de `startY` a `y`: se mueve por semitonos enteros
 * (lo que se arrastra es la NOTA destino, no la afinación fina) y se acota a
 * MIDI 0..127.
 */
export function dragTargetKey(view: NotesView, startKey: number, startY: number, y: number): number {
  const steps = Math.round((yToCents(view, y) - yToCents(view, startY)) / 100);
  return Math.max(0, Math.min(127, startKey + steps));
}

/** «La3 (+35 ¢)»: nombre de la nota cantada y cuánto se aparta. */
export function describeSung(detectedCents: number): string {
  const key = Math.round(detectedCents / 100);
  const off = Math.round(detectedCents - key * 100);
  const sign = off > 0 ? '+' : off < 0 ? '−' : '±';
  return `${midiNoteName(key)} (${sign}${Math.abs(off)} ¢)`;
}

/** Nombre de la nota destino («La3»), en la convención del Piano Roll. */
export function targetName(key: number): string {
  return midiNoteName(key);
}

// ── Curva en pantalla ────────────────────────────────────────────────────────

/**
 * La curva como polilíneas `[x0, y0, x1, y1, …]`, una por tramo con voz, con un
 * punto por píxel como mucho (una toma de 3 min tiene ~30 000 frames y la vista
 * unos 800 px). Dentro de un píxel se queda la media: el vibrato se ve, el ruido
 * del detector no.
 */
export function curvePolylines(curve: PitchCurve, view: NotesView): number[][] {
  const lines: number[][] = [];
  let current: number[] | null = null;
  let col = -1;
  let sum = 0;
  let count = 0;
  const flush = () => {
    if (count === 0 || col < 0) return;
    if (!current) {
      current = [];
      lines.push(current);
    }
    current.push(col + 0.5, centsToY(view, sum / count));
    sum = 0;
    count = 0;
  };
  for (let i = 0; i < curve.cents.length; i++) {
    const c = curve.cents[i]!;
    const x = timeToX(view, curveTime(curve, i));
    if (x < 0 || x > view.width) continue;
    if (!Number.isFinite(c)) {
      flush();
      current = null;
      col = -1;
      continue;
    }
    const px = Math.floor(x);
    if (px !== col) {
      flush();
      col = px;
    }
    sum += c;
    count++;
  }
  flush();
  return lines.filter((l) => l.length >= 2);
}

// ── Medida: ¿quedó afinada? ──────────────────────────────────────────────────

/**
 * Error de centro por nota, en cents: la mediana de |tono − destino| en el
 * `centerFraction` central de cada nota (fuera quedan el ataque y la caída, que
 * son portamento y no afinación). `NaN` si la nota no tiene frames con voz.
 * Es la misma medida antes y después de afinar: así «33 → 1 cents» compara lo
 * mismo.
 */
export function noteCenterErrors(
  curve: PitchCurve,
  notes: readonly Pick<TunedNote, 'start' | 'end' | 'targetKey'>[],
  centerFraction = 0.6,
): number[] {
  return notes.map((n) => {
    const margin = ((n.end - n.start) * (1 - centerFraction)) / 2;
    const from = n.start + margin;
    const to = n.end - margin;
    const first = Math.max(0, Math.ceil((from - curve.offsetSec) / curve.hopSec));
    const last = Math.min(curve.cents.length - 1, Math.floor((to - curve.offsetSec) / curve.hopSec));
    const values: number[] = [];
    for (let i = first; i <= last; i++) {
      const c = curve.cents[i]!;
      if (Number.isFinite(c)) values.push(c);
    }
    if (values.length === 0) return NaN;
    values.sort((a, b) => a - b);
    const mid = values.length >> 1;
    const median = values.length % 2 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
    return Math.abs(median - n.targetKey * 100);
  });
}

/** Media de lo que no es `NaN` (0 si no queda nada). */
export function meanFinite(values: readonly number[]): number {
  let sum = 0;
  let n = 0;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    sum += v;
    n++;
  }
  return n ? sum / n : 0;
}

/**
 * Un gesto = un paso de undo. El `mergeKey` lleva QUÉ se toca (destino o
 * corrección) además de la nota: el store, al fusionar, conserva el inverso del
 * PRIMER parche y el comando del último, así que un doble clic (bypass) y una
 * flecha (destino) sobre la misma nota dentro de la ventana de fusión no pueden
 * compartir clave —el undo devolvería solo el bypass y el redo solo el destino—.
 */
export function tuneNoteMergeKey(
  clipId: string,
  noteId: string,
  patch: { targetKey?: number; bypass?: boolean; locked?: boolean },
): string {
  return `tune:${clipId}:${noteId}:${patch.bypass !== undefined ? 'bypass' : 'key'}`;
}

// ── Vista previa: qué va a corregir, antes de aplicar ────────────────────────

/** Una nota más corta que esto no se propone (es un ataque o un ruido). */
const PREVIEW_MIN_NOTE_SEC = 0.08;
/** Frames seguidos en otro semitono que hacen falta para cambiar de nota. */
const PREVIEW_HOLD_FRAMES = 3;
/** Tope de notas de la vista previa (`MAX_TUNED_NOTES` del modelo, en pequeño). */
const PREVIEW_MAX_NOTES = 2000;

/** La nota MIDI de la escala más cercana a `cents` (sin escala, la cromática). */
export function nearestScaleKey(cents: number, scalePcs?: readonly number[] | null): number {
  const base = Math.round(cents / 100);
  if (!scalePcs || scalePcs.length === 0) return Math.max(0, Math.min(127, base));
  let best = base;
  let bestDist = Infinity;
  for (let d = -6; d <= 6; d++) {
    const k = base + d;
    if (k < 0 || k > 127) continue;
    if (!scalePcs.includes(((k % 12) + 12) % 12)) continue;
    const dist = Math.abs(k * 100 - cents);
    if (dist < bestDist) {
      bestDist = dist;
      best = k;
    }
  }
  return Math.max(0, Math.min(127, best));
}

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  const mid = values.length >> 1;
  return values.length % 2 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
}

/**
 * Las notas que se ven ANTES de afinar: la curva de la toma partida en notas
 * (un tramo con voz que se queda en el mismo semitono; un cambio cuenta cuando
 * dura `PREVIEW_HOLD_FRAMES`) y, para cada una, su destino en la escala de la
 * tonalidad que se va a usar. Es una vista previa: «Aplicar» elige los destinos
 * también con los acordes del tema, así que alguna nota puede caer en otra
 * vecina; lo que se ve aquí es la escala, que es lo que manda casi siempre.
 */
export function previewTuneNotes(
  curve: PitchCurve,
  scalePcs?: readonly number[] | null,
): TunedNote[] {
  const notes: TunedNote[] = [];
  let startFrame = -1;
  let semitone = 0;
  let pending = 0;
  let frames: number[] = [];
  const close = (endFrame: number) => {
    if (startFrame < 0 || frames.length === 0) return;
    const start = curveTime(curve, startFrame);
    const end = curveTime(curve, endFrame);
    if (end - start >= PREVIEW_MIN_NOTE_SEC && notes.length < PREVIEW_MAX_NOTES) {
      const detected = median(frames.slice());
      notes.push({
        id: `vista-${notes.length}`,
        start,
        end,
        detectedCents: detected,
        targetKey: nearestScaleKey(detected, scalePcs),
      });
    }
    startFrame = -1;
    frames = [];
    pending = 0;
  };
  for (let i = 0; i < curve.cents.length; i++) {
    const c = curve.cents[i]!;
    if (!Number.isFinite(c)) {
      close(i);
      continue;
    }
    const st = Math.round(c / 100);
    if (startFrame < 0) {
      startFrame = i;
      semitone = st;
      frames = [c];
      continue;
    }
    if (st === semitone) {
      pending = 0;
      frames.push(c);
      continue;
    }
    pending++;
    if (pending >= PREVIEW_HOLD_FRAMES) {
      // El cambio se sostuvo: la nota anterior acaba donde empezó el cambio.
      const changeAt = i - pending + 1;
      const kept = frames.length - (pending - 1);
      frames = frames.slice(0, Math.max(1, kept));
      close(changeAt);
      startFrame = changeAt;
      semitone = st;
      frames = [];
      for (let j = changeAt; j <= i; j++) {
        const cj = curve.cents[j]!;
        if (Number.isFinite(cj)) frames.push(cj);
      }
    } else {
      frames.push(c);
    }
  }
  close(curve.cents.length);
  return notes;
}
