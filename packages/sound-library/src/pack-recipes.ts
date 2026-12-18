/**
 * Recetas de packs a medida: "dame 12 hats de drill".
 *
 * Cada sonido es un proyecto compilado mínimo —un canal del motor de la app,
 * una nota y, si hace falta, un par de efectos en el master— listo para
 * `renderProject`. Es el mismo camino con el que se generó el pack de fábrica
 * (packages/sound-library/generate), pero aquí vive en `src/` porque lo usa la
 * app en caliente: Claude pide un pack por su tool y esto decide QUÉ hay que
 * renderizar; quien lo renderiza y lo escribe es el runner de la UI.
 *
 * Determinista de punta a punta: las variaciones salen de un hash del índice
 * (más la semilla que se pida), nunca de Math.random. Dos veces el mismo
 * encargo dan exactamente el mismo pack, que es lo que permite rehacerlo si se
 * borra y que un test lo compare.
 */

import type {
  CompiledAutomationEvent,
  CompiledChannel,
  CompiledEffect,
  CompiledMixerTrack,
  CompiledNoteEvent,
  CompiledProject,
} from '@orbit/engine/protocol';
import type { SoundCategory } from './types';
import {
  densityOf,
  isLastBarOfSection,
  planSections,
  sectionAt,
  totalBars,
} from './pack-structure';

// ── Encargo ──────────────────────────────────────────────────────────────────

export const PACK_FAMILIES = [
  'kicks',
  'snares',
  'claps',
  'hats',
  'openhats',
  'percs',
  '808s',
  'impacts',
  'risers',
  'downlifters',
  'melodic-loops',
  'drum-loops',
  'bass-loops',
  'beats',
] as const;
export type PackFamily = (typeof PACK_FAMILIES)[number];

export const PACK_STYLES = ['trap', 'drill', 'boombap', 'latin', 'house', 'techno', 'lofi'] as const;
export type PackStyle = (typeof PACK_STYLES)[number];

export const MAX_PACK_SOUNDS = 32;
const DEFAULT_COUNT = 8;
/**
 * Los beats con estructura no son one-shots: cada uno es un tema de 20 a 36
 * compases, o sea entre medio minuto y minuto y medio de WAV. Ocho de esos se
 * comerían el tope de 64 MB del pack antes de acabar, así que esta familia
 * tiene su propio tope y su propio valor por defecto.
 */
export const MAX_STRUCTURED_BEATS = 4;

/**
 * Presupuesto de bytes del pack ANTES de renderizar: el guardado corta en
 * 64 MB, y un pack de `beats` a 82 BPM con cuatro loops se iba a 68 MB. Se
 * renderizaba entero (minutos de CPU) y fallaba al final sin escribir nada.
 * 56 MB deja margen para el manifest y los nombres.
 */
export const PACK_BYTE_BUDGET = 56 * 1024 * 1024;

/** Bytes de un WAV 16-bit estéreo a 44,1 kHz (lo que escribe el generador). */
const WAV_BYTES_PER_SEC = 44100 * 2 * 2;

/** Bytes estimados de un plan (tope de duración × formato del WAV). */
export function plannedBytes(sounds: readonly Pick<PackSoundSpec, 'maxSec'>[]): number {
  let bytes = 0;
  for (const sound of sounds) bytes += Math.ceil(sound.maxSec * WAV_BYTES_PER_SEC);
  return bytes;
}
const DEFAULT_BEAT_COUNT = 2;

export interface PackRequest {
  family: PackFamily;
  /** Carácter del pack; por defecto 'trap'. */
  style?: PackStyle;
  /** Cuántos sonidos (1..32, por defecto 8). */
  count?: number;
  /** Nombre visible del pack; por defecto sale de familia + estilo. */
  name?: string;
  /** Nota raíz de los 808s ('C', 'D#', 'F'…); por defecto 'C'. */
  key?: string;
  /** Desplaza TODAS las variaciones sin cambiar nada más. */
  seed?: number;
}

export interface PackSoundSpec {
  /** Id estable dentro del pack, ej. "hats/hat-03". */
  id: string;
  name: string;
  category: SoundCategory;
  subcategory?: string;
  /** Ruta del WAV relativa a la raíz del pack. */
  file: string;
  tags: string[];
  keyRoot?: string;
  gainSuggestion: number;
  /** Qué hay que renderizar. */
  project: CompiledProject;
  /** Cola a renderizar después del final del timeline, en segundos. */
  tail: number;
  /** Tope duro de duración del archivo. */
  maxSec: number;
  /**
   * Loops: compases exactos que hay que dejar en el archivo. Un loop no se
   * recorta por umbral —quedaría corto y no encajaría con nada—: se corta
   * justo en el beat, aunque la cola de la reverb siga sonando.
   */
  exactBeats?: number;
  /** BPM real del loop (va al manifest para el browser). */
  bpm?: number;
}

export interface PackPlan {
  /** Nombre visible ("Hats de drill"). */
  name: string;
  /** Carpeta del pack, en minúsculas y sin acentos. */
  slug: string;
  family: PackFamily;
  style: PackStyle;
  sounds: PackSoundSpec[];
}

// ── Variación determinista ───────────────────────────────────────────────────

/** Hash FNV-1a de una cadena (misma idea que el generador de fábrica). */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Valor 0..1 estable para (índice, semilla, campo). */
function unit(index: number, seed: number, field: string): number {
  return hash(`${field}:${index}:${seed}`) / 0x100000000;
}

/**
 * Reparte `count` valores por el rango [min, max]: el primero abajo, el último
 * arriba y el resto escalonado con un empujón propio de cada uno. Así un pack
 * de 12 hats recorre TODO el carácter de la familia en vez de amontonar doce
 * variaciones parecidas alrededor del centro.
 */
function spread(
  index: number,
  count: number,
  seed: number,
  field: string,
  min: number,
  max: number,
): number {
  const step = count <= 1 ? 0.5 : index / (count - 1);
  const jitter = (unit(index, seed, field) - 0.5) * ((max - min) / Math.max(2, count));
  return Math.min(max, Math.max(min, min + step * (max - min) + jitter));
}

