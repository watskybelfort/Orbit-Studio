/**
 * Qué enseñan las cifras del Analizador y con qué color (DIS-28). Puro.
 *
 * En silencio el medidor da el suelo de su cuenta (−120,7 LUFS, −240 dB): eso no es una
 * medida, es «—». Y el color sale de la distancia al objetivo: estar por debajo no es un
 * error, así que ahí la cifra va en el color del texto.
 */

import { formatNumber } from '@orbit/core';
import { LUFS_TARGET } from '../editors/mixer/meter-scale';
import { isMeasuredLoudness, SILENCE_GATE_LUFS } from '../state/loudness-gate';

export type LoudnessLook = 'none' | 'plain' | 'good' | 'over' | 'clip';

export interface LoudnessFigure {
  text: string;
  look: LoudnessLook;
}

const NONE: LoudnessFigure = { text: '—', look: 'none' };
/** Hasta aquí del objetivo, está en su sitio. */
const NEAR_LU = 1;
/** Pico real que piden las plataformas para que el MP3 no sature. */
const PEAK_CEILING_DB = -1;
/** Lo que abarca la barra. */
export const BAR_MIN_LUFS = -30;

export function lufsFigure(lufs: number | null): LoudnessFigure {
  if (!isMeasuredLoudness(lufs)) return NONE;
  const off = lufs - LUFS_TARGET;
  return { text: formatNumber(lufs, 1), look: off > NEAR_LU ? 'over' : off >= -NEAR_LU ? 'good' : 'plain' };
}

export function peakFigure(db: number): LoudnessFigure {
  if (!(db > SILENCE_GATE_LUFS)) return NONE;
  return { text: formatNumber(db, 1), look: db >= 0 ? 'clip' : db > PEAK_CEILING_DB ? 'over' : 'plain' };
}

/** Dónde cae en la barra, de 0 a 1. */
export function barPosition(lufs: number | null): number {
  if (!isMeasuredLoudness(lufs)) return 0;
  return Math.min(1, Math.max(0, 1 - lufs / BAR_MIN_LUFS));
}
