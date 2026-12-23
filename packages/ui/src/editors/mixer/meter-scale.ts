/**
 * Escalas del Mixer: el medidor del master en dB, las marcas de los faders y
 * cómo se lee el LUFS del master. Lo que pedía el crítico externo (C-10):
 *
 * - La tira del master no tenía escala: un medidor LINEAL (0..1 de amplitud)
 *   sin una sola marca, donde −6 dB caía a media altura y −20 dB casi en el
 *   suelo. El del master va ahora en dB, de `METER_FLOOR_DB` a 0 dBFS, con
 *   sus marcas.
 * - Los faders no tenían marcas: las de abajo usan el MISMO mapeo que el
 *   `Fader` (`posToGain`/`gainToPos` de `widgets/Fader.tsx`, potencia 1,8), así
 *   que cada marca cae donde el pulgar marca ese valor.
 * - En silencio el master marcaba «-120.7 LUFS» en verde, el color de «bien»,
 *   y parado seguía enseñando el último valor como si sonara. `loudnessReadout`
 *   decide qué se enseña y con qué tono.
 *
 * Puro y sin DOM: se prueba en Node.
 */

import { formatNumber, tr } from '@orbit/core';
import { isMeasuredLoudness } from '../../state/loudness-gate';

// ── Medidor del master, en dB ───────────────────────────────────────────────

/** Suelo del medidor del master. */
export const METER_FLOOR_DB = -60;

/** Marcas del medidor del master (dBFS). */
export const METER_TICKS: readonly number[] = [0, -6, -12, -24, -36, -48];

/** dBFS de una amplitud lineal (−∞ para 0). */
export function linearToDb(x: number): number {
  return x > 0 ? 20 * Math.log10(x) : Number.NEGATIVE_INFINITY;
}

/** Altura (0..1) de un nivel en dBFS en el medidor del master. */
export function meterPosDb(db: number): number {
  if (!(db > METER_FLOOR_DB)) return 0;
  return Math.min(1, (db - METER_FLOOR_DB) / -METER_FLOOR_DB);
}

/** Altura (0..1) de una amplitud lineal en el medidor del master. */
export function meterPos(linear: number): number {
  return meterPosDb(linearToDb(linear));
}

// ── Marcas del fader ────────────────────────────────────────────────────────

/** Exponente del mapeo del `Fader` (`widgets/Fader.tsx`). */
export const FADER_CURVE = 1.8;
/** Ganancia lineal máxima del `Fader` (+6 dB). */
export const FADER_MAX_GAIN = 2;

/** Posición 0..1 del pulgar para una ganancia lineal (= `gainToPos` del Fader). */
export function faderPos(gain: number): number {
  return Math.pow(Math.min(FADER_MAX_GAIN, Math.max(0, gain)) / FADER_MAX_GAIN, 1 / FADER_CURVE);
}

/** Marcas del fader (dB): +6 arriba del todo, 0 donde se para el doble clic. */
export const FADER_TICKS: readonly number[] = [6, 0, -6, -12, -24];

/** Posición 0..1 de una marca de fader en dB. */
export function faderTickPos(db: number): number {
  return faderPos(Math.pow(10, db / 20));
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
