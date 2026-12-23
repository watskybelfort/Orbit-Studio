/**
 * Los cortes de sonido de una toma, dichos al terminarla (REN-05): dónde caen en
 * la canción, para ir a escucharlos antes de seguir cantando.
 *
 * Un corte llega en segundos del WAV. Lo que se oye son sus piezas: sin la
 * cuenta atrás, sin la cola de silencio y, dando vueltas, una por vuelta.
 */

import { beatsInBar, tr, type TimeSig } from '@orbit/core';
import { barLabel } from './record-plan';

export interface TakeCut {
  /** En qué segundo del WAV. */
  second: number;
  /** Cuántos huecos fueron (`AudioCut.times`). */
  times: number;
}

export interface TakePiece {
  /** Dónde está en la canción y cuánto dura, en beats. */
  start: number;
  length: number;
  /** En qué segundo del WAV empieza. */
  audioOffset: number;
}

export interface TakeCutsNotice {
  text: string;
  /** Beat desde el que escucharlo. null: cae en una vuelta que quedó callada. */
  listenFrom: number | null;
}

export function takeCutsNotice(cuts: readonly TakeCut[], pieces: readonly TakePiece[], tempo: number, timeSig: TimeSig): TakeCutsNotice | null {
  const beatSec = 60 / tempo;
  const heard = cuts.flatMap(({ second, times }) => {
    const pass = pieces.findIndex((p) => second >= p.audioOffset && second < p.audioOffset + p.length * beatSec);
    const piece = pieces[pass];
    return piece ? [{ pass, times, beat: piece.start + (second - piece.audioOffset) / beatSec }] : [];
  });
  const first = heard[0];
  if (!first) return null;

  const total = heard.reduce((sum, cut) => sum + cut.times, 0);
  const bar = barLabel(first.beat, timeSig);
  const where = pieces.length > 1
    ? tr(`la vuelta ${first.pass + 1}, ${bar}`, `pass ${first.pass + 1}, ${bar}`)
    : tr(`el ${bar}`, bar);
  const text = total === 1
    ? tr(`Hubo un corte de sonido en ${where}. Escúchalo antes de seguir.`, `The sound dropped out at ${where}. Listen to it before you go on.`)
    : tr(`Hubo ${total} cortes de sonido, el primero en ${where}. Escúchalos antes de seguir.`, `The sound dropped out ${total} times, first at ${where}. Listen to them before you go on.`);

  // De las vueltas suena la última.
  if (first.pass !== pieces.length - 1) return { text, listenFrom: null };
  const barBeats = beatsInBar(timeSig);
  const barBefore = (Math.floor(first.beat / barBeats) - 1) * barBeats;
  return { text, listenFrom: Math.max(pieces[first.pass]!.start, barBefore) };
}
