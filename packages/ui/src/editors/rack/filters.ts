/**
 * Filtros de canal del Channel Rack (los "filters" de FL): agrupan los canales
 * por familia de sonido y se combinan con un buscador por nombre.
 *
 * Es estado de VISTA: nada de esto toca el proyecto ni el store global de UI,
 * solo decide qué filas se pintan.
 *
 * **La familia sale de lo que SUENA, no del motor que lo reproduce.** Un kick,
 * un clap y un 808 cargados desde el Browser son los tres canales `sampler`, y
 * clasificarlos por el `kind` los metía a todos en «Sampler» y dejaba «Drums» y
 * «808/Bajos» en cero (crítico externo C-11). Para un canal de samples manda la
 * categoría de la librería —que viaja en el id del sample (`drums/trap/kick-01`,
 * `pack:808s/…`) y en su ruta (`factory:drums/…`)— y, para lo que no viene de la
 * librería (tus carpetas, lo importado), el nombre del sonido. «Sampler» queda
 * para lo que no cae en ninguna familia (FX, un sample sin pistas).
 *
 * Lo mismo vale para los sintes: Prisma y Nova hacen de todo, y contarlos
 * enteros como «Melódicos» dejaba «808/Bajos» en cero en 101 de 120 beats con un
 * bajo delante (V24-15). Dice la familia la categoría de su preset y, si esa no
 * dice nada, que el canal se llame «Bajo», «808» o «Sub».
 */

import { INSTRUMENT_LABELS, tr, type Channel, type InstrumentKind, type SampleRef } from '@orbit/core';

/** Familia de un canal en los filtros del rack. */
export type RackFamily = 'drums' | 'bass' | 'melodic' | 'sampler' | 'vox';

export interface RackFilter {
  id: string;
  label: string;
  /** Familia que deja pasar; `null` = todas (el filtro "Todos"). */
  family: RackFamily | null;
  title: string;
}

/**
 * Un tipo nuevo de instrumento que no esté clasificado abajo sigue apareciendo
 * en "Todos" y en el buscador: los filtros suman, nunca esconden sin querer.
 */
export const RACK_FILTERS: readonly RackFilter[] = [
  { id: 'all', label: tr('Todos', 'All'), family: null, title: tr('Ver todos los canales', 'Show all channels') },
  {
    id: 'drums',
    label: 'Drums',
    family: 'drums',
    title: tr('Baterías y percusión (también los samples de la librería)', 'Drums and percussion (library samples too)'),
  },
  {
    id: 'bass',
    label: tr('808/Bajos', '808/Bass'),
    family: 'bass',
    title: tr('Subgraves, 808 y bajos (también los samples de la librería)', 'Subs, 808s and basses (library samples too)'),
  },
  {
    id: 'melodic',
    label: tr('Melódicos', 'Melodic'),
    family: 'melodic',
    title: tr('Sintes, pads, leads, instrumentos y loops melódicos', 'Synths, pads, leads, instruments and melodic loops'),
  },
  {
    id: 'sampler',
    label: 'Sampler',
    family: 'sampler',
    title: tr('Samples que no son batería, bajo, melodía ni voz (FX, sonidos sueltos)', 'Samples that are not drums, bass, melody or vocals (FX, one-offs)'),
  },
  { id: 'vox', label: tr('Voces', 'Vocals'), family: 'vox', title: tr('Canales y samples de voz', 'Vocal channels and samples') },
];

export const DEFAULT_FILTER_ID = 'all';

/**
 * Familia de los instrumentos que no tocan samples. Los que solo hacen una cosa
 * (Orbit Drums, el 808, la voz) la dicen; «melódico» es lo que se dice de un
 * sinte cuando no se sabe más.
 */
const KIND_FAMILY: Partial<Record<InstrumentKind, RackFamily>> = {
  drums: 'drums',
  sub808: 'bass',
  synth: 'melodic',
  supersaw: 'melodic',
  fm: 'melodic',
  nova: 'melodic',
  prisma: 'melodic',
  vox: 'vox',
};

/** Categoría de un preset de Prisma o Nova → familia. Las que faltan son melódicas. */
const PRESET_FAMILY: Readonly<Record<string, RackFamily>> = { bass: 'bass', drums: 'drums', fx: 'sampler' };

/** Categoría raíz de la librería (`SOUND_CATEGORIES`) → familia del rack. */
const CATEGORY_FAMILY: Readonly<Record<string, RackFamily>> = {
  drums: 'drums',
  'percusion-latina': 'drums',
  '808s': 'bass',
  instrumentos: 'melodic',
  'melodic-loops': 'melodic',
  fx: 'sampler',
};

