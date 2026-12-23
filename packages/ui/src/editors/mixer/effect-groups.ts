/**
 * El menú «+» de efectos, por familias y con buscador: las reglas, sin React.
 *
 * - Los efectos van por familias (Dinámica, Ecualización y filtro, Espacio,
 *   Modulación, Color, Voz, Medir) y, detrás, los plugins de cada uno.
 * - En un canal de VOZ (por su nombre: «Voz», «Vocal», «Adlibs»…) sube arriba
 *   el grupo «Para la voz» con lo que lleva una cadena vocal (Autotune, EQ,
 *   compresor, puerta, delay y reverb), y el resto sigue debajo sin repetirse.
 * - Lo último que se puso sale arriba, y al escribir manda lo escrito: primero el
 *   que se llama así, luego el que se busca también con esa palabra («afinar»,
 *   «sala», «sidechain») y al final su familia (`kit/search.ts`). El primero es el
 *   que mete Intro.
 * - Los preajustes salen solo buscándolos, desde tres letras y detrás de los efectos:
 *   «voz clara» pone el ecualizador ya ajustado, y «reverb» sigue dando la reverb.
 *
 * Lo usan el Mixer y el Editor de canal (`EffectMenu.tsx`), así que el orden y
 * los nombres son los mismos en los dos sitios. Se prueba en
 * `test/effect-groups.test.ts`.
 */

import { EFFECT_LABELS, EFFECT_PRESETS, tr, type EffectKind, type EffectPreset, type UserEffectPreset } from '@orbit/core';
import { normalize, type Findable, type Group } from '../../kit/rank';
import { searchRows, type SearchRow } from '../../kit/search';
import type { PluginInfo } from '../../state/plugins';

/** Título de la sección de plugins del usuario (un solo nombre en toda la app). */
export const USER_PLUGINS_TITLE = tr('Mis plugins', 'My plugins');

/** Las familias, en su orden de menú. Cada efecto nativo está en UNA. */
const FAMILIES: readonly { label: string; kinds: readonly EffectKind[] }[] = [
  { label: tr('Dinámica', 'Dynamics'), kinds: ['compressor', 'limiter', 'clipper', 'gate'] },
  { label: tr('Ecualización y filtro', 'EQ and filter'), kinds: ['eq', 'autofilter'] },
  { label: tr('Espacio', 'Space'), kinds: ['reverb', 'convolver', 'delay', 'stereo'] },
  { label: tr('Modulación', 'Modulation'), kinds: ['chorus', 'flanger', 'phaser'] },
  { label: tr('Color', 'Color'), kinds: ['distortion', 'bitcrush', 'vinyl'] },
  { label: tr('Tiempo y ritmo', 'Time and rhythm'), kinds: ['pump', 'timefx'] },
  { label: tr('Voz', 'Vocal'), kinds: ['autotune', 'deesser'] },
  { label: tr('Medir', 'Metering'), kinds: ['analyzer'] },
];

/** Lo que lleva una cadena vocal, en su orden: arriba en un canal de voz. */
const VOICE_FIRST: readonly EffectKind[] = ['autotune', 'eq', 'compressor', 'deesser', 'gate', 'delay', 'reverb'];

/** Palabras con las que se busca un efecto además de su nombre. */
const KEYWORDS: Partial<Record<EffectKind, string>> = {
  autotune: 'auto tune afinar afinacion tono pitch tune voz tuning vocal voice correccion correction melodyne robot',
  eq: 'ecualizador ecualizar graves agudos medios equalizer bass treble mids',
  compressor: 'comprimir compresion compresor compress compression dynamics sidechain side chain ducking pegamento glue pegada punch',
  limiter: 'limitador limitar master volumen limit loudness volume techo ceiling maximizar maximizer',
  clipper: 'recortar recorte recortador soft hard clipper clipping pico picos techo kclip standardclip',
  deesser: 'eses ese sibilancia siseo seseo esses sibilance de esser desser silbido',
  pump: 'bombeo bombear agacharse sidechain side chain ducking duck pumping lfotool kickstart shaperbox volumen volume',
  timefx: 'gross beat halftime half time media velocidad stutter repetir glitch tape stop frenazo cinta reversa reverse al reves gate',
  gate: 'puerta ruido silencio noise gate silence respiraciones breath',
  reverb: 'sala reverberacion espacio room reverberation space hall hall cola tail placa plate ambiente',
  convolver: 'convolucion impulso sala convolution impulse room hall',
  delay: 'eco retardo echo pingpong ping pong slapback repeticion',
  stereo: 'estereo ancho anchura stereo wide width mono ensanchar widen lados sides',
  chorus: 'coro chorus doblar double engordar',
  distortion: 'distorsion saturacion saturar drive distortion saturation calor warm cinta tape overdrive fuzz clip romper',
  bitcrush: 'lofi bits 8bit retro crush',
  vinyl: 'vinilo lofi polvo vinyl dust crackle ruido noise viejo old',
  autofilter: 'filtro barrido filter sweep pasabajos lowpass pasaaltos highpass wah telefono',
  analyzer: 'osciloscopio espectro medir oscilloscope spectrum meter',
};

