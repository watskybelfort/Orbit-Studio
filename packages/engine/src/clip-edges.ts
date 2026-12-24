/**
 * Los bordes sueltos de un clip de audio, sin clic (91 §2.2).
 *
 * Al cortar un audio, la onda se queda a medias. Si el trozo de al lado sigue ahí, encajan y no hay nada que hacer;
 * si se mueve, se borra o se silencia, ese borde salta y suena un clic. Aquí se funde solo ese borde, al compilar:
 * no hay campos nuevos, así que ni el archivo ni una sala con otra versión se enteran.
 *
 * Un borde está suelto si no tiene fundido propio, el archivo sigue más allá y ningún clip de la misma pista del
 * mixer continúa ese mismo audio. Un clip que acaba donde acaba su archivo no se toca.
 */

import type { Clip, Project } from '@orbit/core';
import type { TempoChange } from './protocol';
import { secondsAtBeat } from './tempo';

/** El de entrada es corto a propósito: se suele cortar justo en el golpe, y 5 ms se comerían su pegada. */
export const EDGE_IN_SEC = 0.002;
export const EDGE_OUT_SEC = 0.005;
/** Menos de esto antes o después del borde, en el archivo, no cuenta como «sigue». */
const REST_SEC = 0.01;
/** Dos trozos encajan si no se separan más de esto, en beats y en segundos de archivo. */
const JOIN_BEATS = 1e-6;
const JOIN_SEC = 1e-4;

export interface AudioPiece {
  clip: Clip;
  mixerTrack: number;
}

interface Edge {
  start: number;
  end: number;
  from: number;
  to: number;
}

/** Dónde empieza y acaba el clip: en la canción (beats) y en su archivo (segundos). */
function edgeOf(clip: Clip, duration: number, tempoMap: readonly TempoChange[], tempo: number): Edge {
  const end = clip.start + clip.length;
  const from = clip.audioOffset ?? 0;
  const span = clip.audioStretch === true
    ? clip.audioSourceLength ?? Math.max(0, duration - from)
    : secondsAtBeat(tempoMap, end, tempo) - secondsAtBeat(tempoMap, clip.start, tempo);
  return { start: clip.start, end, from, to: from + span };
}

const sameSound = (a: AudioPiece, b: AudioPiece): boolean =>
  a.clip.sampleId === b.clip.sampleId &&
  a.mixerTrack === b.mixerTrack &&
  (a.clip.audioStretch === true) === (b.clip.audioStretch === true) &&
  (a.clip.audioPitch || 0) === (b.clip.audioPitch || 0);

/** Lo que tarda `sec` alrededor de ese beat, en beats. */
function beatsFor(sec: number, beat: number, tempoMap: readonly TempoChange[], tempo: number): number {
  const perBeat = secondsAtBeat(tempoMap, beat + 1e-3, tempo) - secondsAtBeat(tempoMap, beat, tempo);
  return perBeat > 0 ? (sec * 1e-3) / perBeat : 0;
}

/**
 * Fundidos que le faltan a cada pieza, en beats. `all` son todos los audios que suenan, también los que no se
 * renderizan: al consolidar un trozo suelto, el borde que encajaba en la canción tiene que seguir encajando.
 */
export function looseEdges(
  pieces: readonly AudioPiece[],
  all: readonly AudioPiece[],
  project: Pick<Project, 'samples'>,
  tempoMap: readonly TempoChange[],
): { fadeIn: number; fadeOut: number }[] {
  const tempo = tempoMap[0]?.tempo ?? 120;
  const durationOf = (p: AudioPiece): number => project.samples[p.clip.sampleId!]?.duration ?? 0;
  const bySound = new Map<string, { piece: AudioPiece; edge: Edge }[]>();
  for (const piece of all) {
    const key = piece.clip.sampleId!;
    const list = bySound.get(key) ?? [];
    list.push({ piece, edge: edgeOf(piece.clip, durationOf(piece), tempoMap, tempo) });
    bySound.set(key, list);
  }
  return pieces.map((piece) => {
    const { clip } = piece;
    const duration = durationOf(piece);
    const me = edgeOf(clip, duration, tempoMap, tempo);
    const near = (bySound.get(clip.sampleId!) ?? []).filter((o) => o.piece.clip.id !== clip.id && sameSound(o.piece, piece));
    const joins = (aEnd: Edge, bStart: Edge): boolean =>
      Math.abs(aEnd.end - bStart.start) <= JOIN_BEATS && Math.abs(aEnd.to - bStart.from) <= JOIN_SEC;
    const looseIn = !(clip.fadeIn! > 0) && me.from > REST_SEC && !near.some((o) => joins(o.edge, me));
    const looseOut = !(clip.fadeOut! > 0) && me.to < duration - REST_SEC && !near.some((o) => joins(me, o.edge));
    // Un trozo cortísimo no se queda en nada: cada fundido, como mucho un cuarto.
    const cap = clip.length / 4;
    return {
      fadeIn: looseIn ? Math.min(cap, beatsFor(EDGE_IN_SEC, me.start, tempoMap, tempo)) : 0,
      fadeOut: looseOut ? Math.min(cap, beatsFor(EDGE_OUT_SEC, me.end - 2e-3, tempoMap, tempo)) : 0,
    };
  });
}
