/** Fábricas de entidades y proyecto vacío. */

import { MIGRATIONS } from '../format';
import { tr } from '../i18n';
import { newId } from '../ids';
import { nullPool } from './entity-id';
import { DEFAULT_NOVA_PRESET, findNovaPreset } from './nova';
import { DEFAULT_PRISMA_PRESET, findPrismaPreset, prismaPresetParams } from './prisma';
import {
  defaultInstrumentParams,
  INSTRUMENT_LABELS,
} from './params';
import type {
  Arrangement,
  Channel,
  EffectSlot,
  InstrumentKind,
  Lfo,
  MixerTrack,
  ParamRef,
  Pattern,
  PlaylistTrack,
  Project,
} from './types';
import { CHANNEL_SLOTS, FORMAT_VERSION, MIXER_SLOTS } from './types';

/** Paleta por defecto para canales/patrones/pistas (se rota). */
export const PALETTE = [
  '#5aa9e6', '#e6675a', '#7ce65a', '#e6c95a', '#b45ae6',
  '#5ae6c9', '#e65aa9', '#a9e65a', '#5a7ce6', '#e6935a',
] as const;

export function pickColor(index: number): string {
  return PALETTE[index % PALETTE.length]!;
}

/** Cadena de inserts vacía de un canal (longitud fija, huecos = null). */
export function createChannelFx(): (EffectSlot | null)[] {
  return Array.from({ length: CHANNEL_SLOTS }, () => null);
}

export function createChannel(
  kind: InstrumentKind,
  index: number,
  name?: string,
): Channel {
  // Un canal de presets (Nova o Prisma) nace con uno cargado y sus macros en
  // el valor que el preset propone: abrirlo y que no suene a nada sería un mal
  // recibimiento.
  let params = defaultInstrumentParams(kind);
  let novaPreset: string | undefined;
  let prismaPreset: string | undefined;
  let presetName: string | undefined;
  if (kind === 'nova') {
    novaPreset = DEFAULT_NOVA_PRESET;
    const preset = findNovaPreset(novaPreset);
    if (preset) {
      params['macro1'] = preset.macros[0].value;
      params['macro2'] = preset.macros[1].value;
      presetName = preset.name;
    }
  } else if (kind === 'prisma') {
    prismaPreset = DEFAULT_PRISMA_PRESET;
    const preset = findPrismaPreset(prismaPreset);
    if (preset) {
      params = prismaPresetParams(preset);
      presetName = preset.name;
    }
  }
  return {
    id: newId(),
    name: name ?? presetName ?? INSTRUMENT_LABELS[kind],
    color: pickColor(index),
    kind,
    ...(novaPreset ? { novaPreset } : null),
    ...(prismaPreset ? { prismaPreset } : null),
    params,
    volume: 0.78, // ≈ -2.2 dB, margen de mezcla
    pan: 0,
    mute: false,
    solo: false,
    mixerTrack: 0,
    fx: createChannelFx(),
  };
}

export function createPattern(index: number, name?: string): Pattern {
  return {
    id: newId(),
    name: name ?? `${tr('Patrón', 'Pattern')} ${index + 1}`,
    color: pickColor(index),
    length: 4,
    notes: {},
  };
}

/**
 * ¿`name` es un nombre de fábrica de patrón, o de pista de la Playlist? En los
 * dos idiomas: el proyecto guarda el del día en que se creó, y mirar solo el
 * español hacía que en inglés nadie reutilizara las ocho pistas vacías.
 */
export function isDefaultPatternName(name: string): boolean {
  return /^(?:patrón|pattern) \d+$/i.test(name.trim());
}

export function isDefaultPlaylistTrackName(name: string): boolean {
  return /^(?:pista|track) \d+$/i.test(name.trim());
}

/**
 * Nombre de fábrica de una pista del Mixer: «Master» la 0 y «Canal N» las
 * demás —«canal del Mixer» es como la llama toda la interfaz—. Antes era
 * «Insert N», en inglés.
 */
export function defaultMixerTrackName(index: number): string {
  return index === 0 ? 'Master' : `Canal ${index}`;
}

/**
 * ¿`name` es un nombre de fábrica de pista del Mixer? Vale el de ahora
 * («Canal 3») y el de antes («Insert 3»): los proyectos guardados conservan el
 * suyo y solo los nuevos nacen en español, así que quien pregunta «¿sigue sin
 * nombre propio?» tiene que aceptar los dos. Con `index`, además exige que el
 * número sea el de esa pista (un «Canal 2» en la pista 5 lo puso alguien).
 */
export function isDefaultMixerTrackName(name: string, index?: number): boolean {
  const m = /^(?:Insert|Canal) (\d+)$/.exec(name.trim());
  if (!m) return false;
  return index === undefined || Number(m[1]) === index;
}

