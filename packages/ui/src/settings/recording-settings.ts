/**
 * Textos de Ajustes → Grabación, en puro (sin React) para poder probarlos.
 *
 * Las preferencias son las del grabador (`state/recorder.ts`, clave
 * `recorder` de settings.json): dónde cae la toma, a qué rejilla se ajusta,
 * cuántos compases de cuenta atrás, si el clic suena en esa cuenta y si se
 * recorta el silencio final. Aquí solo vive lo que se LEE: la etiqueta y la
 * frase que explica cada estado, para que el interruptor diga qué pasa y no
 * solo «encendido».
 */

import { RECORD_GRID_LABELS, type RecordGrid } from '../state/record-plan';

/** Opciones de la cuenta atrás (compases de pre-roll). */
export const COUNT_IN_OPTIONS: readonly { bars: number; label: string }[] = [
  { bars: 0, label: 'Sin cuenta atrás' },
  { bars: 1, label: '1 compás' },
  { bars: 2, label: '2 compases' },
];

/** Qué hace la rejilla elegida con el inicio de la toma. */
export function gridHint(grid: RecordGrid): string {
  if (grid === 'libre') return 'La toma empieza justo donde toca, sin redondear.';
  return `La toma empieza en el siguiente ${RECORD_GRID_LABELS[grid].toLocaleLowerCase('es')} entero.`;
}

/** Frase del interruptor «Clic en la cuenta atrás». */
export function clickInCountInHint(on: boolean, countInBars: number): string {
  if (countInBars === 0) return 'Sin cuenta atrás no hay nada que contar: la toma arranca al pulsar Rec.';
  return on
    ? 'Durante la cuenta atrás suena el metrónomo encima del beat.'
    : 'Durante la cuenta atrás solo suena el beat, sin clic. Grabando desde el compás 1 no hay beat que oír antes, así que ahí el clic suena igual.';
}

/** Frase del interruptor «Recortar silencio final». */
export function trimSilenceHint(on: boolean): string {
  return on
    ? 'El clip acaba donde acaba tu voz, no cuando pulsas Stop. No borra nada: el audio entero sigue en el clip y se puede alargar.'
    : 'El clip dura hasta que pulsas Stop, con el silencio del final incluido.';
}
