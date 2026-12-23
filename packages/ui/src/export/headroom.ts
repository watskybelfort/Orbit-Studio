/**
 * Margen para seguir mezclando y aviso de muestras recortadas.
 *
 * El render offline sale en float sin recortar (el kernel no limita el
 * master), pero `encodeWav` —y los demás códecs— acotan a ±1 al escribir: un
 * master que pasa de 0 dBFS se recorta en el archivo SIN decir nada. Es lo que
 * vio el crítico (C-03): «Para seguir en FL» sacaba un WAV con el pico a
 * 0,00 dBFS y 1908 muestras a fondo de escala.
 *
 * Para FL se elige **bajar la mezcla hasta que el pico quede en −6 dBFS** (y
 * solo si pasa de ahí), no «float 32 sin limitar»:
 *   · `encodeWav` acota a ±1 también en float, así que un WAV de 32 bits
 *     recortaría igual; el margen se consigue de verdad solo bajando la
 *     ganancia antes de codificar.
 *   · −6 dBFS es el margen que se pide al pasar una mezcla para mezclar o
 *     masterizar: deja sitio para el limitador de FL sin que el productor
 *     tenga que tocar nada, y en 24 bits bajar 6 dB no pierde resolución
 *     audible (quedan ~138 dB de rango).
 *   · La MISMA ganancia va a los stems: sumados en FL siguen dando la mezcla.
 *   · Nunca sube: una mezcla que ya respira se entrega tal cual.
 *
 * Módulo puro, probado en `test/export-headroom.test.ts`.
 */

import { formatCount, tr } from '@orbit/core';

/** Dónde queda el pico con «Margen para mezclar». */
export const HEADROOM_PEAK_DB = -6;

/**
 * Ganancia (dB, negativa) para dejar el pico en `target`, o `null` si ya está
 * por debajo (o es silencio): el margen nunca sube el nivel.
 */
export function headroomGainDb(peakDb: number, target: number = HEADROOM_PEAK_DB): number | null {
  if (!Number.isFinite(peakDb) || peakDb <= target) return null;
  return target - peakDb;
}

/** Qué ganancia lleva el export y por qué (normalizar manda sobre el margen). */
export interface ExportGain {
  /** Ganancia de normalización a −14 LUFS, o null. */
  normalizeDb: number | null;
  /** Ganancia de margen para mezclar, o null. */
  headroomDb: number | null;
}

/**
 * Resuelve la ganancia del export. `normalizeGain` solo se llama si se pide
 * normalizar (es la medida cara). Las dos a la vez no tienen sentido: la
 * normalización ya fija el nivel, así que el margen se ignora.
 */
export function resolveExportGain(
  opts: { normalize: boolean; headroom: boolean },
  peakDb: number,
  normalizeGain: () => number,
): ExportGain {
  if (opts.normalize) return { normalizeDb: normalizeGain(), headroomDb: null };
  if (opts.headroom) return { normalizeDb: null, headroomDb: headroomGainDb(peakDb) };
  return { normalizeDb: null, headroomDb: null };
}

/** Muestras (de los dos canales) que pasan de fondo de escala y el archivo recortará. */
export function countClipped(left: Float32Array, right: Float32Array): number {
  let n = 0;
  for (let i = 0; i < left.length; i++) {
    const v = left[i]!;
    if (v > 1 || v < -1) n++;
  }
  for (let i = 0; i < right.length; i++) {
    const v = right[i]!;
    if (v > 1 || v < -1) n++;
  }
  return n;
}

/** El aviso de muestras recortadas, o null si no hay. */
export function clipWarning(clipped: number, headroomOn: boolean): string | null {
  if (clipped <= 0) return null;
  const n = formatCount(clipped);
  return headroomOn
    ? tr(
        `${n} muestras pasaban de 0 dBFS y se han recortado en el archivo.`,
        `${n} samples went over 0 dBFS and were clipped in the file.`,
      )
    : tr(
        `${n} muestras pasan de 0 dBFS y se recortan en el archivo: activa «Margen para mezclar (pico a −6 dBFS)» o baja el master.`,
        `${n} samples go over 0 dBFS and are clipped in the file: turn on “Mixing headroom (peak at −6 dBFS)” or lower the master.`,
      );
}
