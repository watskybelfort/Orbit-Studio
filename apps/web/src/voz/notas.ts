/**
 * Las doce notas: cómo se llaman en cada idioma y cuáles son del tono del beat.
 */

import { SCALES, scaleLabel, setLocale, type ProjectKey } from '@orbit/core';
import type { Idioma } from '../datos/rutas';

const LETRAS: Record<Idioma, readonly string[]> = {
  es: ['Do', 'Re', 'Mi', 'Fa', 'Sol', 'La', 'Si'],
  en: ['C', 'D', 'E', 'F', 'G', 'A', 'B'],
};
/** A cuántos semitonos de Do está cada letra. */
const BLANCAS = [0, 2, 4, 5, 7, 9, 11];
/** Cada nota por su cuenta, con la letra y la alteración que le da la app (`KEY_ROOT_NAMES`). */
const SUELTAS: readonly (readonly [letra: number, alterada: number])[] = [
  [0, 0], [0, 1], [1, 0], [2, -1], [2, 0], [3, 0], [3, 1], [4, 0], [5, -1], [5, 0], [6, -1], [6, 0],
];

const escribir = (idioma: Idioma, letra: number, alterada: number) => LETRAS[idioma][letra]! + ['b', '', '#'][alterada + 1]!;

/**
 * El nombre de cada nota, de Do a Si, en un tono: cada grado de la escala usa su
 * letra. En Fa menor es Reb, y no Do#, que ya hay un Do.
 */
export function nombresEnTono(tono: ProjectKey, idioma: Idioma): string[] {
  const nombres = SUELTAS.map(([letra, alterada]) => escribir(idioma, letra, alterada));
  // Una escala de cinco o seis notas se escribe como la de siete de la que sale.
  const grados = SCALES[tono.scale]!.length === 7 ? SCALES[tono.scale]! : SCALES[/mayor/i.test(tono.scale) ? 'Mayor' : 'Menor natural']!;
  grados.forEach((semitonos, i) => {
    const nota = (tono.root + semitonos) % 12;
    const letra = (SUELTAS[tono.root]![0] + i) % 7;
    const alterada = ((nota - BLANCAS[letra]! + 18) % 12) - 6;
    if (Math.abs(alterada) <= 1) nombres[nota] = escribir(idioma, letra, alterada);
  });
  return nombres;
}

/** «Fa menor natural». */
export function nombreDeTono(tono: ProjectKey, idioma: Idioma): string {
  // La escala la traduce la app, al idioma que tenga puesto.
  setLocale(idioma);
  return `${nombresEnTono(tono, idioma)[tono.root]} ${scaleLabel(tono.scale).toLowerCase()}`;
}

/** Las notas de la escala, contadas desde la tónica. */
export const escalaDe = (tono: ProjectKey): readonly number[] => SCALES[tono.scale]!;

/** «+38 cents», «0 cents». Con el signo menos de verdad, y sin que el número se separe de su unidad. */
export function enCents(cents: number, unidad: string): string {
  const n = Math.round(cents);
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}\u00a0${unidad}`;
}
