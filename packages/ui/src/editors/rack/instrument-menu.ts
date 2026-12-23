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
import type { Group } from '../../kit/rank';
import { searchRows, type SearchRow } from '../../kit/search';
import type { PluginInfo } from '../../state/plugins';
import { USER_PLUGINS_TITLE } from '../mixer/effect-groups';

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

/** Con qué se busca cada uno, además de por su nombre y su línea. */
const KEYWORDS: Partial<Record<InstrumentKind, string>> = {
  sub808: 'bajo bass sub subgrave slide',
  drums: 'bateria kick bombo snare caja clap hat hihat percusion percussion drum kit',
  sampler: 'audio wav muestra one shot',
  prisma: 'piano rhodes guitarra guitar cuerdas strings bell flauta flute organo organ choir coro presets',
  nova: 'piano teclas keys pluck bajo bass bell organo organ presets',
  synth: 'sintetizador synthesizer analogico analog bajo bass',
  supersaw: 'saw sierra trance rave hoover stab',
  fm: 'dx7 rhodes metalico metallic bell campana',
  slicer: 'chop chops cortar break breakbeat loop',
  vox: 'voz voice coro choir robot',
};

/** Una fila de «+ Añadir canal»: un instrumento de Orbit o un plugin de la carpeta. */
export interface ChannelChoice extends SearchRow {
  kind?: InstrumentKind;
  plugin?: PluginInfo;
}

/** Las filas del menú, con lo último añadido arriba y, al escribir, lo que casa. */
export function channelMenu({
  query = '',
  plugins = [],
  recent = [],
}: { query?: string; plugins?: readonly PluginInfo[]; recent?: readonly string[] } = {}): Group<string, ChannelChoice>[] {
  const rows: ChannelChoice[] = [
    ...instrumentMenuItems().map(({ kind, label, blurb }) => ({ id: kind, kind, label, detail: blurb, group: tr('Instrumentos', 'Instruments') })),
    ...plugins.map((plugin) => ({ id: `plugin:${plugin.id}`, plugin, label: plugin.name, group: USER_PLUGINS_TITLE })),
  ];
  return searchRows(rows, query, {
    recent,
    // El «Orbit» de delante lo llevan todos: no distingue ninguno.
    find: ({ label, detail, kind, plugin }) => ({
      name: label.replace(/^Orbit /, ''),
      words: plugin ? `${plugin.id} plugin` : `orbit ${kind} ${detail} ${KEYWORDS[kind!] ?? ''}`,
    }),
  });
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