/** ¿Es un canal de voz por su nombre? («Voz», «Voz 2», «Vocal lead», «Adlibs»). */
export function isVoiceName(name: string | undefined | null): boolean {
  if (!name) return false;
  return /\b(voz|voces|vocal|vocals|voice|adlibs?|ad-libs?|coros?|dobles?)\b/i.test(normalize(name));
}

/** Una fila: un efecto de Orbit o un plugin de la carpeta. */
export interface EffectChoice extends SearchRow {
  group: string;
  kind?: EffectKind;
  /** Uno de sus preajustes: solo sale buscándolo. */
  preset?: EffectPreset | UserEffectPreset;
  plugin?: PluginInfo;
}

/** Lo que se busca de una fila. El «Orbit» de delante lo llevan todos: no distingue ninguno. */
function findable({ label, group, kind, plugin, preset }: EffectChoice): Findable {
  if (preset) return { name: label, group };
  if (plugin) return { name: label, words: `${plugin.id} plugin`, group };
  // La familia cuenta también cuando el efecto sale en «Para la voz».
  const family = FAMILIES.find((f) => f.kinds.includes(kind!))?.label;
  return { name: label.replace(/^Orbit /, ''), alias: kind === 'autotune' ? 'Autotune' : undefined, words: `orbit ${kind} ${KEYWORDS[kind!] ?? ''}`, group: `${group} ${family}` };
}

/**
 * Las filas del menú. `voice` sube «Para la voz»; `recent`, lo último que se puso. Con
 * `query`, lo que casa y ordenado por lo escrito (`kit/search.ts`).
 */
export function effectMenu({
  voice = false,
  query = '',
  plugins = [],
  recent = [],
  mine = [],
}: {
  voice?: boolean;
  query?: string;
  plugins?: readonly PluginInfo[];
  recent?: readonly string[];
  /** Los preajustes guardados por quien usa la app. */
  mine?: readonly UserEffectPreset[];
} = {}): Group<string, EffectChoice>[] {
  const native = (group: string, kinds: readonly EffectKind[]): EffectChoice[] =>
    kinds.map((kind) => ({ id: kind, label: EFFECT_LABELS[kind], group, kind }));
  const rows: EffectChoice[] = [
    ...(voice ? native(tr('Para la voz', 'For vocals'), VOICE_FIRST) : []),
    ...FAMILIES.flatMap((f) => native(f.label, voice ? f.kinds.filter((k) => !VOICE_FIRST.includes(k)) : f.kinds)),
    ...plugins.map((plugin) => ({ id: `plugin:${plugin.id}`, label: plugin.name, group: USER_PLUGINS_TITLE, plugin })),
  ];
  const found = searchRows(rows, query, { find: findable, recent });
  if (normalize(query).trim().length < 3) return found;
  const presets: EffectChoice[] = [...mine.filter((preset) => preset.kind !== 'plugin'), ...EFFECT_PRESETS].map((preset) => ({
    id: `preset:${preset.id}`,
    label: preset.name,
    aside: EFFECT_LABELS[preset.kind],
    group: '',
    kind: preset.kind,
    preset,
  }));
  const effects = found.reduce((sum, g) => sum + g.rows.length, 0);
  return [
    ...found,
    ...searchRows(presets, query, { find: findable }).map(({ rows: own }) => ({
      group: tr('Preajustes', 'Presets'),
      rows: own.map(({ item, at }) => ({ item, at: effects + at })),
    })),
  ];
}