// ── Constructores de proyecto ────────────────────────────────────────────────

/** Piezas del kit de drums (DRUM_MAP de core/model/params.ts). */
const DRUM = {
  kick: 36,
  rim: 37,
  snare: 38,
  clap: 39,
  hat: 42,
  tom: 45,
  openhat: 46,
  conga: 48,
  crash: 49,
  shaker: 70,
} as const;

/**
 * Nombre de nota con sostenido que entiende el pack, o `null` si no es una nota.
 *
 * Acepta bemoles («Bb», «Eb», «Gb», con `b` o `♭») y los pasa a su sostenido:
 * en trap y reggaetón lo habitual es Bb o Eb menor, y `compose_beat`, `riff` y
 * `tune_to_song` ya los aceptaban, pero aquí «Bb» se volvía «BB» y daba
 * «Tonalidad desconocida». La escritura de los nombres del pack (`A#m`, raíz
 * de los 808s) sigue con sostenidos, así que un pack en Bb sale igual que uno
 * en A#.
 */
export function normalizePackKey(key: string): string | null {
  const m = /^\s*([A-Ga-g])\s*([#♯b♭]?)\s*$/.exec(key);
  if (!m) return null;
  const letters = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  let pc = NOTE_OFFSETS[m[1]!.toUpperCase()]!;
  if (m[2] === '#' || m[2] === '♯') pc += 1;
  if (m[2] === 'b' || m[2] === '♭') pc -= 1;
  return letters[(pc + 12) % 12]!;
}

/** ¿Es una nota que entiende el pack (con sostenido o con bemol)? */
export function isPackKey(key: string): boolean {
  return normalizePackKey(key) !== null;
}

export function packKeys(): string[] {
  return Object.keys(NOTE_OFFSETS);
}

const NOTE_OFFSETS: Record<string, number> = {  C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11,
};

function channel(kind: string, params: Record<string, number>, volume = 0.85): CompiledChannel {
  return {
    id: 'ch-0',
    kind: kind as CompiledChannel['kind'],
    params,
    volume,
    pan: 0,
    audible: true,
    mixerTrack: 0,
  };
}

function effect(kind: string, params: Record<string, number>, mix = 1): CompiledEffect {
  return { id: `fx-${kind}`, kind: kind as CompiledEffect['kind'], enabled: true, mix, params };
}

function note(
  start: number,
  duration: number,
  key: number,
  velocity = 1,
  slide = false,
): CompiledNoteEvent {
  return { start, duration, key, velocity, pan: 0, slide, channelIndex: 0 };
}

function project(o: {
  lengthBeats: number;
  channels: CompiledChannel[];
  events: CompiledNoteEvent[];
  masterSlots?: CompiledEffect[];
  automation?: CompiledAutomationEvent[];
  /** BPM del proyecto (los one-shots dan igual; los loops no). */
  tempo?: number;
}): CompiledProject {
  const master: CompiledMixerTrack = {
    id: 'master',
    volume: 1,
    pan: 0,
    stereoWidth: 1,
    eqLow: 0,
    eqMid: 0,
    eqHigh: 0,
    audible: true,
    slots: o.masterSlots ?? [],
    routeTo: null,
    sends: [],
  };
  return {
    tempo: o.tempo ?? 120,
    lengthBeats: o.lengthBeats,
    channels: o.channels,
    // ORDENADOS por posición, sí o sí. El kernel recorre los eventos con un
    // cursor que solo avanza (`triggerRange`): lo que llega después de algo que
    // empieza más tarde NO se dispara, se descarta en silencio. `compileProject`
    // ordena por eso mismo, pero estos proyectos se montan a mano y aquí faltaba
    // — el break del generador perdía la caja (medido: el RMS sube de 0.1803 a
    // 0.2023 al ordenarlo) y a un beat entero le faltaban batería y 808 enteros.
    events: [...o.events].sort((a, b) => a.start - b.start),
    audioClips: [],
    automation: o.automation ?? [],
    lfos: [],
    mixer: [master],
    mixerOrder: [0],
  };
}

/** Rampa exponencial muestreada (para los barridos de filtro). */
function expRamp(from: number, to: number, beats: number, step = 0.25): number[] {
  const n = Math.max(1, Math.ceil(beats / step));
  const out: number[] = [];
  for (let i = 0; i <= n; i++) out.push(from * Math.pow(to / from, i / n));
  return out;
}

// ── Carácter de cada estilo ──────────────────────────────────────────────────

interface StyleTraits {
  /** Kit de drums: 0 trap · 1 boom bap · 2 latin. */
  kit: number;
  /** Multiplicador del decay (lo corto o largo que suena el estilo). */
  decay: number;
  /** Pegada. */
  punch: number;
  /** Suciedad del master (0 = limpio). */
  dirt: number;
}

const STYLES: Record<PackStyle, StyleTraits> = {
  trap: { kit: 0, decay: 1, punch: 0.7, dirt: 0 },
  drill: { kit: 0, decay: 0.8, punch: 0.85, dirt: 0.15 },
  boombap: { kit: 1, decay: 1.05, punch: 0.55, dirt: 0.25 },
  latin: { kit: 2, decay: 1, punch: 0.6, dirt: 0 },
  house: { kit: 0, decay: 0.7, punch: 0.85, dirt: 0.1 },
  techno: { kit: 0, decay: 0.75, punch: 0.95, dirt: 0.35 },
  lofi: { kit: 1, decay: 1.1, punch: 0.45, dirt: 0.5 },
};

/** Tempo típico de cada estilo: el BPM con el que sale el loop. */
const STYLE_BPM: Record<PackStyle, number> = {
  trap: 140,
  drill: 142,
  boombap: 90,
  latin: 100,
  house: 124,
  techno: 132,
  lofi: 82,
};

/** Instrumento con el que canta cada estilo en los loops melódicos. */
const STYLE_LEAD: Record<PackStyle, string> = {
  trap: 'supersaw',
  drill: 'fm',
  boombap: 'fm',
  latin: 'synth',
  house: 'supersaw',
  techno: 'synth',
  lofi: 'fm',
};

/** Escala menor natural en semitonos (los loops viven en menor, como el género). */
const MINOR = [0, 2, 3, 5, 7, 8, 10];

/**
 * Progresiones por estilo, en GRADOS de la escala menor (0 = tónica), un
 * acorde por compás. Son las de siempre en cada género: i–VI–III–VII para
 * el trap, i–VII–VI–V para el drill, ii–V–i para el boom bap...
 */
const PROGRESSIONS: Record<PackStyle, number[][]> = {
  trap: [
    [0, 5, 2, 6],
    [0, 3, 4, 3],
  ],
  drill: [
    [0, 6, 5, 4],
    [0, 4, 5, 6],
  ],
  boombap: [
    [0, 3, 4, 0],
    [1, 4, 0, 0],
  ],
  latin: [
    [0, 5, 3, 4],
    [0, 3, 5, 4],
  ],
  house: [
    [0, 4, 5, 3],
    [5, 4, 0, 0],
  ],
  techno: [
    [0, 0, 5, 5],
    [0, 6, 0, 6],
  ],
  lofi: [
    [0, 3, 5, 4],
    [1, 4, 0, 5],
  ],
};

/**
 * Tríada del grado dado sobre la escala menor, en semitonos desde la tónica:
 * grados 1º, 3º y 5º de la escala contando desde él, subiendo de octava al
 * pasar de la séptima.
 */
function triad(degree: number): number[] {
  return [0, 2, 4].map((step) => {
    const d = degree + step;
    return MINOR[d % 7]! + 12 * Math.floor(d / 7);
  });
}

/** Efectos de master que le dan al estilo su suciedad (vacío si va limpio). */
function dirtSlots(style: PackStyle, index: number, seed: number): CompiledEffect[] {
  const { dirt } = STYLES[style];
  if (dirt <= 0) return [];
  const slots: CompiledEffect[] = [
    effect(
      'distortion',
      { drive: 0.2 + dirt * 0.6, tone: 4000, mode: 0, output: 1 },
      Math.min(0.9, dirt + 0.2),
    ),
  ];
  if (style === 'lofi') {
    slots.push(effect('vinyl', { crackle: 0.3, noise: 0.25, wow: 0.2, flutter: 0.25, tone: 8000 }, 0.5));
    slots.push(
      effect(
        'bitcrush',
        { bits: 9 + Math.round(unit(index, seed, 'bits') * 3), downsample: 4 },
        0.35,
      ),
    );
  }
  return slots;
}

// ── Familias ─────────────────────────────────────────────────────────────────

interface FamilyTraits {
  /** Cómo se llama en singular (para nombres y ficheros). */
  singular: string;
  category: SoundCategory;
  gain: number;
}

const FAMILIES: Record<PackFamily, FamilyTraits> = {
  kicks: { singular: 'kick', category: 'drums', gain: 0.9 },
  snares: { singular: 'snare', category: 'drums', gain: 0.85 },
  claps: { singular: 'clap', category: 'drums', gain: 0.85 },
  hats: { singular: 'hat', category: 'drums', gain: 0.55 },
  openhats: { singular: 'openhat', category: 'drums', gain: 0.6 },
  percs: { singular: 'perc', category: 'percusion-latina', gain: 0.7 },
  '808s': { singular: '808', category: '808s', gain: 0.9 },
  impacts: { singular: 'impact', category: 'fx', gain: 0.8 },
  risers: { singular: 'riser', category: 'fx', gain: 0.8 },
  downlifters: { singular: 'downlifter', category: 'fx', gain: 0.8 },
  'melodic-loops': { singular: 'loop', category: 'melodic-loops', gain: 0.7 },
  'drum-loops': { singular: 'break', category: 'drums', gain: 0.85 },
  'bass-loops': { singular: 'bass', category: '808s', gain: 0.85 },
  beats: { singular: 'beat', category: 'melodic-loops', gain: 0.8 },
};

/** Golpe de batería: canal 'drums' con su kit y su pieza. */
function drumHit(
  style: PackStyle,
  key: number,
  index: number,
  count: number,
  seed: number,
  range: { tone: [number, number]; decay: [number, number]; punch: [number, number] },
  tail = 0.6,
): Pick<PackSoundSpec, 'project' | 'tail' | 'maxSec'> {
  const traits = STYLES[style];
  const tone = spread(index, count, seed, 'tone', range.tone[0], range.tone[1]);
  const decay = spread(index, count, seed, 'decay', range.decay[0], range.decay[1]) * traits.decay;
  const punch = spread(index, count, seed, 'punch', range.punch[0], range.punch[1]) * traits.punch;
  const slots = dirtSlots(style, index, seed);
  return {
    project: project({
      lengthBeats: 8,
      channels: [channel('drums', { kit: traits.kit, tone, decay, punch })],
      events: [note(0, 8, key, 1)],
      ...(slots.length > 0 ? { masterSlots: slots } : {}),
    }),
    tail,
    maxSec: 4,
  };
}

/** Percusión: rota entre las piezas del kit latino. */
const PERC_PIECES = [DRUM.conga, DRUM.shaker, DRUM.rim, DRUM.tom] as const;
const PERC_NAMES = ['Conga', 'Shaker', 'Clave', 'Timbal'] as const;

/** 808: nota sostenida del sub808 con su drive. */
function sub808(
  index: number,
  count: number,
  seed: number,
  rootKey: number,
): Pick<PackSoundSpec, 'project' | 'tail' | 'maxSec'> {
  const decay = spread(index, count, seed, 'decay', 0.6, 1.9);
  const drive = spread(index, count, seed, 'drive', 0.25, 0.95);
  const tone = spread(index, count, seed, 'tone', 600, 1800);
  const hold = 2 + decay * 2;
  return {
    project: project({
      lengthBeats: Math.ceil(hold) + 2,
      channels: [channel('sub808', { tune: 0, decay, drive, glide: 0.05, punch: 0.35, tone })],
      events: [note(0, hold, rootKey, 1)],
    }),
    tail: 1,
    maxSec: 4,
  };
}

/** Barrido de supersaw: hacia arriba (riser) o hacia abajo (downlifter). */
function sweep(
  index: number,
  count: number,
  seed: number,
  up: boolean,
): Pick<PackSoundSpec, 'project' | 'tail' | 'maxSec'> {
  const beats = spread(index, count, seed, 'beats', 4, 8);
  const key = 40 + Math.round(spread(index, count, seed, 'key', 0, 7));
  const low = 220 + spread(index, count, seed, 'low', 0, 180);
  const high = 6000 + spread(index, count, seed, 'high', 0, 5000);
  return {
    project: project({
      lengthBeats: beats,
      channels: [
        channel(
          'supersaw',
          {
            detune: spread(index, count, seed, 'detune', 0.35, 0.85),
            blend: 0.85,
            cutoff: 14000,
            attack: up ? 1.2 : 0.05,
            release: 0.35,
            width: 0.9,
            octave: 0,
          },
          0.85,
        ),
      ],
      events: [note(0, beats - 0.2, key, 1), note(0, beats - 0.2, key + 12, 0.8)],
      masterSlots: [
        effect(
          'autofilter',
          {
            type: 0,
            cutoff: up ? low : high,
            resonance: 0.55,
            lfoRate: 0.05,
            lfoAmount: 0,
            envAmount: 0,
          },
          1,
        ),
        effect('reverb', { size: 0.8, damp: 0.3, width: 1, predelay: 0 }, 0.35),
      ],
      automation: [
        {
          startBeat: 0,
          step: 0.25,
          values: up ? expRamp(low, high, beats) : expRamp(high, low, beats),
          target: { scope: 'effect', trackIndex: 0, slotIndex: 0, key: 'cutoff' },
        },
      ],
    }),
    tail: 1.5,
    maxSec: beats / 2 + 1.6,
  };
}

// ── Loops ──────────────────────────────────────────────────────────
// Cuatro compases (o dos en la batería) que EMPIEZAN y ACABAN en el beat: el
// archivo se corta exacto para que encaje con cualquier proyecto al tempo del
// pack. Y lo que cambia entre variaciones no es solo el timbre —es la
// progresión, el ritmo y la densidad—, que es lo que separa un loop de un
// one-shot con otro filtro.

type LoopSpec = Pick<PackSoundSpec, 'project' | 'tail' | 'maxSec' | 'exactBeats' | 'bpm'>;

/** Segundos que dura un tramo de beats al tempo dado. */
function beatsToSec(beats: number, bpm: number): number {
  return (beats * 60) / bpm;
}

/** Loop melódico: cuatro compases de progresión, con su ritmo. */
function melodicLoop(
  style: PackStyle,
  index: number,
  count: number,
  seed: number,
  root: number,
): LoopSpec {
  const bpm = STYLE_BPM[style];
  const beats = 16;
  const progressions = PROGRESSIONS[style];
  const progression = progressions[index % progressions.length]!;
  /** 0 acordes sostenidos - 1 stabs a corcheas - 2 arpegio a semicorcheas. */
  const shape = index % 3;
  const events: CompiledNoteEvent[] = [];

  progression.forEach((degree, bar) => {
    const chord = triad(degree).map((semi) => root + semi);
    const barStart = bar * 4;
    if (shape === 0) {
      for (const key of chord) events.push(note(barStart, 3.6, key, 0.85));
    } else if (shape === 1) {
      for (let step = 0; step < 8; step++) {
        // Corcheas con hueco: lo justo para que el acorde respire.
        if (step === 1 || step === 5) continue;
        for (const key of chord) {
          events.push(note(barStart + step * 0.5, 0.4, key, step % 2 === 0 ? 0.9 : 0.7));
        }
      }
    } else {
      for (let step = 0; step < 16; step++) {
        const key = chord[step % chord.length]! + (step >= 8 ? 12 : 0);
        events.push(note(barStart + step * 0.25, 0.22, key, step % 4 === 0 ? 0.95 : 0.75));
      }
    }
  });

  const lead = STYLE_LEAD[style];
  const cutoff = spread(index, count, seed, 'cutoff', 1400, 6000);
  const params: Record<string, number> =
    lead === 'supersaw'
      ? {
          detune: spread(index, count, seed, 'detune', 0.3, 0.7),
          blend: 0.8,
          cutoff,
          attack: shape === 0 ? 0.03 : 0.005,
          release: 0.3,
          width: 0.85,
          octave: 0,
        }
      : lead === 'fm'
        ? {
            ratio: 2,
            index: spread(index, count, seed, 'fm', 1.6, 4),
            indexDecay: 0.3,
            attack: 0.004,
            decay: 1.1,
            sustain: shape === 0 ? 0.35 : 0,
            release: 0.3,
            octave: 0,
          }
        : {
            wave: 0,
            cutoff,
            resonance: 0.25,
            envAmount: 0.4,
            attack: 0.004,
            decay: 0.4,
            sustain: shape === 0 ? 0.5 : 0.1,
            release: 0.25,
            unison: 2,
            detune: 0.08,
          };

  return {
    project: project({
      tempo: bpm,
      lengthBeats: beats,
      channels: [channel(lead, params, 0.7)],
      events,
      masterSlots: [
        ...dirtSlots(style, index, seed),
        effect('reverb', { size: 0.5, damp: 0.45, width: 1, predelay: 0.01 }, 0.2),
      ],
    }),
    tail: 0.5,
    maxSec: beatsToSec(beats, bpm) + 0.5,
    exactBeats: beats,
    bpm,
  };
}

/** Break de batería: dos compases del kit del estilo, con su densidad. */
function drumLoop(style: PackStyle, index: number, count: number, seed: number): LoopSpec {
  const bpm = STYLE_BPM[style];
  const beats = 8;
  const steps = 32; // semicorcheas
  const traits = STYLES[style];
  const events: CompiledNoteEvent[] = [];
  const at = (step: number) => step * 0.25;

  // Bombo: patrón base del estilo más un golpe fantasma que se mueve con el
  // índice (es lo que hace que dos breaks del mismo pack no sean el mismo).
  const kickSteps =
    style === 'house' || style === 'techno'
      ? [0, 8, 16, 24]
      : style === 'boombap' || style === 'lofi'
        ? [0, 10, 16, 26]
        : [0, 6, 16, 22];
  const ghostKick = Math.floor(unit(index, seed, 'ghost') * steps);
  for (const step of new Set([...kickSteps, ghostKick])) {
    events.push(note(at(step), 0.25, DRUM.kick, step === ghostKick ? 0.6 : 1));
  }

  // Caja (o clap en house), a tiempo en el 2 y el 4 de cada compás.
  const snareKey = style === 'house' ? DRUM.clap : DRUM.snare;
  for (const step of [4, 12, 20, 28]) events.push(note(at(step), 0.25, snareKey, 0.95));
  if (unit(index, seed, 'ghostsnare') > 0.5) {
    events.push(note(at(30), 0.25, DRUM.snare, 0.45));
  }

  // Hats a corcheas o a semicorcheas según la variación, con acento a tiempo.
  const every = index % 2 === 0 ? 2 : 1;
  for (let step = 0; step < steps; step += every) {
    events.push(note(at(step), 0.2, DRUM.hat, step % 4 === 0 ? 0.9 : 0.6));
  }
  if (style === 'trap' || style === 'drill') {
    // Redoble de tresillos al cerrar: marca de la casa.
    for (let i = 0; i < 6; i++) {
      events.push(note(at(28) + i * (1 / 12), 0.08, DRUM.hat, 0.5 + i * 0.06));
    }
  }
  events.push(note(at(steps - 2), 0.5, DRUM.openhat, 0.7));

  return {
    project: project({
      tempo: bpm,
      lengthBeats: beats,
      channels: [
        channel('drums', {
          kit: traits.kit,
          tone: spread(index, count, seed, 'tone', 0.35, 0.7),
          decay: 0.9 * traits.decay,
          punch: traits.punch,
        }),
      ],
      events,
      masterSlots: dirtSlots(style, index, seed),
    }),
    tail: 0.4,
    maxSec: beatsToSec(beats, bpm) + 0.4,
    exactBeats: beats,
    bpm,
  };
}

/** Línea de 808: la raíz de cada acorde, con glide donde toca. */
function bassLoop(
  style: PackStyle,
  index: number,
  count: number,
  seed: number,
  root: number,
): LoopSpec {
  const bpm = STYLE_BPM[style];
  const beats = 16;
  const progressions = PROGRESSIONS[style];
  const progression = progressions[index % progressions.length]!;
  const events: CompiledNoteEvent[] = [];
  /** Con glide, la segunda nota del compás se desliza desde la primera. */
  const glide = index % 2 === 1;

  progression.forEach((degree, bar) => {
    const key = root + MINOR[degree % 7]! + 12 * Math.floor(degree / 7);
    const barStart = bar * 4;
    events.push(note(barStart, glide ? 2.4 : 3.4, key, 1));
    if (glide) {
      // Nota corta una quinta arriba que el 808 enlaza con slide.
      events.push(note(barStart + 2.5, 1.2, key + 7, 0.9, true));
    } else if (unit(index, seed, `extra${bar}`) > 0.55) {
      events.push(note(barStart + 3, 0.8, key + 12, 0.8));
    }
  });

  return {
    project: project({
      tempo: bpm,
      lengthBeats: beats,
      channels: [
        channel('sub808', {
          tune: 0,
          decay: spread(index, count, seed, 'decay', 0.9, 1.8),
          drive: spread(index, count, seed, 'drive', 0.3, 0.8),
          glide: glide ? 0.12 : 0.05,
          punch: 0.4,
          tone: spread(index, count, seed, 'tone', 700, 1500),
        }),
      ],
      events,
      masterSlots: dirtSlots(style, index, seed),
    }),
    tail: 0.6,
    maxSec: beatsToSec(beats, bpm) + 0.6,
    exactBeats: beats,
    bpm,
  };
}

/** Canal con su índice (los loops de una sola pista usan el helper corto). */
function channelAt(
  index: number,
  kind: string,
  params: Record<string, number>,
  volume = 0.85,
): CompiledChannel {
  return { ...channel(kind, params, volume), id: `ch-${index}` };
}

/** Nota en un canal concreto. */
function noteOn(
  channelIndex: number,
  start: number,
  duration: number,
  key: number,
  velocity = 1,
  slide = false,
): CompiledNoteEvent {
  return { ...note(start, duration, key, velocity, slide), channelIndex };
}

/**
 * Un beat ENTERO: intro, subida, drop, vuelta y cierre encadenados.
 *
 * Aquí está la diferencia con un loop, y no es la duración: es que cada compás
 * sabe en qué sección está y suena distinto por eso. La batería entra donde
 * toca, el 808 desaparece en la vuelta para que el drop siguiente vuelva a
 * pegar, los hats se doblan en la subida y el redoble de caja anuncia lo que
 * viene. La forma la decide pack-structure.ts; aquí solo se toca.
 *
 * Tres pistas de verdad (batería, 808, melodía), no tres archivos: sale un WAV
 * con el tema montado.
 */
function structuredBeat(
  style: PackStyle,
  index: number,
  count: number,
  seed: number,
  root: number,
): LoopSpec {
  const bpm = STYLE_BPM[style];
  const sections = planSections(index);
  const bars = totalBars(sections);
  const beats = bars * 4;
  const traits = STYLES[style];
  const progressions = PROGRESSIONS[style];
  const progression = progressions[index % progressions.length]!;
  const lead = STYLE_LEAD[style];
  const events: CompiledNoteEvent[] = [];

  const DRUMS = 0;
  const BASS = 1;
  const LEAD = 2;
  /**
   * La melodía canta TRES octavas por encima de la raíz del 808. Dos no bastan:
   * a esa altura los acordes caen encima del sub (130 Hz contra 33 Hz) y se
   * comen el grave — medido, la intro con acordes sostenidos tenía MÁS energía
   * baja que el drop entero, que es exactamente lo contrario de lo que un drop
   * debe hacer.
   */
  const melodyRoot = root + 36;

  /**
   * Bombo de UN compás, en semicorcheas (0..15). Ojo: el break de `drumLoop`
   * usa un patrón de DOS compases, y reutilizarlo aquí tal cual metía golpes
   * en el compás siguiente.
   */
  const kickSteps =
    style === 'house' || style === 'techno'
      ? [0, 4, 8, 12]
      : style === 'boombap' || style === 'lofi'
        ? [0, 10]
        : [0, 6];
  const snareKey = style === 'house' ? DRUM.clap : DRUM.snare;

  for (let bar = 0; bar < bars; bar++) {
    const section = sectionAt(sections, bar)!;
    const d = densityOf(section.kind);
    const barStart = bar * 4;
    const last = isLastBarOfSection(sections, bar);
    const degree = progression[bar % progression.length]!;
    const chord = triad(degree).map((semi) => melodyRoot + semi);
    const bassKey = root + MINOR[degree % 7]! + 12 * Math.floor(degree / 7);

    // ── Melodía: sostenida cuando el tema respira, a stabs cuando pega ──
    if (d.melody > 0) {
      const vel = 0.55 + 0.4 * d.melody;
      if (section.kind === 'drop' || section.kind === 'build') {
        for (let step = 0; step < 8; step++) {
          if (step === 1 || step === 5) continue; // el hueco de siempre
          for (const key of chord) {
            events.push(noteOn(LEAD, barStart + step * 0.5, 0.4, key, vel * (step % 2 ? 0.8 : 1)));
          }
        }
      } else {
        for (const key of chord) events.push(noteOn(LEAD, barStart, 3.6, key, vel));
      }
    }

    // ── 808: la raíz del acorde, con slide en el drop ──
    if (d.bass > 0) {
      const vel = 0.6 + 0.4 * d.bass;
      events.push(noteOn(BASS, barStart, section.kind === 'drop' ? 2.4 : 3.4, bassKey, vel));
      if (section.kind === 'drop' && unit(index + bar, seed, 'slide') > 0.4) {
        events.push(noteOn(BASS, barStart + 2.5, 1.2, bassKey + 7, vel * 0.9, true));
      }
    }

    // ── Bombo y caja ──
    if (d.drums > 0) {
      // En la subida el bombo se calla en el último compás: lo que hace que el
      // drop entre es el silencio de antes, no el golpe.
      const sinBombo = d.roll && last;
      // Con la batería a media asta se quedan los golpes de los tiempos
      // fuertes: bajar el volumen no baja la energía, quitar golpes sí.
      const kicks = d.drums >= 1 ? kickSteps : kickSteps.filter((_, i) => i % 2 === 0);
      if (!sinBombo) {
        for (const step of kicks) {
          events.push(noteOn(DRUMS, barStart + step * 0.25, 0.25, DRUM.kick, 0.6 + 0.4 * d.drums));
        }
      }
      for (const step of [4, 12]) {
        events.push(noteOn(DRUMS, barStart + step * 0.25, 0.25, snareKey, 0.55 + 0.4 * d.drums));
      }
    }

    // ── Hats ──
    if (d.hats > 0) {
      const every = d.doubleHats ? 1 : 2;
      for (let step = 0; step < 16; step += every) {
        const vel = (step % 4 === 0 ? 0.85 : 0.55) * (0.5 + 0.5 * d.hats);
        events.push(noteOn(DRUMS, barStart + step * 0.25, 0.2, DRUM.hat, vel));
      }
    }

    // ── Redoble de caja al cerrar la subida ──
    if (d.roll && last) {
      for (let i = 0; i < 16; i++) {
        events.push(
          noteOn(DRUMS, barStart + 2 + i * 0.125, 0.1, snareKey, 0.35 + (i / 16) * 0.6),
        );
      }
    }

    // ── Plato al entrar el drop ──
    if (section.kind === 'drop' && bar === section.startBar) {
      events.push(noteOn(DRUMS, barStart, 1, DRUM.openhat, 0.9));
    }
  }

  const cutoff = spread(index, count, seed, 'cutoff', 1800, 6000);
  const leadParams: Record<string, number> =
    lead === 'supersaw'
      ? { detune: 0.45, blend: 0.8, cutoff, attack: 0.01, release: 0.3, width: 0.85, octave: 0 }
      : lead === 'fm'
        ? {
            ratio: 2,
            index: spread(index, count, seed, 'fm', 1.6, 3.6),
            indexDecay: 0.3,
            attack: 0.004,
            decay: 1.1,
            sustain: 0.3,
            release: 0.3,
            octave: 0,
          }
        : {
            wave: 0,
            cutoff,
            resonance: 0.25,
            envAmount: 0.4,
            attack: 0.004,
            decay: 0.4,
            sustain: 0.4,
            release: 0.25,
            unison: 2,
            detune: 0.08,
          };

  return {
    project: project({
      tempo: bpm,
      lengthBeats: beats,
      // Mezcla de beat, no de loop: mandan la batería y el 808, y la melodía
      // acompaña. Con el lead arriba, el limiter del master lo usa a él de
      // referencia y el drop entra igual de fuerte que la intro.
      channels: [
        channelAt(
          DRUMS,
          'drums',
          {
            kit: traits.kit,
            tone: spread(index, count, seed, 'tone', 0.35, 0.7),
            decay: 0.9 * traits.decay,
            punch: traits.punch,
          },
          1,
        ),
        channelAt(
          BASS,
          'sub808',
          {
            tune: 0,
            decay: spread(index, count, seed, 'decay', 1, 1.8),
            drive: spread(index, count, seed, 'drive', 0.35, 0.8),
            glide: 0.1,
            punch: 0.4,
            tone: spread(index, count, seed, 'bass-tone', 700, 1500),
          },
          1,
        ),
        channelAt(LEAD, lead, leadParams, 0.45),
      ],
      events,
      masterSlots: [
        ...dirtSlots(style, index, seed),
        effect('reverb', { size: 0.45, damp: 0.5, width: 1, predelay: 0.01 }, 0.14),
        effect('limiter', { ceiling: -0.5, release: 0.12 }, 1),
      ],
    }),
    tail: 1.2,
    maxSec: beatsToSec(beats, bpm) + 1.2,
    exactBeats: beats,
    bpm,
  };
}

// ── Encargo -> plan ───────────────────────────────────────────────────────────

export function isPackFamily(value: unknown): value is PackFamily {
  return typeof value === 'string' && (PACK_FAMILIES as readonly string[]).includes(value);
}

export function isPackStyle(value: unknown): value is PackStyle {
  return typeof value === 'string' && (PACK_STYLES as readonly string[]).includes(value);
}

/**
 * Géneros del compositor (y de la mezcla) que no son un estilo de pack, con
 * el estilo que les corresponde. Hay tres vocabularios de género en la app
 * —compositor: trap, reggaeton, neoperreo, boombap, techno, rave; packs: trap,
 * drill, boombap, latin, house, techno, lofi; mezcla: trap, boombap,
 * reggaeton, generico— y «hazme 10 kicks de reggaetón» exigía saber que eso se
 * pide como `latin`.
 */
export const PACK_STYLE_ALIASES: Readonly<Record<string, PackStyle>> = {
  reggaeton: 'latin',
  'reggaetón': 'latin',
  neoperreo: 'latin',
  'neo perreo': 'latin',
  dembow: 'latin',
  rave: 'techno',
  'boom bap': 'boombap',
  'lo-fi': 'lofi',
};

/** Un estilo de pack, o su alias del compositor (`reggaeton` → `latin`); `null` si no es ninguno. */
export function normalizePackStyle(value: unknown): PackStyle | null {
  if (typeof value !== 'string') return null;
  const clean = value.trim().toLowerCase();
  if (isPackStyle(clean)) return clean;
  return Object.hasOwn(PACK_STYLE_ALIASES, clean) ? PACK_STYLE_ALIASES[clean]! : null;
}

/** Texto a slug: minúsculas, sin acentos y solo con letras, números y guiones. */
export function slugifyName(text: string): string {
  // \p{Diacritic} en vez de un rango de combinantes: el rango se escribe con
  // caracteres invisibles y en el código fuente no hay quien lo lea.
  const plain = text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  const slug = plain.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  // El guardado del pack exige `^[a-z0-9][a-z0-9-]{0,63}$`. Sin el tope aquí,
  // un nombre largo renderizaba el pack ENTERO y fallaba al final, cuando ya no
  // servía de nada.
  return (slug.slice(0, 64).replace(/-+$/g, '') || 'pack');
}

const STYLE_LABELS: Record<PackStyle, string> = {
  trap: 'trap',
  drill: 'drill',
  boombap: 'boom bap',
  latin: 'latinos',
  house: 'house',
  techno: 'techno',
  lofi: 'lo-fi',
};

const FAMILY_LABELS: Record<PackFamily, string> = {
  kicks: 'Kicks',
  snares: 'Snares',
  claps: 'Claps',
  hats: 'Hats',
  openhats: 'Open hats',
  percs: 'Percusión',
  '808s': '808s',
  impacts: 'Impactos',
  risers: 'Risers',
  downlifters: 'Downlifters',
  'melodic-loops': 'Loops melódicos',
  'drum-loops': 'Breaks de batería',
  'bass-loops': 'Líneas de 808',
  beats: 'Beats con estructura',
};

/**
 * Traduce el encargo en la lista exacta de sonidos a renderizar. No toca disco
 * ni suena: solo dice qué hay que hacer.
 */
export function planPack(request: PackRequest): PackPlan {
  const family = request.family;
  if (!isPackFamily(family)) throw new Error(`Familia desconocida: ${String(family)}`);
  const style: PackStyle = isPackStyle(request.style) ? request.style : 'trap';
  // Cuántos caben depende de la familia: un beat entero pesa como veinte hats.
  const topeFamilia = family === 'beats' ? MAX_STRUCTURED_BEATS : MAX_PACK_SOUNDS;
  const porDefecto = family === 'beats' ? DEFAULT_BEAT_COUNT : DEFAULT_COUNT;
  // `Number.isFinite` y no `??`: un NaN o un Infinity colándose por el min/max
  // dejaba el bucle sin correr y el encargo devolvía un pack VACÍO en silencio.
  const pedido = Number.isFinite(request.count) ? Math.round(request.count as number) : porDefecto;
  const count = Math.max(1, Math.min(topeFamilia, pedido));
  const seed = Number.isFinite(request.seed) ? Math.round(request.seed as number) : 0;
  const traits = FAMILIES[family];

  // La nota se normaliza antes del lookup: NOTE_OFFSETS escribe en mayúscula y
  // un 'f' (o ' f ') caía a C sin decir nada, desafinando el pack entero.
  // Los bemoles se pasan a su sostenido («Bb» → «A#»): ver `normalizePackKey`.
  const keyName = normalizePackKey(request.key ?? '') ?? 'C';
  const rootKey = 24 + (NOTE_OFFSETS[keyName] ?? 0); // C1 = 24

  const name = request.name?.trim() || `${FAMILY_LABELS[family]} de ${STYLE_LABELS[style]}`;
  const sounds: PackSoundSpec[] = [];

  for (let i = 0; i < count; i++) {
    const num = String(i + 1).padStart(2, '0');
    const id = `${family}/${traits.singular}-${num}`;
    const base = {
      id,
      file: `${id}.wav`,
      category: traits.category,
      gainSuggestion: traits.gain,
      tags: [style, traits.singular],
    };

    switch (family) {
      case 'kicks':
        sounds.push({
          ...base,
          name: `Kick ${STYLE_LABELS[style]} ${num}`,
          subcategory: style,
          ...drumHit(style, DRUM.kick, i, count, seed, {
            tone: [0.15, 0.75],
            decay: [0.5, 1.6],
            punch: [0.45, 1],
          }),
        });
        break;
      case 'snares':
        sounds.push({
          ...base,
          name: `Snare ${STYLE_LABELS[style]} ${num}`,
          subcategory: style,
          ...drumHit(style, DRUM.snare, i, count, seed, {
            tone: [0.25, 0.9],
            decay: [0.6, 1.5],
            punch: [0.4, 0.9],
          }),
        });
        break;
      case 'claps':
        sounds.push({
          ...base,
          name: `Clap ${STYLE_LABELS[style]} ${num}`,
          subcategory: style,
          ...drumHit(style, DRUM.clap, i, count, seed, {
            tone: [0.3, 0.85],
            decay: [0.7, 1.6],
            punch: [0.4, 0.85],
          }),
        });
        break;
      case 'hats':
        sounds.push({
          ...base,
          name: `Hat ${STYLE_LABELS[style]} ${num}`,
          subcategory: style,
          ...drumHit(
            style,
            DRUM.hat,
            i,
            count,
            seed,
            { tone: [0.1, 0.95], decay: [0.45, 1.3], punch: [0.3, 0.7] },
            0.4,
          ),
        });
        break;
      case 'openhats':
        sounds.push({
          ...base,
          name: `Open hat ${STYLE_LABELS[style]} ${num}`,
          subcategory: style,
          ...drumHit(style, DRUM.openhat, i, count, seed, {
            tone: [0.2, 0.9],
            decay: [0.8, 1.8],
            punch: [0.3, 0.7],
          }),
        });
        break;
      case 'percs': {
        const piece = PERC_PIECES[i % PERC_PIECES.length]!;
        sounds.push({
          ...base,
          name: `${PERC_NAMES[i % PERC_NAMES.length]} ${num}`,
          subcategory: style === 'latin' ? undefined : style,
          tags: [style, 'perc', PERC_NAMES[i % PERC_NAMES.length]!.toLowerCase()],
          ...drumHit(
            style,
            piece,
            i,
            count,
            seed,
            { tone: [0.15, 0.95], decay: [0.5, 1.5], punch: [0.35, 0.8] },
            0.5,
          ),
        });
        break;
      }
      case '808s':
        sounds.push({
          ...base,
          name: `808 ${keyName} ${num}`,
          keyRoot: keyName,
          tags: [style, '808', 'sub'],
          ...sub808(i, count, seed, rootKey),
        });
        break;
      case 'impacts':
        sounds.push({
          ...base,
          name: `Impacto ${num}`,
          tags: [style, 'fx', 'impact'],
          ...(() => {
            const hit = drumHit(
              style,
              DRUM.kick,
              i,
              count,
              seed,
              { tone: [0.1, 0.5], decay: [1.2, 1.9], punch: [0.7, 1] },
              3,
            );
            hit.project.mixer[0]!.slots = [
              ...hit.project.mixer[0]!.slots,
              effect(
                'reverb',
                {
                  size: spread(i, count, seed, 'size', 0.6, 0.95),
                  damp: 0.35,
                  width: 1,
                  predelay: 0,
                },
                1,
              ),
            ];
            hit.maxSec = 3.5;
            return hit;
          })(),
        });
        break;
      case 'risers':
        sounds.push({
          ...base,
          name: `Riser ${num}`,
          tags: [style, 'fx', 'riser', 'up'],
          ...sweep(i, count, seed, true),
        });
        break;
      case 'downlifters':
        sounds.push({
          ...base,
          name: `Downlifter ${num}`,
          tags: [style, 'fx', 'down'],
          ...sweep(i, count, seed, false),
        });
        break;
      case 'melodic-loops': {
        const plan = melodicLoop(style, i, count, seed, 48 + (NOTE_OFFSETS[keyName] ?? 0));
        sounds.push({
          ...base,
          name: `Loop ${STYLE_LABELS[style]} ${keyName}m ${num}`,
          subcategory: style,
          keyRoot: keyName,
          tags: [style, 'loop', 'chords', 'menor'],
          ...plan,
        });
        break;
      }
      case 'drum-loops': {
        const plan = drumLoop(style, i, count, seed);
        sounds.push({
          ...base,
          name: `Break ${STYLE_LABELS[style]} ${num}`,
          subcategory: style,
          tags: [style, 'loop', 'break', 'drums'],
          ...plan,
        });
        break;
      }
      case 'bass-loops': {
        const plan = bassLoop(style, i, count, seed, rootKey);
        sounds.push({
          ...base,
          name: `Bajo ${STYLE_LABELS[style]} ${keyName}m ${num}`,
          keyRoot: keyName,
          tags: [style, 'loop', '808', 'bass'],
          ...plan,
        });
        break;
      }
      case 'beats': {
        const plan = structuredBeat(style, i, count, seed, rootKey);
        const bars = Math.round((plan.exactBeats ?? 0) / 4);
        sounds.push({
          ...base,
          name: `Beat ${STYLE_LABELS[style]} ${keyName}m ${num}`,
          subcategory: style,
          keyRoot: keyName,
          tags: [style, 'beat', 'estructura', `${bars} compases`],
          ...plan,
        });
        break;
      }
    }
  }

  // El tope de cantidad no basta: cuatro beats a 82 BPM pesan más de 64 MB. Se
  // recortan los ÚLTIMOS (los del final del pack) hasta que quepa. Nunca se
  // queda sin sonidos: un pack de uno sigue siendo un pack.
  let bytes = plannedBytes(sounds);
  while (sounds.length > 1 && bytes > PACK_BYTE_BUDGET) {
    const dropped = sounds.pop()!;
    bytes -= Math.ceil(dropped.maxSec * WAV_BYTES_PER_SEC);
  }
  return { name, slug: slugifyName(name), family, style, sounds };
}
