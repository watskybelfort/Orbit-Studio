/**
 * Nombre visible de un parámetro en el Editor de canal, con el glosario.
 *
 * Las etiquetas de los parámetros vienen de core (`model/params.ts`), que las
 * comparte con el motor, el MCP y los proyectos guardados: ahí siguen siendo
 * «Reverse» o «Fade In». En pantalla se traducen con el mismo glosario que el
 * resto de la interfaz (`shell/glossary.ts`: Reverse → Invertir, Fade in →
 * Entrada suave…), y el nombre original queda en el tooltip para quien lo
 * busque como en FL.
 *
 * En inglés pasa al revés: los términos de FL se quedan como están y las
 * pocas etiquetas que core escribe en español («Anchura», «Fase»…) se pasan al
 * inglés con la tabla de abajo. La etiqueta de core no cambia: es un dato.
 */

import { getLocale, scaleLabel } from '@orbit/core';
import { TRANSLATED_TERMS } from '../../shell/glossary';

/** Etiquetas de core escritas en español → su nombre en inglés. */
const EN_LABELS: Readonly<Record<string, string>> = {
  Anchura: 'Width',
  Vocal: 'Vowel',
  Aire: 'Breath',
  Trozos: 'Slices',
  Fase: 'Phase',
  Nivel: 'Level',
  Octava: 'Octave',
  Fino: 'Fine',
  Modo: 'Mode',
  Filtro: 'Filter',
  Graves: 'Bass',
  Agudos: 'Treble',
  // Orbit Autotune
  Tónica: 'Root',
  Escala: 'Scale',
  Velocidad: 'Speed',
  Cantidad: 'Amount',
  Naturalidad: 'Humanize',
  'Vibrato natural': 'Natural vibrato',
  'Vibrato añadido': 'Added vibrato',
  'Velocidad vibrato': 'Vibrato rate',
  Transponer: 'Transpose',
  Formante: 'Formant',
  'Conservar formantes': 'Preserve formants',
  Notas: 'Notes',
  Voz: 'Voice',
  Detección: 'Tracking',
  'Modo MIDI': 'MIDI mode',
};

/** Opciones de selector que core escribe en español → inglés. */
const EN_OPTIONS: Readonly<Record<string, string>> = {
  Invertida: 'Inverted',
  Nivel: 'Level',
  Seno: 'Sine',
  Cuad: 'Square',
  Formantes: 'Formants',
  Directo: 'Direct',
  Sí: 'Yes',
  // Rango de voz del Autotune
  Aguda: 'High',
  Media: 'Medium',
  Grave: 'Low',
  Instrumento: 'Instrument',
};

/** La etiqueta traducida si el glosario la traduce; si no, la misma. */
export function channelParamLabel(label: string): string {
  if (getLocale() === 'en') return EN_LABELS[label] ?? label;
  const key = label.trim().toLocaleLowerCase('en');
  const hit = TRANSLATED_TERMS.find((t) => t.term.toLocaleLowerCase('en') === key);
  return hit ? hit.es : label;
}

/** Tooltip: el nombre de FL cuando la etiqueta se tradujo; si no, nada. */
export function channelParamTooltip(label: string): string | undefined {
  if (getLocale() === 'en') return undefined;
  const shown = channelParamLabel(label);
  return shown === label ? undefined : `${shown} (${label})`;
}

/**
 * Texto visible de una opción de selector (el valor sigue siendo el índice).
 * Los nombres de escala (selector del Autotune) los traduce core con
 * `scaleLabel`: son claves y se quedan en español en el dato.
 */
export function channelParamOption(option: string): string {
  return getLocale() === 'en' ? (EN_OPTIONS[option] ?? scaleLabel(option)) : option;
}
