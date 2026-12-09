/**
 * El menú «+» de efectos, agrupado y con buscador: las reglas, sin React.
 *
 * Antes era una lista plana en el orden en que `EFFECT_LABELS` declara los
 * efectos: el Autotune salía el 17.º en un canal de voz y no había forma de
 * buscarlo. Ahora:
 *
 * - los efectos van por familias (Dinámica, Ecualización y filtro, Espacio,
 *   Modulación, Color, Voz, Medir), cada una con un nombre corto;
 * - en un canal de VOZ (por su nombre: «Voz», «Vocal», «Adlibs»…) sube arriba
 *   el grupo «Para la voz» con lo que lleva una cadena vocal (Autotune, EQ,
 *   compresor, puerta, delay y reverb), y el resto sigue debajo sin repetirse;
 * - el buscador filtra por nombre, por familia y por palabras de uso
 *   («afinar», «sala», «eco»…), sin distinguir tildes ni mayúsculas.
 *
 * Lo usan el Mixer y el Editor de canal (`EffectMenu.tsx`), así que el orden y
 * los nombres son los mismos en los dos sitios. Se prueba en
 * `test/effect-groups.test.ts`.
 */

import { EFFECT_LABELS, type EffectKind } from '@orbit/core';

/** Título de la sección de plugins del usuario (un solo nombre en toda la app). */
export const USER_PLUGINS_TITLE = 'Mis plugins';

export interface EffectGroup {
  id: string;
  label: string;
  kinds: EffectKind[];
}

/** Las familias, en su orden de menú. Cada efecto nativo está en UNA. */
const FAMILIES: readonly EffectGroup[] = [
  { id: 'dinamica', label: 'Dinámica', kinds: ['compressor', 'limiter', 'gate'] },
  { id: 'tono', label: 'Ecualización y filtro', kinds: ['eq', 'autofilter'] },
  { id: 'espacio', label: 'Espacio', kinds: ['reverb', 'convolver', 'delay', 'stereo'] },
  { id: 'modulacion', label: 'Modulación', kinds: ['chorus', 'flanger', 'phaser'] },
  { id: 'color', label: 'Color', kinds: ['distortion', 'bitcrush', 'vinyl'] },
  { id: 'voz', label: 'Voz', kinds: ['autotune'] },
  { id: 'medir', label: 'Medir', kinds: ['analyzer'] },
];

/** Lo que lleva una cadena vocal, en su orden: arriba en un canal de voz. */
const VOICE_FIRST: readonly EffectKind[] = ['autotune', 'eq', 'compressor', 'gate', 'delay', 'reverb'];

/** Palabras con las que se busca un efecto además de su nombre. */
const KEYWORDS: Partial<Record<EffectKind, string>> = {
  autotune: 'afinar afinacion tono pitch tune voz',
  eq: 'ecualizador ecualizar graves agudos medios',
  compressor: 'comprimir compresion compresor',
  limiter: 'limitador limitar master volumen',
  gate: 'puerta ruido silencio',
  reverb: 'sala reverberacion espacio',
  convolver: 'convolucion impulso sala',
  delay: 'eco retardo',
  stereo: 'estereo ancho anchura',
  chorus: 'coro',
  distortion: 'distorsion saturacion saturar drive',
  bitcrush: 'lofi bits',
  vinyl: 'vinilo lofi polvo',
  autofilter: 'filtro barrido',
  analyzer: 'osciloscopio espectro medir',
};

/** ¿Es un canal de voz por su nombre? («Voz», «Voz 2», «Vocal lead», «Adlibs»). */
export function isVoiceName(name: string | undefined | null): boolean {
  if (!name) return false;
  return /\b(voz|voces|vocal|vocals|voice|adlibs?|ad-libs?|coros?|dobles?)\b/i.test(fold(name));
}

/** Minúsculas y sin tildes: «Afinación» y «afinacion» buscan lo mismo. */
function fold(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function matches(kind: EffectKind, group: EffectGroup, query: string): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = fold(`${EFFECT_LABELS[kind]} ${kind} ${group.label} ${KEYWORDS[kind] ?? ''}`);
  return words.every((w) => hay.includes(w));
}

/**
 * Los grupos del menú para un canal. `voice` sube «Para la voz»; `query`
 * filtra (los grupos que se quedan vacíos no salen).
 */
export function effectMenuGroups(opts: { voice?: boolean; query?: string } = {}): EffectGroup[] {
  const query = opts.query ?? '';
  const groups: EffectGroup[] = [];
  if (opts.voice) {
    groups.push({ id: 'para-la-voz', label: 'Para la voz', kinds: [...VOICE_FIRST] });
    for (const f of FAMILIES) groups.push({ ...f, kinds: f.kinds.filter((k) => !VOICE_FIRST.includes(k)) });
  } else {
    for (const f of FAMILIES) groups.push({ ...f, kinds: [...f.kinds] });
  }
  return groups
    .map((g) => ({ ...g, kinds: g.kinds.filter((k) => matches(k, g, query)) }))
    .filter((g) => g.kinds.length > 0);
}

/** ¿Un plugin del usuario cuadra con la búsqueda? (por su nombre o su archivo). */
export function pluginMatches(plugin: { id: string; name: string }, query: string): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const hay = fold(`${plugin.name} ${plugin.id} plugin ${USER_PLUGINS_TITLE}`);
  return words.every((w) => hay.includes(w));
}
