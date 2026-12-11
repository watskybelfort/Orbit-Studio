/**
 * El afinador del panel del Autotune: qué nota se canta y a cuántos cents está
 * de la nota objetivo. Módulo puro; lo prueba `test/autotune-tuner.test.ts`.
 */

import { midiNoteName } from '@orbit/core';
import type { TunePoint } from './tune-history';

/** Tope de la aguja (cents a cada lado). */
export const NEEDLE_RANGE_CENTS = 50;

/** Dentro de esto se considera afinado (cents). */
export const IN_TUNE_CENTS = 5;

export interface TunerReading {
  /** Nombre de la nota objetivo («La4»). */
  note: string;
  /** Nota objetivo (MIDI entero). */
  targetMidi: number;
  /** Entrada − objetivo, en cents (sin acotar). */
  cents: number;
  /** Posición de la aguja, −1..1 (acotada a ±`NEEDLE_RANGE_CENTS`). */
  needle: number;
  inTune: boolean;
}

/**
 * Lectura del afinador para un punto con voz. Sin objetivo válido (modo MIDI
 * sin notas, por ejemplo) se compara con el semitono más cercano a la entrada.
 */
export function tunerReading(point: Pick<TunePoint, 'input' | 'target'> | null): TunerReading | null {
  if (!point || !Number.isFinite(point.input)) return null;
  const target = Number.isFinite(point.target) ? Math.round(point.target) : Math.round(point.input);
  const cents = (point.input - target) * 100;
  const clamped = Math.max(-NEEDLE_RANGE_CENTS, Math.min(NEEDLE_RANGE_CENTS, cents));
  return {
    note: midiNoteName(target),
    targetMidi: target,
    cents,
    needle: clamped / NEEDLE_RANGE_CENTS,
    inTune: Math.abs(cents) <= IN_TUNE_CENTS,
  };
}

/** «+12 ct», «−3 ct», «0 ct». */
export function formatCents(cents: number): string {
  const r = Math.round(cents);
  if (r === 0) return '0 ct';
  return `${r > 0 ? '+' : '−'}${Math.abs(r)} ct`;
}
