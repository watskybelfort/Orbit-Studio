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

import { tr } from '@orbit/core';
import { RECORD_GRID_LABELS, type RecordGrid } from '../state/record-plan';

/** Opciones de la cuenta atrás (compases de pre-roll). */
export const COUNT_IN_OPTIONS: readonly { bars: number; label: string }[] = [
  { bars: 0, label: tr('Sin cuenta atrás', 'No count-in') },
  { bars: 1, label: tr('1 compás', '1 bar') },
  { bars: 2, label: tr('2 compases', '2 bars') },
];

/** Qué hace la rejilla elegida con el inicio de la toma. */
export function gridHint(grid: RecordGrid): string {
  if (grid === 'libre') return tr('La toma empieza justo donde toca, sin redondear.', 'The take starts exactly where it lands, without rounding.');
  const unit = RECORD_GRID_LABELS[grid].toLocaleLowerCase('es');
  return tr(`La toma empieza en el siguiente ${unit} entero.`, `The take starts on the next whole ${unit}.`);
}

/** Frase del interruptor «Clic en la cuenta atrás». */
export function clickInCountInHint(on: boolean, countInBars: number): string {
  if (countInBars === 0) return tr('Sin cuenta atrás no hay nada que contar: la toma arranca al pulsar Rec.', 'With no count-in there is nothing to count: the take starts when you press Rec.');
  return on
    ? tr('Durante la cuenta atrás suena el metrónomo encima del beat.', 'During the count-in the metronome plays over the beat.')
    : tr(
        'Durante la cuenta atrás solo suena el beat, sin clic. Grabando desde el compás 1 no hay beat que oír antes, así que ahí el clic suena igual.',
        'During the count-in only the beat plays, no click. Recording from bar 1 there is no beat to hear beforehand, so the click plays anyway.',
      );
}

/** Frase del interruptor «Recortar silencio final». */
export function trimSilenceHint(on: boolean): string {
  return on
    ? tr(
        'El clip acaba donde acaba tu voz, no cuando pulsas Stop. No borra nada: el audio entero sigue en el clip y se puede alargar.',
        'The clip ends where your vocal ends, not when you press Stop. Nothing is deleted: the whole audio stays in the clip and can be extended.',
      )
    : tr('El clip dura hasta que pulsas Stop, con el silencio del final incluido.', 'The clip lasts until you press Stop, trailing silence included.');
}