/** Minúsculas y sin acentos: "melódico" encuentra "melodico" y al revés. */
export function normalizeText(s: string): string {
  return s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
}

/**
 * La categoría de la librería de un sample, si viene de ella: del id
 * (`drums/trap/kick-01`, `pack:808s/…`) o de la ruta (`factory:…`, `pack:…`).
 * Lo de tus carpetas (`user:`) y lo importado no trae categoría.
 */
export function libraryCategory(sampleId: string | undefined, path?: string): string | null {
  for (const raw of [sampleId, path]) {
    if (!raw) continue;
    const s = raw.replace(/^(factory|pack):/, '');
    if (s === raw && raw.includes(':')) continue; // otro esquema (user:, recording:…)
    const head = s.split('/')[0] ?? '';
    if (head in CATEGORY_FAMILY) return head;
  }
  return null;
}

/** Palabras del nombre de un sonido que dicen su familia (lo que no trae categoría). */
const NAME_RULES: readonly [RegExp, RackFamily][] = [
  [/808|(^|[^a-z])(sub|bass|bajo)([^a-z]|$)/, 'bass'],
  [/(^|[^a-z])(drum|kick|bombo|snare|caja|clap|palmada|hat|hh|hihat|perc|rim|tom|crash|ride|cymbal|shaker|conga|bongo|timbal|guiro|clave|cowbell|break)/, 'drums'],
  [/(^|[^a-z])(vox|vocal|voz|voice|acapella|chant|adlib)/, 'vox'],
  [/(^|[^a-z])(piano|keys|pad|lead|pluck|guitar|guitarra|bell|campana|flute|flauta|string|cuerda|synth|chord|acorde|melod|loop)/, 'melodic'],
];

/** Familia por el nombre del sonido, o null si el nombre no dice nada. */
export function familyFromName(name: string): RackFamily | null {
  const n = normalizeText(name);
  if (!n) return null;
  for (const [re, family] of NAME_RULES) if (re.test(n)) return family;
  return null;
}

/** La familia que dice el preset cargado. Va delante en su id: `bass/pluck-bajo`. */
function presetFamily(channel: Channel): RackFamily | undefined {
  const id = channel.kind === 'nova' ? channel.novaPreset : channel.kind === 'prisma' ? channel.prismaPreset : undefined;
  return PRESET_FAMILY[id?.split('/')[0] ?? ''];
}

/**
 * La familia de un canal: el motor si solo hace una cosa, la categoría del
 * preset o de la librería y, si no la hay, el nombre del sample o del canal.
 */
export function channelFamily(channel: Channel, sample?: Pick<SampleRef, 'name' | 'path'>): RackFamily {
  const category = libraryCategory(channel.sampleId, sample?.path);
  const known = presetFamily(channel) ?? KIND_FAMILY[channel.kind] ?? (category ? CATEGORY_FAMILY[category] : undefined);
  const names = [familyFromName(sample?.name ?? ''), familyFromName(channel.name)];
  // «Instrumentos» y los sintes sueltos traen de todo: si se llama bajo, es un bajo.
  if (known === 'melodic' && names.includes('bass')) return 'bass';
  return known ?? names[0] ?? names[1] ?? 'sampler';
}

function findFilter(filterId: string): RackFilter | undefined {
  return RACK_FILTERS.find((f) => f.id === filterId);
}

/** Los samples del proyecto, para poder leer la categoría de cada canal. */
export type SampleLookup = Readonly<Record<string, Pick<SampleRef, 'name' | 'path'> | undefined>>;

function sampleOf(channel: Channel, samples?: SampleLookup) {
  return channel.sampleId && samples ? samples[channel.sampleId] : undefined;
}

/** ¿El canal pasa el filtro de familia elegido? */
export function matchesKind(channel: Channel, filterId: string, samples?: SampleLookup): boolean {
  const filter = findFilter(filterId);
  if (!filter || filter.family === null) return true;
  return channelFamily(channel, sampleOf(channel, samples)) === filter.family;
}

/** ¿El canal pasa el buscador? Busca en su nombre y en el del instrumento. */
export function matchesQuery(channel: Channel, query: string): boolean {
  const q = normalizeText(query);
  if (!q) return true;
  return (
    normalizeText(channel.name).includes(q) ||
    normalizeText(INSTRUMENT_LABELS[channel.kind]).includes(q)
  );
}

/** Filtro completo: familia + buscador. */
export function matchesChannel(channel: Channel, filterId: string, query: string, samples?: SampleLookup): boolean {
  return matchesKind(channel, filterId, samples) && matchesQuery(channel, query);
}
