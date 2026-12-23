/**
 * Escalas del Mixer: las marcas en dB y cómo se lee el LUFS del master. Lo que pedía el
 * crítico externo (C-10):
 *
 * - Las marcas usan la misma ley que el fader y que los medidores (`widgets/fader-law.ts`):
 *   cada una cae donde el pulgar y la barra marcan ese valor.
 * - En silencio el master marcaba «-120.7 LUFS» en verde, el color de «bien»,
 *   y parado seguía enseñando el último valor como si sonara. `loudnessReadout`
 *   decide qué se enseña y con qué tono.
 *
 * Puro y sin DOM: se prueba en Node.
 */

import { formatNumber, tr } from '@orbit/core';
import { isMeasuredLoudness } from '../../state/loudness-gate';
import { gainToPos } from '../../widgets/fader-law';

// ── Marcas del fader y de los medidores ─────────────────────────────────────

/** Marcas del fader (dB): +6 arriba del todo, 0 donde se para el doble clic. */
export const FADER_TICKS: readonly number[] = [6, 0, -6, -12, -24, -48];

/** Posición 0..1 de una marca de fader en dB. */
export function faderTickPos(db: number): number {
  return gainToPos(Math.pow(10, db / 20));
}

/**
 * Rótulo de una marca: «+6», «0», «−12». El negativo lleva el signo menos
 * tipográfico (U+2212), no el guion: al lado de la raya de la marca, «-12»
 * se leía «--12» (crítico externo N-04), y el guion es además más corto que
 * el «+», así que la columna no quedaba alineada.
 */
export function tickLabel(db: number): string {
  return db > 0 ? `+${db}` : db < 0 ? `−${-db}` : '0';
}

// ── LUFS del master ─────────────────────────────────────────────────────────

/** Tono de un número de LUFS: en rango, pasado de -14, apagado o sin medida. */
export type LoudnessTone = 'ok' | 'hot' | 'idle' | 'none';

export interface LoudnessReadout {
  /** Integrado (toda la reproducción): el que se compara con -14. */
  integrated: { text: string; tone: LoudnessTone };
  /** Corto plazo (3 s): lo que suena ahora. Solo sonando. */
  shortTerm: { text: string; tone: LoudnessTone };
  title: string;
}

export interface LoudnessInput {
  integrated: number | null;
  shortTerm: number | null;
  /** El tap mira otra pista: lo de arriba es una lectura congelada. */
  stale: boolean;
  /** Suena el transporte. */
  playing: boolean;
}

/** Objetivo de streaming del proyecto (masters a -14 LUFS). */
export const LUFS_TARGET = -14;

function fmt(v: number): string {
  return formatNumber(v, 1);
}

/**
 * Qué enseña el LUFS del master. Reglas:
 * - Por debajo de la puerta de silencio (−70) no hay medida: «—», nunca
 *   «-120.7», y nunca en verde.
 * - El integrado se distingue del corto plazo: dos números con su rótulo.
 * - Parado, el integrado es «el de la última reproducción», en gris; el corto
 *   plazo no existe (no suena nada): «—».
 * - Con el tap en otra pista, todo lo que hay está congelado: gris.
 */
export function loudnessReadout(input: LoudnessInput): LoudnessReadout {
  const live = input.playing && !input.stale;
  const integratedMeasured = isMeasuredLoudness(input.integrated);
  const shortMeasured = live && isMeasuredLoudness(input.shortTerm);
  const integrated = integratedMeasured
    ? {
        text: fmt(input.integrated as number),
        tone: (live ? ((input.integrated as number) > LUFS_TARGET ? 'hot' : 'ok') : 'idle') as LoudnessTone,
      }
    : { text: '—', tone: 'none' as LoudnessTone };
  const shortTerm = shortMeasured
    ? { text: fmt(input.shortTerm as number), tone: ((input.shortTerm as number) > LUFS_TARGET ? 'hot' : 'ok') as LoudnessTone }
    : { text: '—', tone: 'none' as LoudnessTone };
  const title = input.stale
    ? tr(
        'LUFS del master — en pausa: hay un espectro de otra pista abierto (el tap del kernel solo puede mirar una pista a la vez)',
        'Master LUFS — paused: another track has a spectrum open (the kernel tap can only watch one track at a time)',
      )
    : !input.playing
      ? integratedMeasured
        ? tr(
            'LUFS integrado de la última reproducción (parado). Dale a play para medir en vivo — objetivo de streaming: −14 LUFS',
            'Integrated LUFS of the last playback (stopped). Press play to measure live — streaming target: −14 LUFS',
          )
        : tr('LUFS del master: sin medida (no ha sonado nada). Objetivo de streaming: −14 LUFS', 'Master LUFS: no reading (nothing has played). Streaming target: −14 LUFS')
      : tr(
          'LUFS del master en vivo — I: integrado (toda la reproducción, el que cuenta para −14) · C: corto plazo (últimos 3 s)',
          'Live master LUFS — I: integrated (whole playback, the one that counts for −14) · S: short-term (last 3 s)',
        );
  return { integrated, shortTerm, title };
}
