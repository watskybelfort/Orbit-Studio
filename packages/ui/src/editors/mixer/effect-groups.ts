/**
 * El menú «+» de efectos, por familias y con buscador: las reglas, sin React.
 *
 * - Los efectos van por familias (Dinámica, Ecualización y filtro, Espacio,
 *   Modulación, Color, Voz, Medir) y, detrás, los plugins de cada uno.
 * - En un canal de VOZ (por su nombre: «Voz», «Vocal», «Adlibs»…) sube arriba
 *   el grupo «Para la voz» con lo que lleva una cadena vocal (Autotune, EQ,
 *   compresor, puerta, delay y reverb), y el resto sigue debajo sin repetirse.
 * - Al escribir manda lo escrito (`kit/rank.ts`), en una sola lista: primero el
 *   que se llama así, luego el que se busca también con esa palabra («afinar»,
 *   «sala», «eco») y al final su familia. El primero es el que mete Intro.
 *
 * Lo usan el Mixer y el Editor de canal (`EffectMenu.tsx`), así que el orden y
 * los nombres son los mismos en los dos sitios. Se prueba en
 * `test/effect-groups.test.ts`.
 */

import { EFFECT_LABELS, tr, type EffectKind } from '@orbit/core';
import { fuzzyScore, inGroups, matchScore, normalize, ranked, type Findable, type Group } from '../../kit/rank';
import type { PluginInfo } from '../../state/plugins';

/** Título de la sección de plugins del usuario (un solo nombre en toda la app). */
export const USER_PLUGINS_TITLE = tr('Mis plugins', 'My plugins');

/** Las familias, en su orden de menú. Cada efecto nativo está en UNA. */
const FAMILIES: readonly { label: string; kinds: readonly EffectKind[] }[] = [
  { label: tr('Dinámica', 'Dynamics'), kinds: ['compressor', 'limiter', 'gate'] },
  { label: tr('Ecualización y filtro', 'EQ and filter'), kinds: ['eq', 'autofilter'] },
  { label: tr('Espacio', 'Space'), kinds: ['reverb', 'convolver', 'delay', 'stereo'] },
  { label: tr('Modulación', 'Modulation'), kinds: ['chorus', 'flanger', 'phaser'] },
  { label: tr('Color', 'Color'), kinds: ['distortion', 'bitcrush', 'vinyl'] },
  { label: tr('Voz', 'Vocal'), kinds: ['autotune'] },
  { label: tr('Medir', 'Metering'), kinds: ['analyzer'] },
];

/** Lo que lleva una cadena vocal, en su orden: arriba en un canal de voz. */
const VOICE_FIRST: readonly EffectKind[] = ['autotune', 'eq', 'compressor', 'gate', 'delay', 'reverb'];

/** Palabras con las que se busca un efecto además de su nombre. */
const KEYWORDS: Partial<Record<EffectKind, string>> = {
  autotune: 'afinar afinacion tono pitch tune voz tuning vocal voice',
  eq: 'ecualizador ecualizar graves agudos medios equalizer bass treble mids',
  compressor: 'comprimir compresion compresor compress compression dynamics',
  limiter: 'limitador limitar master volumen limit loudness volume',
  gate: 'puerta ruido silencio noise gate silence',
  reverb: 'sala reverberacion espacio room reverberation space hall',
  convolver: 'convolucion impulso sala convolution impulse room hall',
  delay: 'eco retardo echo',
  stereo: 'estereo ancho anchura stereo wide width',
  chorus: 'coro chorus',
  distortion: 'distorsion saturacion saturar drive distortion saturation',
  bitcrush: 'lofi bits',
  vinyl: 'vinilo lofi polvo vinyl dust crackle',
  autofilter: 'filtro barrido filter sweep',
  analyzer: 'osciloscopio espectro medir oscilloscope spectrum meter',
};

/** ¿Es un canal de voz por su nombre? («Voz», «Voz 2», «Vocal lead», «Adlibs»). */
export function isVoiceName(name: string | undefined | null): boolean {
  if (!name) return false;
  return /\b(voz|voces|vocal|vocals|voice|adlibs?|ad-libs?|coros?|dobles?)\b/i.test(normalize(name));
}

/** Una fila: un efecto de Orbit o un plugin de la carpeta. */
export interface EffectChoice {
  id: string;
  /** Lo que pone la fila. */
  label: string;
  /** El título bajo el que sale. */
  group: string;
  kind?: EffectKind;
  plugin?: PluginInfo;
}

/** Lo que se busca de una fila. El «Orbit» de delante lo llevan todos: no distingue ninguno. */
function findable({ label, group, kind, plugin }: EffectChoice): Findable {
  if (plugin) return { name: label, words: `${plugin.id} plugin`, group };
  // La familia cuenta también cuando el efecto sale en «Para la voz».
  const family = FAMILIES.find((f) => f.kinds.includes(kind!))?.label;
  return { name: label.replace(/^Orbit /, ''), words: `orbit ${kind} ${KEYWORDS[kind!] ?? ''}`, group: `${group} ${family}` };
}

/**
 * Las filas del menú, por grupos y en su orden. `voice` sube «Para la voz». Con
 * `query`, lo que casa y ordenado por lo escrito: un grupo solo y sin título, que
 * por familias los flojos de una iban delante de los buenos de la siguiente.
 */
export function effectMenu({
  voice = false,
  query = '',
  plugins = [],
}: { voice?: boolean; query?: string; plugins?: readonly PluginInfo[] } = {}): Group<string, EffectChoice>[] {
  const native = (group: string, kinds: readonly EffectKind[]): EffectChoice[] =>
    kinds.map((kind) => ({ id: kind, label: EFFECT_LABELS[kind], group, kind }));
  const rows: EffectChoice[] = [
    ...(voice ? native(tr('Para la voz', 'For vocals'), VOICE_FIRST) : []),
    ...FAMILIES.flatMap((f) => native(f.label, voice ? f.kinds.filter((k) => !VOICE_FIRST.includes(k)) : f.kinds)),
    ...plugins.map((plugin) => ({ id: `plugin:${plugin.id}`, label: plugin.name, group: USER_PLUGINS_TITLE, plugin })),
  ];
  const typed = normalize(query.trim());
  if (typed === '') return inGroups(rows, (row) => row.group);
  const found = ranked(rows, (row) => matchScore(findable(row), typed));
  // Nada se llama así: por letras sueltas, que es como se abrevia («rvb», «cmp»).
  return inGroups(found.length > 0 ? found : ranked(rows, (row) => fuzzyScore(normalize(findable(row).name), typed)), () => '');
}