export function createMixerTrack(index: number): MixerTrack {
  return {
    id: newId(),
    name: defaultMixerTrackName(index),
    color: index === 0 ? '#e6c95a' : '#3a3d45',
    volume: 1,
    pan: 0,
    mute: false,
    solo: false,
    stereoWidth: 1,
    eqLow: 0,
    eqMid: 0,
    eqHigh: 0,
    slots: Array.from({ length: MIXER_SLOTS }, () => null),
    routeTo: index === 0 ? null : 0,
    sends: [],
  };
}

export function createPlaylistTrack(
  arrangementId: string,
  order: number,
  name?: string,
): PlaylistTrack {
  return {
    id: newId(),
    arrangementId,
    // En el idioma de la interfaz; la UI reconoce los dos al pintarlo
    // (`ui/src/i18n/default-names.ts`), así que un proyecto viejo sigue igual.
    name: name ?? tr(`Pista ${order + 1}`, `Track ${order + 1}`),
    color: pickColor(order),
    height: 56,
    muted: false,
    order,
  };
}

/**
 * LFO nuevo sobre un destino: seno de un compás, profundidad discreta.
 * Se crea apagado-de-fábrica NO: nace encendido para que se oiga al instante
 * (es lo que espera quien acaba de pulsar "Añadir LFO" en la perilla).
 */
export function createLfo(target: ParamRef, rateBeats = 4): Lfo {
  return {
    id: newId(),
    target,
    shape: 'sine',
    rateBeats,
    amount: 0.25,
    phase: 0,
    enabled: true,
  };
}

export const DEFAULT_MIXER_TRACKS = 26; // Master + 25 inserts (crece bajo demanda)

/** Tempo con el que nace un proyecto en blanco: el único que no eligió nadie. */
export const DEFAULT_TEMPO = 140;

/** ¿Sigue en blanco? Sin canales ni clips no hay nada que oír ni que perder. */
export function isProjectEmpty(project: Pick<Project, 'channelOrder' | 'clips'>): boolean {
  if (project.channelOrder.length > 0) return false;
  for (const clip of Object.values(project.clips)) if (clip) return false;
  return true;
}

export function createEmptyProject(title = tr('Nuevo proyecto', 'New project')): Project {
  const arrangement: Arrangement = { id: newId(), name: tr('Arreglo 1', 'Arrangement 1') };
  const pattern = createPattern(0);
  // Los pools de entidad nacen SIN PROTOTIPO: son claves en objetos planos y una
  // clave heredada (`__proto__`) se leería como si existiera —y un `patch` encima
  // escribiría sobre el prototipo de todo el proceso—. Con el pool sin
  // prototipo, una clave así es un dato inerte. El rechazo con nombre lo hace el
  // bus al aplicar (`assertNoReservedIds`); esto es la barrera de fondo.
  // Ver `model/entity-id.ts`.
  const tracks: Record<string, PlaylistTrack> = nullPool();
  for (let i = 0; i < 8; i++) {
    const t = createPlaylistTrack(arrangement.id, i);
    tracks[t.id] = t;
  }
  const patterns: Record<string, Pattern> = nullPool();
  patterns[pattern.id] = pattern;
  const arrangements: Record<string, Arrangement> = nullPool();
  arrangements[arrangement.id] = arrangement;
  return {
    formatVersion: FORMAT_VERSION,
    id: newId(),
    meta: { title, author: '', comments: '' },
    tempo: DEFAULT_TEMPO,
    timeSig: { num: 4, den: 4 },
    swing: 0,
    channels: nullPool(),
    channelOrder: [],
    channelGroups: nullPool(),
    channelGroupOrder: [],
    patterns,
    patternOrder: [pattern.id],
    arrangements,
    arrangementOrder: [arrangement.id],
    activeArrangementId: arrangement.id,
    playlistTracks: tracks,
    clips: nullPool(),
    markers: nullPool(),
    sections: nullPool(),
    lfos: nullPool(),
    // Sin rutas declaradas: la entrada se resuelve a la implícita (el par 1-2
    // con los ajustes de la app), que es como grabó Orbit desde el principio.
    inputRoutes: nullPool(),
    inputRouteOrder: [],
    mixer: Array.from({ length: DEFAULT_MIXER_TRACKS }, (_, i) => createMixerTrack(i)),
    samples: nullPool(),
    // Sin letra: las transcripciones nacen cuando alguien transcribe un audio.
    // Sin `prompterTrackId`: ausente es "el teleprompter no lee ninguna pista".
    transcripts: nullPool(),
    migrations: MIGRATIONS.map((m) => m.id),
  };
}
