/**
 * El menú «+ Añadir canal»: qué es cada instrumento, en una línea.
 *
 * El menú listaba diez nombres de producto («Orbit Sub, Synth, Saw, FM…») sin
 * decir cuál es el 808 ni qué es Prisma o Vox; un productor que llega de FL
 * no tiene por qué saberlo (crítico externo C-29). Cada entrada lleva ahora una
 * línea que dice para qué sirve, en el orden en que se suele montar un beat:
 * batería y 808 primero, luego lo melódico, luego samples y voz.
 *
 * Puro y sin React, para probarlo en Node.
 */

import { INSTRUMENT_LABELS, tr, type InstrumentKind } from '@orbit/core';

export interface InstrumentMenuItem {
  kind: InstrumentKind;
  label: string;
  /** Una línea: qué suena y para qué se usa. */
  blurb: string;
}

/** Orden del menú: lo que se monta primero en un beat, arriba. */
export const INSTRUMENT_MENU_ORDER: readonly InstrumentKind[] = [
  'sub808',
  'drums',
  'sampler',
  'prisma',
  'nova',
  'synth',
  'supersaw',
  'fm',
  'slicer',
  'vox',
];

function blurbOf(kind: InstrumentKind): string {
  switch (kind) {
    case 'sub808':
      return tr('El 808: bajo con glide (slide) entre notas', 'The 808: bass with glide (slide) between notes');
    case 'drums':
      return tr('Batería sintética en un canal: cada tecla es una pieza', 'Synth drum kit in one channel: each key is a piece');
    case 'sampler':
      return tr('Toca un sample: kick, clap, hat o lo que arrastres del Navegador', 'Plays a sample: kick, clap, hat or anything you drag from the Browser');
    case 'prisma':
      return tr('Sinte grande de presets: capas, ocho macros, pads, leads, campanas', 'Big preset synth: layers, eight macros, pads, leads, bells');
    case 'nova':
      return tr('Sinte rápido de presets: eliges un sonido y lo moldeas con dos macros', 'Quick preset synth: pick a sound and shape it with two macros');
    case 'synth':
      return tr('Sinte sustractivo básico: bajos, leads y pads sencillos', 'Basic subtractive synth: simple basses, leads and pads');
    case 'supersaw':
      return tr('Sierras desafinadas: leads y acordes anchos', 'Detuned saws: wide leads and chords');
    case 'fm':
      return tr('Sinte FM: campanas, pianos eléctricos y plucks', 'FM synth: bells, electric pianos and plucks');
    case 'slicer':
      return tr('Trocea un loop en pedazos y los toca por teclas', 'Chops a loop into slices and plays them by key');
    case 'vox':
      return tr('Voz sintética de formantes (vocales A-E-I-O-U)', 'Synthetic formant voice (vowels A-E-I-O-U)');
    default:
      return '';
  }
}

/**
 * Las entradas del menú, en orden. Un tipo nuevo de instrumento que no esté en
 * `INSTRUMENT_MENU_ORDER` sale igual, al final: nunca desaparece del menú.
 */
export function instrumentMenuItems(kinds: readonly InstrumentKind[] = Object.keys(INSTRUMENT_LABELS) as InstrumentKind[]): InstrumentMenuItem[] {
  const ordered = [
    ...INSTRUMENT_MENU_ORDER.filter((k) => kinds.includes(k)),
    ...kinds.filter((k) => !INSTRUMENT_MENU_ORDER.includes(k)),
  ];
  return ordered.map((kind) => ({ kind, label: INSTRUMENT_LABELS[kind], blurb: blurbOf(kind) }));
}

/**
 * ¿Este clic del botón «+ Añadir canal» lo hizo el teclado? Enter y Espacio
 * disparan un `click` con `detail === 0`; el del ratón trae `detail >= 1` y
 * llega DESPUÉS del `pointerdown` que ya abrió el menú, así que atenderlo otra
 * vez lo cerraría.
 */
export function isKeyboardClick(e: { detail: number }): boolean {
  return e.detail === 0;
}
