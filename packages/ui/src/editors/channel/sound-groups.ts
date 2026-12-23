/**
 * Los parámetros de un instrumento, por lo que hacen: Tono, Filtro, Envolvente… Cuarenta
 * perillas seguidas no se leen. Lo que no está en ninguna lista cae en «Color», así que un
 * parámetro nuevo sale aunque nadie le busque sitio. Sin React.
 */

import { tr, type InstrumentKind, type ParamSpec } from '@orbit/core';

export type SoundGroupId = 'tone' | 'play' | 'unison' | 'filter' | 'env' | 'mod' | 'lfo' | 'color' | 'macros';

export interface SoundGroup {
  id: SoundGroupId;
  title: string;
  specs: ParamSpec[];
}

const TITLES: Record<SoundGroupId, string> = {
  tone: tr('Tono', 'Pitch'),
  play: tr('Reproducción', 'Playback'),
  unison: tr('Unísono', 'Unison'),
  filter: tr('Filtro', 'Filter'),
  env: tr('Envolvente', 'Envelope'),
  mod: tr('Env. de modulación', 'Mod envelope'),
  lfo: 'LFO',
  color: 'Color',
  macros: 'Macros',
};

const KEYS: Record<Exclude<SoundGroupId, 'color'>, readonly string[]> = {
  tone: ['level', 'root', 'octave', 'semi', 'fine', 'tune', 'pitch', 'glide', 'slideLen', 'voiceMode'],
  play: ['slices', 'reverse', 'oneShot', 'cutGroup'],
  unison: ['unison', 'uniDetune', 'detune', 'blend', 'uniWidth'],
  filter: ['filterType', 'cutoff', 'resonance', 'filterEnv', 'envAmount', 'keytrack'],
  env: ['attack', 'decay', 'sustain', 'release'],
  mod: ['modAttack', 'modDecay', 'modSustain', 'modRelease', 'modAmount', 'modTarget'],
  lfo: ['lfoShape', 'lfoRate', 'lfoAmount', 'lfoTarget', 'lfoDelay'],
  macros: ['macro1', 'macro2', 'macro3', 'macro4', 'macro5', 'macro6', 'macro7', 'macro8'],
};

/** En estos, el mismo nombre hace otra cosa. */
const MOVED: Partial<Record<InstrumentKind, Record<string, SoundGroupId>>> = {
  sampler: { voiceMode: 'play', keytrack: 'tone' },
  slicer: { voiceMode: 'play' },
};

const ORDER: readonly SoundGroupId[] = ['macros', 'tone', 'play', 'unison', 'filter', 'env', 'mod', 'lfo', 'color'];

export function soundGroups(kind: InstrumentKind, specs: readonly ParamSpec[]): SoundGroup[] {
  const home = new Map<string, SoundGroupId>();
  for (const [id, keys] of Object.entries(KEYS)) for (const key of keys) home.set(key, id as SoundGroupId);
  for (const [key, id] of Object.entries(MOVED[kind] ?? {})) home.set(key, id);

  const by = new Map<SoundGroupId, ParamSpec[]>(ORDER.map((id) => [id, []]));
  for (const spec of specs) by.get(home.get(spec.key) ?? 'color')!.push(spec);
  // Una perilla sola no es un grupo: se va con las que tocan la muestra, o a «Color».
  for (const id of ORDER) {
    const list = by.get(id)!;
    if (id === 'color' || list.length !== 1) continue;
    by.get(id === 'tone' && by.get('play')!.length > 0 ? 'play' : 'color')!.push(list[0]!);
    by.set(id, []);
  }
  // Lo que llega de otro grupo, detrás.
  const place = (id: SoundGroupId, spec: ParamSpec): number => {
    const at = id === 'color' ? -1 : KEYS[id].indexOf(spec.key);
    return at < 0 ? 99 : at;
  };
  return ORDER.flatMap((id) => {
    const list = by.get(id)!;
    return list.length > 0 ? [{ id, title: TITLES[id], specs: list.sort((a, b) => place(id, a) - place(id, b)) }] : [];
  });
}

/**
 * De dos en dos, y cada uno con otro de su alto: los que llevan dibujo por un lado y los
 * demás por otro. El que se queda sin pareja va a lo ancho, y si no lleva dibujo, al final.
 */
export function pairUp<G extends { id: SoundGroupId; drawn: boolean }>(groups: readonly G[]): Array<G & { wide: boolean }> {
  const row = (list: readonly G[]) => list.map((g, i) => ({ ...g, wide: list.length % 2 === 1 && i === list.length - 1 }));
  const plain = row(groups.filter((g) => g.id !== 'macros' && !g.drawn));
  return [
    ...groups.filter((g) => g.id === 'macros').map((g) => ({ ...g, wide: true })),
    ...plain.filter((g) => !g.wide),
    ...row(groups.filter((g) => g.id !== 'macros' && g.drawn)),
    ...plain.filter((g) => g.wide),
  ];
}
