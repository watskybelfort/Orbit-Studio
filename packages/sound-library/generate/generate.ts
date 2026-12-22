/**
 * Generador del pack de fábrica "Orbit Essentials".
 *
 * Ejecutar desde la raíz del repo:
 *   npx tsx packages/sound-library/generate/generate.ts --faltan
 * (los demás modos, en `USO`; ninguno se ejecuta por defecto).
 *
 * Renderiza cada sonido con el motor REAL (@orbit/engine → renderProject,
 * el mismo KernelCore que suena en vivo) a partir de CompiledProject mínimos
 * construidos a mano. Todo es determinista: el motor usa ruido seeded y aquí
 * no hay Math.random — cualquier variación sale de parámetros explícitos.
 *
 * Salida: packages/sound-library/factory/ → WAVs 16-bit 44.1 kHz + manifest.json.
 * Los WAV van normalizados a -1 dBFS, con la cola recortada a -60 dB (+50 ms
 * de margen) y fade-out de 5 ms para evitar clicks. Cuando L==R bit a bit se
 * escribe WAV mono (mitad de tamaño, mismo sonido).
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GOLPES, type GolpeSpec } from './golpes';
import { DYNAMICS, INSTRUMENTS, midiDeHz, rootsFor, type InstrumentSpec } from './instruments';
import { proyecto } from './project';
import {
  encodeWavMono,
  esMono,
  fadeOut,
  normalizar,
  picoDeWavDb,
  recortarCola,
} from './wav-out';

// Imports relativos a la fuente del engine: el index del paquete arrastra
// engine.ts (worklet de Vite) que Node no puede resolver fuera del bundler.
import { renderProject } from '../../engine/src/render/offline';
import { encodeWav } from '../../engine/src/render/wav';
import type {
  CompiledChannel,
  CompiledEffect,
  CompiledNoteEvent,
  CompiledProject,
} from '../../engine/src/protocol';
import type { EffectKind, InstrumentKind } from '@orbit/core';
import {
  loadManifest,
  type SoundCategory,
  type SoundEntry,
  type SoundManifest,
  type SoundSample,
} from '../src/types';

const SR = 44100;
const PACK_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'factory');

/**
 * Cómo se apellida el archivo de cada capa de fuerza, en el orden de
 * `DYNAMICS`.
 *
 * La capa MÁS FUERTE no lleva apellido, y ese hueco es el que mantiene vivos
 * los proyectos guardados: `instrumentos/piano-suave.wav` sigue siendo el
 * mismo archivo con el mismo contenido que antes de que existieran las capas.
 *
 * Con la tercera capa, la que antes era "la floja" (`-p`) pasa a ser la más
 * floja de tres y se apellida `-pp`; la nueva capa de en medio hereda el `-p`
 * que dejó libre. Es el mismo apellido de toda la vida para el mismo lugar en
 * la escala de dinámica —pianísimo, piano, forte—, no un renombrado a ciegas.
 * El generador se planta si las cuentas no cuadran con `DYNAMICS`.
 */
const SUFIJO_CAPA = ['-pp', '-p', ''];

/**
 * La franja de fuerza que le toca a la capa `i` de `n`: se reparte el 0..1 a
 * partes iguales, en el mismo orden que `DYNAMICS`.
 *
 * El pelo de más en el borde de abajo no sobra: `zonesForNote` compara con los
 * dos extremos incluidos, así que una velocidad que cayera justo en la
 * frontera dispararía las dos capas y esa nota sonaría el doble de fuerte. Es
 * la misma convención que usa `spreadKeymapVelocities` en core para las
 * muestras que llegan sin franja declarada.
 */
function franjaDeCapa(i: number, n: number): { velLow: number; velHigh: number } {
  return { velLow: i === 0 ? 0 : i / n + 1e-6, velHigh: (i + 1) / n };
}

/** Contador global: única fuente de "variación" (ids estables por orden). */
let contador = 0;

// ── Constructores de proyecto mínimo ─────────────────────────────────────────

function canal(
  kind: InstrumentKind,
  params: Record<string, number>,
  volume = 0.8,
): CompiledChannel {
  return {
    id: `ch-${contador++}`,
    kind,
    params,
    volume,
    pan: 0,
    audible: true,
    mixerTrack: 0,
  };
}

function efecto(kind: EffectKind, params: Record<string, number>, mix = 1): CompiledEffect {
  return { id: `fx-${contador++}`, kind, enabled: true, mix, params };
}

/**
 * Efecto de los kits por género. Lleva su PROPIO contador de ids: el id de un
 * efecto entra en el render (siembra su ruido), y colgar estos del contador
 * común habría cambiado el audio de todo lo que se genera después.
 */
let contadorGenero = 0;
function efectoGenero(kind: EffectKind, params: Record<string, number>, mix = 1): CompiledEffect {
  return { id: `fx-genero-${contadorGenero++}`, kind, enabled: true, mix, params };
}

function nota(
  start: number,
  duration: number,
  key: number,
  velocity = 0.9,
  slide = false,
): CompiledNoteEvent {
  return { start, duration, key, velocity, pan: 0, slide, channelIndex: 0 };
}

/** Rampa exponencial muestreada (para automatizar cutoff en los sweeps). */
function rampaExp(desde: number, hasta: number, beats: number, step = 0.25): number[] {
  const n = Math.max(1, Math.ceil(beats / step));
  const out: number[] = [];
  for (let i = 0; i <= n; i++) out.push(desde * Math.pow(hasta / desde, i / n));
  return out;
}

// ── Especificación de sonidos ────────────────────────────────────────────────

interface SonidoSpec {
  id: string;
  name: string;
  category: SoundCategory;
  subcategory?: string;
  file: string;
  tags: string[];
  keyRoot?: string;
  bpm?: number;
  gainSuggestion: number;
  /** Proyecto a renderizar y opciones de post. */
  build: () => {
    project: CompiledProject;
    tail: number;
    /** Loops: corte exacto a N samples (sin recorte por umbral). */
    exactSamples?: number;
    /** Tope duro de duración (colas de reverb largas). */
    maxSec?: number;
  };
}

// Teclas del DRUM_MAP (packages/core/src/model/params.ts)
const K = { kick: 36, rim: 37, snare: 38, clap: 39, hat: 42, tom: 45, openhat: 46, conga: 48, crash: 49, shaker: 70 } as const;

/** One-shot de batería: canal 'drums' con kit y variación de params. */
function golpe(
  kit: number,
  key: number,
  p: { tone?: number; decay?: number; punch?: number },
  masterSlots?: CompiledEffect[],
  tail = 0.5,
  maxSec?: number,
): SonidoSpec['build'] {
  return () => {
    const out: ReturnType<SonidoSpec['build']> = {
      project: proyecto({
        tempo: 120,
        lengthBeats: 8, // 4 s: cubre el ring más largo (crash) sin note-off prematuro
        channels: [canal('drums', { kit, tone: p.tone ?? 0.5, decay: p.decay ?? 1, punch: p.punch ?? 0.5 })],
        events: [nota(0, 8, key, 1)],
        ...(masterSlots ? { masterSlots } : {}),
      }),
      tail,
    };
    if (maxSec !== undefined) out.maxSec = maxSec;
    return out;
  };
}

/**
 * Canal de los sonidos que se añaden al final del pack, con su PROPIO contador
 * de ids (como `efectoGenero`): colgarlos de `contador` correría los ids de
 * todo lo que se genera después y cambiaría su audio.
 */
let contadorCanalGenero = 0;
function canalGenero(kind: InstrumentKind, params: Record<string, number>, volume = 0.8): CompiledChannel {
  return { ...canal(kind, params, volume), id: `ch-genero-${contadorCanalGenero++}` };
}

/** Como `golpe`, con `canalGenero`. */
function golpeGenero(kit: number, key: number, p: { tone?: number; decay?: number; punch?: number }, masterSlots: CompiledEffect[], tail = 0.5): SonidoSpec['build'] {
  return () => ({
    project: proyecto({
      tempo: 120,
      lengthBeats: 8,
      channels: [canalGenero('drums', { kit, tone: p.tone ?? 0.5, decay: p.decay ?? 1, punch: p.punch ?? 0.5 })],
      events: [nota(0, 8, key, 1)],
      masterSlots,
    }),
    tail,
  });
}

/**
 * Timbal: parche afinado (FM inarmónico, que es lo que le da el metal del
 * casco) más el golpe del palo (un rim del kit latino). Los toms de
 * `percusion-latina` están en 135-190 Hz; un timbal de verdad vive en
 * 300-450 Hz y suena a lata, que es lo que se oye en los redobles del
 * reggaetón de los 2000.
 */
function timbal(key: number, decay: number): SonidoSpec['build'] {
  return () => ({
    project: proyecto({
      tempo: 120,
      lengthBeats: 4,
      channels: [
        canalGenero('fm', { ratio: 2.33, index: 8, indexDecay: 0.07, attack: 0.001, decay, sustain: 0, release: 0.08, octave: 0 }, 0.8),
        canalGenero('drums', { kit: 2, tone: 0.7, decay: 0.8, punch: 0.6 }, 0.8),
      ],
      events: [nota(0, 1, key, 1), { ...nota(0, 1, K.rim, 1), channelIndex: 1 }],
      masterSlots: [
        efectoGenero('eq', { hpFreq: 200, lowGain: -4, lowFreq: 350, midGain: 8, midFreq: 2600, midQ: 0.8, highGain: -2, highFreq: 9000, lpFreq: 12000 }),
        efectoGenero('distortion', { drive: 0.12, tone: 6000, mode: 0, output: 1 }),
      ],
    }),
    tail: 0.3,
    maxSec: 0.9,
  });
}

/** One-shot de 808: nota sostenida `hold` beats a 120 BPM. */
function sub(
  key: number,
  p: { decay: number; drive: number; tone?: number; punch?: number },
  hold: number,
): SonidoSpec['build'] {
  return () => ({
    project: proyecto({
      tempo: 120,
      lengthBeats: Math.ceil(hold) + 2,
      channels: [
        canal('sub808', {
          tune: 0,
          decay: p.decay,
          drive: p.drive,
          glide: 0.05,
          punch: p.punch ?? 0.35,
          tone: p.tone ?? 750,
        }),
      ],
      events: [nota(0, hold, key, 1)],
    }),
    tail: 1,
    maxSec: 3,
  });
}

/** Entrada declarativa compacta. */
function spec(
  id: string,
  name: string,
  category: SoundCategory,
  tags: string[],
  gainSuggestion: number,
  build: SonidoSpec['build'],
  extra: Partial<Pick<SonidoSpec, 'subcategory' | 'keyRoot' | 'bpm'>> = {},
): SonidoSpec {
  return { id, name, category, file: `${id}.wav`, tags, gainSuggestion, build, ...extra };
}

// MIDI estándar (60 = do central): C1=24, D#1=27, F1=29, G1=31, A#1=34.
const SPECS: SonidoSpec[] = [
  // ── drums/trap (kit 0) ─────────────────────────────────────────────────────
  spec('drums/trap/kick-01', 'Kick Trap 01', 'drums', ['trap', 'kick', 'punchy', 'hard'], 0.9,
    golpe(0, K.kick, { tone: 0.25, decay: 0.9, punch: 0.85 }), { subcategory: 'trap' }),
  spec('drums/trap/kick-02', 'Kick Trap 02', 'drums', ['trap', 'kick', 'deep', 'long'], 0.9,
    golpe(0, K.kick, { tone: 0.6, decay: 1.5, punch: 0.45 }), { subcategory: 'trap' }),
  spec('drums/trap/kick-03', 'Kick Trap 03', 'drums', ['trap', 'kick', 'tight', 'short'], 0.9,
    golpe(0, K.kick, { tone: 0.4, decay: 0.55, punch: 0.7 }), { subcategory: 'trap' }),
  spec('drums/trap/snare-01', 'Snare Trap 01', 'drums', ['trap', 'snare', 'sharp'], 0.85,
    golpe(0, K.snare, { tone: 0.35, decay: 1, punch: 0.5 }), { subcategory: 'trap' }),
  spec('drums/trap/snare-02', 'Snare Trap 02', 'drums', ['trap', 'snare', 'bright', 'long'], 0.85,
    golpe(0, K.snare, { tone: 0.75, decay: 1.4, punch: 0.5 }), { subcategory: 'trap' }),
  spec('drums/trap/clap-01', 'Clap Trap 01', 'drums', ['trap', 'clap', 'tight'], 0.85,
    golpe(0, K.clap, { decay: 0.9 }), { subcategory: 'trap' }),
  spec('drums/trap/clap-02', 'Clap Trap 02', 'drums', ['trap', 'clap', 'long'], 0.85,
    golpe(0, K.clap, { decay: 1.5 }), { subcategory: 'trap' }),
  spec('drums/trap/hat-01', 'Hat Trap 01', 'drums', ['trap', 'hat', 'short'], 0.55,
    golpe(0, K.hat, { tone: 0.4, decay: 0.8 }), { subcategory: 'trap' }),
  spec('drums/trap/hat-02', 'Hat Trap 02', 'drums', ['trap', 'hat', 'bright'], 0.55,
    golpe(0, K.hat, { tone: 0.85, decay: 1 }), { subcategory: 'trap' }),
  spec('drums/trap/hat-03', 'Hat Trap 03', 'drums', ['trap', 'hat', 'dark', 'long'], 0.55,
    golpe(0, K.hat, { tone: 0.15, decay: 1.3 }), { subcategory: 'trap' }),
  spec('drums/trap/openhat-01', 'Open Hat Trap 01', 'drums', ['trap', 'openhat'], 0.6,
    golpe(0, K.openhat, { tone: 0.5, decay: 1 }), { subcategory: 'trap' }),
  spec('drums/trap/openhat-02', 'Open Hat Trap 02', 'drums', ['trap', 'openhat', 'long'], 0.6,
    golpe(0, K.openhat, { tone: 0.7, decay: 1.6 }), { subcategory: 'trap' }),
  spec('drums/trap/rim-01', 'Rim Trap 01', 'drums', ['trap', 'rim', 'short'], 0.6,
    golpe(0, K.rim, { tone: 0.5, decay: 1 }), { subcategory: 'trap' }),
  spec('drums/trap/tom-01', 'Tom Trap 01', 'drums', ['trap', 'tom', 'low'], 0.8,
    golpe(0, K.tom, { tone: 0.35, decay: 1 }), { subcategory: 'trap' }),
  spec('drums/trap/tom-02', 'Tom Trap 02', 'drums', ['trap', 'tom', 'high'], 0.8,
    golpe(0, K.tom, { tone: 0.75, decay: 0.9 }), { subcategory: 'trap' }),
  spec('drums/trap/crash-01', 'Crash Trap 01', 'drums', ['trap', 'crash', 'long'], 0.65,
    golpe(0, K.crash, { tone: 0.5, decay: 0.85 }), { subcategory: 'trap' }),

  // ── drums/boombap (kit 1) ──────────────────────────────────────────────────
  spec('drums/boombap/kick-01', 'Kick Boom Bap 01', 'drums', ['boombap', 'kick', 'punchy'], 0.9,
    golpe(1, K.kick, { tone: 0.5, decay: 1, punch: 0.6 }), { subcategory: 'boombap' }),
  spec('drums/boombap/kick-02', 'Kick Boom Bap 02', 'drums', ['boombap', 'kick', 'soft', 'round'], 0.9,
    golpe(1, K.kick, { tone: 0.5, decay: 1.4, punch: 0.3 }), { subcategory: 'boombap' }),
  spec('drums/boombap/snare-01', 'Snare Boom Bap 01', 'drums', ['boombap', 'snare', 'dusty'], 0.85,
    golpe(1, K.snare, { tone: 0.45, decay: 0.9, punch: 0.5 }), { subcategory: 'boombap' }),
  spec('drums/boombap/snare-02', 'Snare Boom Bap 02', 'drums', ['boombap', 'snare', 'bright'], 0.85,
    golpe(1, K.snare, { tone: 0.7, decay: 1.2, punch: 0.5 }), { subcategory: 'boombap' }),
  spec('drums/boombap/hat-01', 'Hat Boom Bap 01', 'drums', ['boombap', 'hat', 'short'], 0.55,
    golpe(1, K.hat, { tone: 0.5, decay: 0.9 }), { subcategory: 'boombap' }),
  spec('drums/boombap/hat-02', 'Hat Boom Bap 02', 'drums', ['boombap', 'hat', 'crisp'], 0.55,
    golpe(1, K.hat, { tone: 0.85, decay: 0.7 }), { subcategory: 'boombap' }),
  spec('drums/boombap/openhat-01', 'Open Hat Boom Bap 01', 'drums', ['boombap', 'openhat'], 0.6,
    golpe(1, K.openhat, { tone: 0.5, decay: 1.2 }), { subcategory: 'boombap' }),
  spec('drums/boombap/rim-01', 'Rim Boom Bap 01', 'drums', ['boombap', 'rim', 'short'], 0.6,
    golpe(1, K.rim, { tone: 0.5, decay: 0.7 }), { subcategory: 'boombap' }),
  spec('drums/boombap/crash-01', 'Crash Boom Bap 01', 'drums', ['boombap', 'crash'], 0.65,
    golpe(1, K.crash, { tone: 0.4, decay: 0.75 }), { subcategory: 'boombap' }),

  // Kit "SP-1200": 12 bits a ~22 kHz, techo a 9 kHz y un poco de cinta. Es el
  // carácter que el boom bap de los 90 debe a la máquina (12 bits / 26 kHz):
  // polvo y cuerpo, sin el brillo de un kit moderno.
  spec('drums/boombap/kick-03', 'Kick Boom Bap Polvo', 'drums', ['boombap', 'kick', 'dusty', 'sp1200'], 0.9,
    golpe(1, K.kick, { tone: 0.45, decay: 1.1, punch: 0.65 }, [
      efectoGenero('eq', { hpFreq: 38, lowGain: 3, lowFreq: 62, midGain: -4, midFreq: 160, midQ: 1.2, lpFreq: 9000 }),
      efectoGenero('bitcrush', { bits: 12, downsample: 2 }, 0.8),
      efectoGenero('distortion', { drive: 0.18, tone: 6000, mode: 0, output: 1 }),
    ]), { subcategory: 'boombap' }),
  spec('drums/boombap/snare-03', 'Snare Boom Bap Polvo', 'drums', ['boombap', 'snare', 'dusty', 'crunchy', 'sp1200'], 0.85,
    golpe(1, K.snare, { tone: 0.4, decay: 0.85, punch: 0.6 }, [
      efectoGenero('eq', { hpFreq: 120, midGain: 3, midFreq: 220, midQ: 1, highGain: -2, highFreq: 6000, lpFreq: 9000 }),
      efectoGenero('bitcrush', { bits: 12, downsample: 2 }, 0.85),
      efectoGenero('distortion', { drive: 0.25, tone: 5000, mode: 0, output: 1 }),
    ]), { subcategory: 'boombap' }),
  spec('drums/boombap/hat-03', 'Hat Boom Bap Polvo', 'drums', ['boombap', 'hat', 'dusty', 'dark', 'sp1200'], 0.5,
    golpe(1, K.hat, { tone: 0.35, decay: 0.75 }, [
      efectoGenero('eq', { hpFreq: 500, highGain: -3, highFreq: 8000, lpFreq: 10000 }),
      efectoGenero('bitcrush', { bits: 12, downsample: 2 }, 0.8),
    ]), { subcategory: 'boombap' }),

  // ── drums/reggaeton: bombo corto con cuerpo en medios, caja "boxy" ────────
  // La caja del dembow se baja de tono, pasa por bitcrusher y se trabaja en
  // 200-400 Hz, y se corta corta (MusicRadar). Nada de cola: el tresillo tiene
  // que oírse golpe a golpe.
  spec('drums/reggaeton/kick-01', 'Kick Reggaeton 01', 'drums', ['reggaeton', 'dembow', 'kick', 'tight', 'short'], 0.9,
    golpe(0, K.kick, { tone: 0.4, decay: 0.5, punch: 0.85 }, [
      efectoGenero('eq', { hpFreq: 32, lowGain: 2, lowFreq: 70, midGain: 3, midFreq: 220, midQ: 1.4 }),
      efectoGenero('distortion', { drive: 0.15, tone: 5000, mode: 0, output: 1 }),
    ]), { subcategory: 'reggaeton' }),
  spec('drums/reggaeton/kick-02', 'Kick Reggaeton 02', 'drums', ['reggaeton', 'dembow', 'kick', 'round'], 0.9,
    golpe(0, K.kick, { tone: 0.5, decay: 0.7, punch: 0.7 }, [
      efectoGenero('eq', { hpFreq: 30, midGain: 2, midFreq: 180, midQ: 1.2 }),
    ]), { subcategory: 'reggaeton' }),
  spec('drums/reggaeton/snare-01', 'Snare Reggaeton Boxy', 'drums', ['reggaeton', 'dembow', 'snare', 'boxy', 'crushed'], 0.85,
    golpe(0, K.snare, { tone: 0.25, decay: 0.55, punch: 0.65 }, [
      efectoGenero('eq', { hpFreq: 150, midGain: 5, midFreq: 300, midQ: 1.3, highGain: -3, highFreq: 7000, lpFreq: 11000 }),
      efectoGenero('bitcrush', { bits: 10, downsample: 2 }, 0.7),
    ]), { subcategory: 'reggaeton' }),
  spec('drums/reggaeton/snare-02', 'Snare Reggaeton Seca', 'drums', ['reggaeton', 'dembow', 'snare', 'tight'], 0.85,
    golpe(0, K.snare, { tone: 0.4, decay: 0.45, punch: 0.7 }, [
      efectoGenero('eq', { hpFreq: 180, midGain: 4, midFreq: 350, midQ: 1.2, highGain: -2, highFreq: 7000, lpFreq: 12000 }),
      efectoGenero('bitcrush', { bits: 11, downsample: 1 }, 0.6),
    ]), { subcategory: 'reggaeton' }),
  spec('drums/reggaeton/clap-01', 'Clap Reggaeton', 'drums', ['reggaeton', 'clap', 'tight'], 0.8,
    golpe(0, K.clap, { decay: 0.7 }, [
      efectoGenero('eq', { hpFreq: 300, midGain: 2, midFreq: 1200, midQ: 1, lpFreq: 11000 }),
    ]), { subcategory: 'reggaeton' }),

  // ── drums/neoperreo: el dembow ensuciado (bombo clipeado, caja rota) ─────
  spec('drums/neoperreo/kick-01', 'Kick Neoperreo Clip', 'drums', ['neoperreo', 'kick', 'distorted', 'clipped'], 0.9,
    golpe(0, K.kick, { tone: 0.35, decay: 0.7, punch: 0.9 }, [
      efectoGenero('eq', { hpFreq: 30, lowGain: 2, lowFreq: 60 }),
      efectoGenero('distortion', { drive: 0.55, tone: 3500, mode: 1, output: 0.8 }),
    ]), { subcategory: 'neoperreo' }),
  spec('drums/neoperreo/kick-02', 'Kick Neoperreo Sucio', 'drums', ['neoperreo', 'kick', 'crushed', 'lofi'], 0.9,
    golpe(0, K.kick, { tone: 0.3, decay: 0.9, punch: 0.8 }, [
      // Sin bitcrush: con downsample 3 el aliasing dejaba un pitido de +18 dB
      // sobre 5 kHz. La suciedad la pone la saturación dura, con techo.
      efectoGenero('distortion', { drive: 0.45, tone: 2500, mode: 1, output: 0.8 }),
      efectoGenero('eq', { hpFreq: 30, lpFreq: 7000 }),
    ]), { subcategory: 'neoperreo' }),
  spec('drums/neoperreo/snare-01', 'Snare Neoperreo Rota', 'drums', ['neoperreo', 'snare', 'crushed', 'dirty'], 0.85,
    golpe(0, K.snare, { tone: 0.3, decay: 0.5, punch: 0.7 }, [
      efectoGenero('eq', { hpFreq: 200, midGain: 4, midFreq: 400, midQ: 1.2, lpFreq: 8000 }),
      efectoGenero('bitcrush', { bits: 8, downsample: 3 }, 0.75),
      efectoGenero('distortion', { drive: 0.3, tone: 4000, mode: 0, output: 0.9 }),
    ]), { subcategory: 'neoperreo' }),
  spec('drums/neoperreo/rim-01', 'Rim Neoperreo', 'drums', ['neoperreo', 'rim', 'click', 'dark'], 0.6,
    golpe(2, K.rim, { tone: 0.35, decay: 0.6 }, [
      efectoGenero('eq', { hpFreq: 250, lpFreq: 6500 }),
      efectoGenero('bitcrush', { bits: 9, downsample: 2 }, 0.6),
    ]), { subcategory: 'neoperreo' }),

  // El click del bombo de trap: solo el ataque, sin grave (paso alto a 700 Hz,
  // realce en 3,5 kHz). Va en capa con el bombo para que el 808 no lo tape.
  spec('drums/trap/kick-click-01', 'Kick Click Trap', 'drums', ['trap', 'kick', 'click', 'layer', 'transient'], 0.7,
    golpe(0, K.kick, { tone: 0.2, decay: 0.3, punch: 1 }, [
      efectoGenero('eq', { hpFreq: 700, midGain: 6, midFreq: 3500, midQ: 0.9, lpFreq: 12000 }),
      efectoGenero('eq', { hpFreq: 700 }),
    ], 0.2, 0.08), { subcategory: 'trap' }),

  // ── percusion-latina (kit 2) ───────────────────────────────────────────────
  spec('percusion-latina/conga-01', 'Conga Baja', 'percusion-latina', ['latin', 'conga', 'low'], 0.8,
    golpe(2, K.conga, { tone: 0.2, decay: 1 })),
  spec('percusion-latina/conga-02', 'Conga Media', 'percusion-latina', ['latin', 'conga', 'mid'], 0.8,
    golpe(2, K.conga, { tone: 0.5, decay: 1 })),
  spec('percusion-latina/conga-03', 'Conga Alta', 'percusion-latina', ['latin', 'conga', 'high'], 0.8,
    golpe(2, K.conga, { tone: 0.8, decay: 1 })),
  spec('percusion-latina/conga-04', 'Conga Slap', 'percusion-latina', ['latin', 'conga', 'slap', 'short'], 0.8,
    golpe(2, K.conga, { tone: 0.95, decay: 0.6 })),
  spec('percusion-latina/rim-01', 'Clave 01', 'percusion-latina', ['latin', 'rim', 'clave'], 0.6,
    golpe(2, K.rim, { tone: 0.5, decay: 1 })),
  spec('percusion-latina/rim-02', 'Clave 02', 'percusion-latina', ['latin', 'rim', 'clave', 'short'], 0.6,
    golpe(2, K.rim, { tone: 0.5, decay: 0.6 })),
  spec('percusion-latina/shaker-01', 'Shaker 01', 'percusion-latina', ['latin', 'shaker', 'short'], 0.55,
    golpe(2, K.shaker, { decay: 0.8 })),
  spec('percusion-latina/shaker-02', 'Shaker 02', 'percusion-latina', ['latin', 'shaker'], 0.55,
    golpe(2, K.shaker, { decay: 1.2 })),
  spec('percusion-latina/shaker-03', 'Shaker 03', 'percusion-latina', ['latin', 'shaker', 'long'], 0.55,
    golpe(2, K.shaker, { decay: 1.6 })),
  spec('percusion-latina/tom-01', 'Timbal Bajo', 'percusion-latina', ['latin', 'tom', 'low'], 0.8,
    golpe(2, K.tom, { tone: 0.3, decay: 1 })),
  spec('percusion-latina/tom-02', 'Timbal Medio', 'percusion-latina', ['latin', 'tom', 'mid'], 0.8,
    golpe(2, K.tom, { tone: 0.6, decay: 0.9 })),
  spec('percusion-latina/tom-03', 'Timbal Alto', 'percusion-latina', ['latin', 'tom', 'high', 'short'], 0.8,
    golpe(2, K.tom, { tone: 0.9, decay: 0.8 })),

  // ── 808s (sub808, notas C1..B1; long/short y drive suave/duro) ────────────
  spec('808s/808-C-long', '808 C long', '808s', ['808', 'sub', 'trap', 'long', 'soft'], 0.9,
    sub(24, { decay: 1.7, drive: 0.35 }, 5), { keyRoot: 'C' }),
  spec('808s/808-C-short', '808 C short', '808s', ['808', 'sub', 'trap', 'short', 'hard'], 0.9,
    sub(24, { decay: 0.7, drive: 0.7 }, 3), { keyRoot: 'C' }),
  spec('808s/808-C-hard', '808 C hard', '808s', ['808', 'sub', 'trap', 'long', 'hard', 'distorted'], 0.9,
    sub(24, { decay: 1.5, drive: 0.95, tone: 1600 }, 5), { keyRoot: 'C' }),
  spec('808s/808-Ds-long', '808 D# long', '808s', ['808', 'sub', 'trap', 'long', 'soft'], 0.9,
    sub(27, { decay: 1.7, drive: 0.35 }, 5), { keyRoot: 'D#' }),
  spec('808s/808-Ds-short', '808 D# short', '808s', ['808', 'sub', 'trap', 'short', 'hard'], 0.9,
    sub(27, { decay: 0.7, drive: 0.7 }, 3), { keyRoot: 'D#' }),
  spec('808s/808-F-long', '808 F long', '808s', ['808', 'sub', 'trap', 'long', 'soft'], 0.9,
    sub(29, { decay: 1.7, drive: 0.35 }, 5), { keyRoot: 'F' }),
  spec('808s/808-F-short', '808 F short', '808s', ['808', 'sub', 'trap', 'short', 'hard'], 0.9,
    sub(29, { decay: 0.7, drive: 0.7 }, 3), { keyRoot: 'F' }),
  spec('808s/808-F-hard', '808 F hard', '808s', ['808', 'sub', 'trap', 'long', 'hard', 'distorted'], 0.9,
    sub(29, { decay: 1.5, drive: 0.95, tone: 1600 }, 5), { keyRoot: 'F' }),
  spec('808s/808-G-long', '808 G long', '808s', ['808', 'sub', 'trap', 'long', 'soft'], 0.9,
    sub(31, { decay: 1.7, drive: 0.35 }, 5), { keyRoot: 'G' }),
  spec('808s/808-G-short', '808 G short', '808s', ['808', 'sub', 'trap', 'short', 'hard'], 0.9,
    sub(31, { decay: 0.7, drive: 0.7 }, 3), { keyRoot: 'G' }),
  spec('808s/808-As-long', '808 A# long', '808s', ['808', 'sub', 'trap', 'long', 'soft'], 0.9,
    sub(34, { decay: 1.7, drive: 0.35 }, 5), { keyRoot: 'A#' }),
  spec('808s/808-As-short', '808 A# short', '808s', ['808', 'sub', 'trap', 'short', 'hard'], 0.9,
    sub(34, { decay: 0.7, drive: 0.7 }, 3), { keyRoot: 'A#' }),

  // ── fx ─────────────────────────────────────────────────────────────────────
  spec('fx/impact-01', 'Impact 01', 'fx', ['fx', 'impact', 'dark', 'reverb'], 0.8,
    golpe(0, K.kick, { tone: 0.15, decay: 1.6, punch: 0.9 },
      [efecto('reverb', { size: 0.85, damp: 0.3, width: 1, predelay: 0 }, 1)], 3.5, 3)),
  spec('fx/impact-02', 'Impact 02', 'fx', ['fx', 'impact', 'tight', 'reverb'], 0.8,
    golpe(0, K.kick, { tone: 0.5, decay: 1.2, punch: 0.7 },
      [efecto('reverb', { size: 0.7, damp: 0.5, width: 1, predelay: 0 }, 1)], 3, 2.4)),
  spec('fx/crash-reverb-01', 'Crash Reverb', 'fx', ['fx', 'crash', 'reverb', 'wash', 'long'], 0.7,
    golpe(0, K.crash, { tone: 0.5, decay: 0.9 },
      [efecto('reverb', { size: 0.8, damp: 0.35, width: 1, predelay: 0.01 }, 0.55)], 3, 2.8)),
  spec('fx/sweep-up-01', 'Sweep Up', 'fx', ['fx', 'riser', 'sweep', 'up', 'supersaw'], 0.8, () => ({
    project: proyecto({
      tempo: 120,
      lengthBeats: 6, // 3 s de subida
      channels: [canal('supersaw', {
        detune: 0.6, blend: 0.85, cutoff: 14000, attack: 1.2, release: 0.3, width: 0.9, octave: 0,
      }, 0.85)],
      events: [nota(0, 5.8, 45, 1), nota(0, 5.8, 57, 0.8)], // A2 + A3
      masterSlots: [
        efecto('autofilter', { type: 0, cutoff: 250, resonance: 0.55, lfoRate: 0.05, lfoAmount: 0, envAmount: 0 }, 1),
        efecto('reverb', { size: 0.8, damp: 0.3, width: 1, predelay: 0 }, 0.35),
      ],
      // Rampa del cutoff del autofilter: 250 Hz → 9 kHz en 6 beats.
      automation: [{
        startBeat: 0,
        step: 0.25,
        values: rampaExp(250, 9000, 6),
        target: { scope: 'effect', trackIndex: 0, slotIndex: 0, key: 'cutoff' },
      }],
    }),
    tail: 1.5,
    maxSec: 3.4,
  })),
  spec('fx/sweep-down-01', 'Sweep Down', 'fx', ['fx', 'downlifter', 'sweep', 'down', 'supersaw'], 0.8, () => ({
    project: proyecto({
      tempo: 120,
      lengthBeats: 6,
      channels: [canal('supersaw', {
        detune: 0.6, blend: 0.85, cutoff: 14000, attack: 0.05, release: 0.4, width: 0.9, octave: 0,
      }, 0.85)],
      events: [nota(0, 5.8, 40, 1), nota(0, 5.8, 52, 0.8)], // E2 + E3
      masterSlots: [
        efecto('autofilter', { type: 0, cutoff: 9000, resonance: 0.55, lfoRate: 0.05, lfoAmount: 0, envAmount: 0 }, 1),
        efecto('reverb', { size: 0.8, damp: 0.3, width: 1, predelay: 0 }, 0.35),
      ],
      automation: [{
        startBeat: 0,
        step: 0.25,
        values: rampaExp(9000, 250, 6),
        target: { scope: 'effect', trackIndex: 0, slotIndex: 0, key: 'cutoff' },
      }],
    }),
    tail: 1.5,
    maxSec: 3.4,
  })),
  spec('fx/subdrop-01', 'Sub Drop', 'fx', ['fx', 'subdrop', '808', 'glide', 'dark'], 0.85, () => ({
    project: proyecto({
      tempo: 120,
      lengthBeats: 8,
      channels: [canal('sub808', { tune: 0, decay: 2.2, drive: 0.5, glide: 0.5, punch: 0.15, tone: 650 })],
      // G2 cae con glide a C1 (nota slide reutiliza la voz activa).
      events: [nota(0, 0.75, 43, 1), nota(0.75, 5.25, 24, 1, true)],
    }),
    tail: 0.8,
    maxSec: 3.2,
  })),
  spec('fx/zap-01', 'Zap FM', 'fx', ['fx', 'zap', 'laser', 'fm', 'short'], 0.75, () => ({
    project: proyecto({
      tempo: 120,
      lengthBeats: 4,
      channels: [canal('fm', {
        ratio: 6.5, index: 7, indexDecay: 0.09, attack: 0.001, decay: 0.3, sustain: 0, release: 0.15, octave: 0,
      })],
      events: [nota(0, 1.5, 79, 1)], // G5
    }),
    tail: 0.5,
  })),

  // ── melodic-loops (4 compases exactos, composiciones originales) ──────────
  spec('melodic-loops/trap-140-fm', 'Trap Loop 140 Fm', 'melodic-loops',
    ['trap', 'loop', 'supersaw', 'dark', 'menor', 'chords'], 0.7, () => {
      // i–VI–III–VII en Fa menor, un acorde por compás.
      const acordes: [number, number[]][] = [
        [0, [53, 56, 60]],   // Fm
        [4, [49, 53, 56]],   // Db
        [8, [44, 48, 51]],   // Ab
        [12, [51, 55, 58]],  // Eb
      ];
      const events = acordes.flatMap(([inicio, keys]) =>
        keys.map((k) => nota(inicio, 3.4, k, 0.85)));
      return {
        project: proyecto({
          tempo: 140,
          lengthBeats: 16,
          channels: [canal('supersaw', {
            detune: 0.5, blend: 0.8, cutoff: 2200, attack: 0.02, release: 0.25, width: 0.85, octave: 0,
          }, 0.7)],
          events,
          masterSlots: [efecto('reverb', { size: 0.5, damp: 0.45, width: 1, predelay: 0.01 }, 0.18)],
        }),
        tail: 0,
        exactSamples: Math.round(16 * (60 / 140) * SR),
      };
    }, { bpm: 140, keyRoot: 'F' }),

  spec('melodic-loops/boombap-90-cm', 'Boom Bap Loop 90 Cm', 'melodic-loops',
    ['boombap', 'loop', 'fm', 'keys', 'soul', 'menor'], 0.7, () => {
      // Motivo de teclas FM en Do menor: melodía + raíz grave por compás.
      const melodia: [number, number, number][] = [
        [0, 1.5, 60], [1.5, 0.5, 63], [2, 1.8, 67],
        [4, 1, 58], [5, 1, 60], [6, 1.8, 63],
        [8, 1.5, 56], [9.5, 0.5, 60], [10, 1.8, 65],
        [12, 1, 55], [13, 1, 59], [14, 1.5, 62],
      ];
      const bajos: [number, number][] = [[0, 48], [4, 46], [8, 44], [12, 43]];
      const events = [
        ...melodia.map(([s, d, k]) => nota(s, d, k, 0.9)),
        ...bajos.map(([s, k]) => nota(s, 3.5, k, 0.7)),
      ];
      return {
        project: proyecto({
          tempo: 90,
          lengthBeats: 16,
          channels: [canal('fm', {
            ratio: 2, index: 2.4, indexDecay: 0.3, attack: 0.004, decay: 1.3, sustain: 0, release: 0.3, octave: 0,
          }, 0.75)],
          events,
          masterSlots: [efecto('reverb', { size: 0.6, damp: 0.4, width: 1, predelay: 0.015 }, 0.22)],
        }),
        tail: 0,
        exactSamples: Math.round(16 * (60 / 90) * SR),
      };
    }, { bpm: 90, keyRoot: 'C' }),

  spec('melodic-loops/reggaeton-100-am', 'Reggaeton Loop 100 Am', 'melodic-loops',
    ['reggaeton', 'dembow', 'loop', 'pluck', 'menor'], 0.7, () => {
      // Stabs de acorde sobre el patrón dembow: Am–F–Dm–E.
      const barras: number[][] = [
        [57, 60, 64], // Am
        [53, 57, 60], // F
        [50, 53, 57], // Dm
        [52, 56, 59], // E
      ];
      const golpes: [number, number][] = [[0, 0.9], [0.75, 0.75], [1.5, 0.85], [2, 0.9], [2.75, 0.75], [3.5, 0.8]];
      const events: CompiledNoteEvent[] = [];
      barras.forEach((keys, bar) => {
        for (const [off, vel] of golpes) {
          for (const k of keys) events.push(nota(bar * 4 + off, 0.35, k, vel));
        }
      });
      return {
        project: proyecto({
          tempo: 100,
          lengthBeats: 16,
          channels: [canal('supersaw', {
            detune: 0.35, blend: 0.75, cutoff: 4000, attack: 0.004, release: 0.15, width: 0.7, octave: 0,
          }, 0.7)],
          events,
          masterSlots: [efecto('reverb', { size: 0.45, damp: 0.5, width: 1, predelay: 0.01 }, 0.15)],
        }),
        tail: 0,
        exactSamples: Math.round(16 * (60 / 100) * SR),
      };
    }, { bpm: 100, keyRoot: 'A' }),

  spec('melodic-loops/hardtek-174-em', 'Hardtek Loop 174 Em', 'melodic-loops',
    ['hardtek', 'acid', 'loop', 'riff', 'menor'], 0.7, () => {
      // Riff acid en Mi menor a 1/16; el compás 4 varía (derivado del índice, no random).
      const base = [40, 40, 52, 40, 43, 40, 55, 43, 40, 52, 40, 47, 50, 43, 47, 40];
      const variante = [40, 40, 52, 40, 43, 40, 55, 43, 45, 57, 45, 52, 50, 47, 43, 40];
      const events: CompiledNoteEvent[] = [];
      for (let bar = 0; bar < 4; bar++) {
        const patron = bar === 3 ? variante : base;
        patron.forEach((k, i) => {
          events.push(nota(bar * 4 + i * 0.25, 0.22, k, i % 4 === 0 ? 0.95 : 0.7));
        });
      }
      return {
        project: proyecto({
          tempo: 174,
          lengthBeats: 16,
          channels: [canal('synth', {
            wave: 0, cutoff: 750, resonance: 0.7, envAmount: 0.75, attack: 0.001,
            decay: 0.15, sustain: 0.1, release: 0.06, unison: 1, detune: 0, octave: 0,
          }, 0.75)],
          events,
          masterSlots: [efecto('reverb', { size: 0.35, damp: 0.5, width: 1, predelay: 0 }, 0.1)],
        }),
        tail: 0,
        exactSamples: Math.round(16 * (60 / 174) * SR),
      };
    }, { bpm: 174, keyRoot: 'E' }),

  // ── Reggaetón de los 2000 (al final del pack: no mueve los ids de nada) ──
  // El dembow de Luny Tunes / DJ Nelson: bombo que pega en medios (100-120 Hz,
  // poco sub largo), caja brillante de crack (1,5-2 kHz, sin cartón) y
  // timbales metálicos para los redobles de cierre de frase.
  spec('drums/reggaeton/kick-2000', 'Kick Reggaeton 2000', 'drums', ['reggaeton', 'dembow', 'kick', 'old-school', '2000s', 'punchy'], 0.9,
    golpeGenero(2, K.kick, { tone: 0.6, decay: 0.45, punch: 0.95 }, [
      efectoGenero('eq', { hpFreq: 38, lowGain: -2, lowFreq: 50, midGain: 7, midFreq: 110, midQ: 1, lpFreq: 12000 }),
      efectoGenero('eq', { midGain: -3, midFreq: 350, midQ: 1.2, highGain: 2, highFreq: 4000 }),
      efectoGenero('distortion', { drive: 0.22, tone: 6000, mode: 0, output: 1 }),
    ]), { subcategory: 'reggaeton' }),
  spec('drums/reggaeton/snare-2000', 'Snare Reggaeton 2000', 'drums', ['reggaeton', 'dembow', 'snare', 'old-school', '2000s', 'crack', 'bright'], 0.85,
    golpeGenero(2, K.snare, { tone: 0.75, decay: 0.55, punch: 0.85 }, [
      efectoGenero('eq', { hpFreq: 170, lowGain: -3, lowFreq: 300, midGain: 4, midFreq: 1800, midQ: 0.9, lpFreq: 13000 }),
      efectoGenero('eq', { highGain: 2, highFreq: 6000, lpFreq: 13000 }),
      efectoGenero('distortion', { drive: 0.12, tone: 7000, mode: 0, output: 1 }),
    ]), { subcategory: 'reggaeton' }),
  spec('percusion-latina/timbal-alto-01', 'Timbal Alto Metálico', 'percusion-latina', ['latin', 'timbal', 'timbales', 'high', 'metallic', 'reggaeton'], 0.8,
    timbal(68, 0.22)),
  spec('percusion-latina/timbal-bajo-01', 'Timbal Bajo Metálico', 'percusion-latina', ['latin', 'timbal', 'timbales', 'low', 'metallic', 'reggaeton'], 0.8,
    timbal(63, 0.26)),
];

// ── Main ─────────────────────────────────────────────────────────────────────

interface Archivo {
  file: string;
  wav: Uint8Array;
}

/** Un sonido ya renderizado: su ficha del manifest y los WAV que la acompañan. */
interface Render {
  entry: SoundEntry;
  archivos: Archivo[];
}

/** Audio → WAV con las reglas de la casa (mono si L==R bit a bit, 16 bits). */
function aWav(l: Float32Array, r: Float32Array): Uint8Array {
  return esMono(l, r) ? encodeWavMono(l, SR) : encodeWav(l, r, SR, 16);
}

const segundos = (n: number): number => Math.round((n / SR) * 1000) / 1000;

function renderSonido(s: SonidoSpec, plan: ReturnType<SonidoSpec['build']>): Render {
  const { project, tail, exactSamples, maxSec } = plan;
  const r = renderProject(project, { sampleRate: SR, tailSeconds: tail });
  let l = r.left;
  let rr = r.right;

  if (exactSamples !== undefined) {
    // Loop: duración exacta de 4 compases al BPM dado, sin cola.
    if (l.length < exactSamples) {
      throw new Error(`${s.id}: el render (${l.length}) es más corto que el loop (${exactSamples})`);
    }
    l = l.slice(0, exactSamples);
    rr = rr.slice(0, exactSamples);
    normalizar(l, rr, -1);
  } else {
    normalizar(l, rr, -1);
    [l, rr] = recortarCola(l, rr, SR, -60, 0.05);
    if (maxSec !== undefined && l.length > maxSec * SR) {
      const n = Math.round(maxSec * SR);
      l = l.slice(0, n);
      rr = rr.slice(0, n);
    }
  }
  fadeOut(l, rr, SR, 5);

  const entry: SoundEntry = {
    id: s.id,
    name: s.name,
    category: s.category,
    file: s.file,
    tags: s.tags,
    durationSec: segundos(l.length),
    gainSuggestion: s.gainSuggestion,
  };
  if (s.subcategory !== undefined) entry.subcategory = s.subcategory;
  if (s.keyRoot !== undefined) entry.keyRoot = s.keyRoot;
  if (s.bpm !== undefined) entry.bpm = s.bpm;
  return { entry, archivos: [{ file: s.file, wav: aWav(l, rr) }] };
}

/** Golpe por capas (`golpes.ts`): síntesis directa, sin pasar por el kernel. */
function renderGolpe(g: GolpeSpec): Render {
  const crudo = g.render(SR);
  let l = crudo.left;
  let rr = crudo.right;
  normalizar(l, rr, -1);
  [l, rr] = recortarCola(l, rr, SR, -60, 0.02);
  fadeOut(l, rr, SR, 5);
  const file = `${g.id}.wav`;
  const entry: SoundEntry = {
    id: g.id,
    name: g.name,
    category: g.category,
    file,
    tags: g.tags,
    durationSec: segundos(l.length),
    gainSuggestion: g.gainSuggestion,
  };
  if (g.subcategory !== undefined) entry.subcategory = g.subcategory;
  if (g.keyRoot !== undefined) entry.keyRoot = g.keyRoot;
  return { entry, archivos: [{ file, wav: aWav(l, rr) }] };
}

/**
 * Un instrumento con altura: varias tomas en UNA entrada del manifest.
 *
 * Cada instrumento se graba en su registro natural y una octava a cada lado, y
 * cada una de esas alturas con las pulsaciones de `DYNAMICS`. En el browser
 * sigue siendo un sonido —un piano, no nueve archivos sueltos— y al soltarlo en
 * el rack entra ya repartido por el teclado y por la fuerza.
 *
 * La toma del registro natural con el golpe entero conserva el nombre de
 * archivo de siempre (`instrumentos/<slug>.wav`); las demás llevan detrás su
 * nota MIDI y su marca de dinámica. No es capricho: un proyecto guardado
 * apunta a esa ruta, y renombrarla habría dejado mudos los canales de quien ya
 * tuviera el pack.
 *
 * Todas las capas van normalizadas a -1 dBFS, como todo el pack, y eso NO deja
 * la floja sonando igual de fuerte: el sampler ya multiplica por la velocidad
 * de la nota, así que el nivel lo pone el teclado y la grabación pone el
 * timbre. Hornear además la diferencia de nivel en el archivo la aplicaría dos
 * veces y una nota floja se caería de la mezcla.
 */
function renderInstrumento(spec: InstrumentSpec): Render {
  const base = midiDeHz(spec.rootHz);
  const samples: SoundSample[] = [];
  const archivos: Archivo[] = [];
  let principal: SoundSample | undefined;

  for (const hz of rootsFor(spec)) {
    const midi = midiDeHz(hz);
    DYNAMICS.forEach((dyn, capa) => {
      const rendered = spec.render(SR, hz, dyn);
      let l = rendered.left;
      let rr = rendered.right;
      normalizar(l, rr, -1);
      [l, rr] = recortarCola(l, rr, SR, -60, 0.05);
      fadeOut(l, rr, SR, 5);

      const file =
        `instrumentos/${spec.slug}` +
        `${midi === base ? '' : `-${midi}`}${SUFIJO_CAPA[capa]!}.wav`;
      archivos.push({ file, wav: aWav(l, rr) });
      const muestra: SoundSample = {
        file,
        rootMidi: midi,
        durationSec: segundos(l.length),
        ...franjaDeCapa(capa, DYNAMICS.length),
      };
      samples.push(muestra);
      // La principal es la del registro natural con el golpe entero: la que se
      // escucha en el browser y la que se coloca si sueltas el instrumento en
      // la playlist.
      if (midi === base && capa === DYNAMICS.length - 1) principal = muestra;
    });
  }
  if (principal === undefined) throw new Error(`"${spec.slug}": sin toma principal`);

  return {
    entry: {
      id: `instrumentos/${spec.slug}`,
      name: spec.name,
      category: 'instrumentos',
      subcategory: spec.subcategory,
      file: principal.file,
      samples,
      tags: spec.tags,
      keyRoot: spec.keyRoot,
      durationSec: principal.durationSec,
      gainSuggestion: spec.gainSuggestion,
    },
    archivos,
  };
}

const USO = `Uso: npx tsx packages/sound-library/generate/generate.ts <modo>
  --faltan        genera solo los sonidos que aún no están en el manifest
  --solo a,b,c    regenera SOLO esos ids (reemplaza sus archivos y su ficha)
  --comprobar     no escribe: dice qué archivos ya no salen idénticos
  --todo          borra el pack y lo regenera entero`;

/**
 * El modo es obligatorio. Regenerar el pack entero cambia el audio de sonidos
 * que ya nadie quería tocar: el motor ha evolucionado desde que se grabaron y
 * `sweep-up`, `sweep-down` y el loop hardtek salen hoy distintos. Un proyecto
 * guardado los referencia por id, así que eso se decide, no se tropieza.
 */
function main(): void {
  const [modo, lista = ''] = process.argv.slice(2);
  if (!['--faltan', '--solo', '--comprobar', '--todo'].includes(modo ?? '')) {
    console.error(USO);
    process.exitCode = 1;
    return;
  }
  if (SUFIJO_CAPA.length !== DYNAMICS.length) {
    throw new Error('Cada pulsación necesita su sufijo de archivo');
  }
  const rutaManifest = path.join(PACK_DIR, 'manifest.json');
  // Las fichas previas se copian TAL CUAL están escritas: pasarlas por
  // `loadManifest` reordena sus claves y ensucia el diff de lo que no cambió.
  // La validación llega igual, al releer el resultado.
  const previas: SoundEntry[] =
    modo !== '--todo' && fs.existsSync(rutaManifest)
      ? (JSON.parse(fs.readFileSync(rutaManifest, 'utf8')) as SoundManifest).entries
      : [];

  // `build()` se llama para TODOS aunque solo se vaya a renderizar uno: reparte
  // los ids de canal por orden, y ese id siembra el ruido. Saltarse uno movería
  // el audio de los que vienen detrás.
  const planes = SPECS.map((s) => s.build());
  const catalogo: { id: string; render: () => Render }[] = [
    ...SPECS.map((s, i) => ({ id: s.id, render: () => renderSonido(s, planes[i]!) })),
    ...INSTRUMENTS.map((s) => ({
      id: `instrumentos/${s.slug}`,
      render: () => renderInstrumento(s),
    })),
    ...GOLPES.map((g) => ({ id: g.id, render: () => renderGolpe(g) })),
  ];

  const pedidos = new Set(lista.split(',').filter(Boolean));
  for (const id of pedidos) {
    if (!catalogo.some((c) => c.id === id)) throw new Error(`No existe el sonido "${id}"`);
  }
  const yaEstan = new Set(previas.map((e) => e.id));
  const elegidos = catalogo.filter((c) =>
    modo === '--solo' ? pedidos.has(c.id) : modo === '--faltan' ? !yaEstan.has(c.id) : true,
  );

  if (modo === '--comprobar') {
    let distintos = 0;
    for (const c of elegidos) {
      for (const { file, wav } of c.render().archivos) {
        const ruta = path.join(PACK_DIR, file);
        if (fs.existsSync(ruta) && Buffer.compare(fs.readFileSync(ruta), Buffer.from(wav)) === 0) {
          continue;
        }
        distintos++;
        console.log(`distinto: ${file}`);
      }
    }
    console.log(`${elegidos.length} sonidos comprobados · ${distintos} archivos distintos`);
    return;
  }

  console.log(`Pack "Orbit Essentials" en ${PACK_DIR}: ${elegidos.length} sonidos por generar`);
  if (modo === '--todo') fs.rmSync(PACK_DIR, { recursive: true, force: true });

  const entries = [...previas];
  elegidos.forEach((c, i) => {
    const { entry, archivos } = c.render();
    let bytes = 0;
    for (const { file, wav } of archivos) {
      const ruta = path.join(PACK_DIR, file);
      fs.mkdirSync(path.dirname(ruta), { recursive: true });
      fs.writeFileSync(ruta, wav);
      bytes += wav.length;
    }
    // Una ficha que ya existía se queda en su sitio: el orden del manifest es
    // el del browser y el que usa «Nuevo beat» para elegir el kit.
    const donde = entries.findIndex((e) => e.id === entry.id);
    if (donde >= 0) entries[donde] = entry;
    else entries.push(entry);
    console.log(
      `[${String(i + 1).padStart(3)}/${elegidos.length}] ${entry.id.padEnd(40)} ` +
        `${entry.durationSec.toFixed(2)}s ${(bytes / 1024).toFixed(0).padStart(5)} KB ` +
        `${archivos.length} archivo(s)`,
    );
  });

  const manifest: SoundManifest = {
    version: '1.0.0',
    pack: 'Orbit Essentials',
    generatedWith: '@orbit/sound-library generate.ts — @orbit/engine renderProject (síntesis determinista)',
    entries,
  };
  const manifestJson = JSON.stringify(manifest, null, 2) + '\n';
  fs.writeFileSync(path.join(PACK_DIR, 'manifest.json'), manifestJson, 'utf8');
  let totalBytes = Buffer.byteLength(manifestJson);

  // Verificación: manifest parseable + ficheros presentes + pico > -20 dBFS.
  const cargado = loadManifest(fs.readFileSync(path.join(PACK_DIR, 'manifest.json'), 'utf8'));
  const picoPorCategoria = new Map<SoundCategory, number>();
  const porCategoria = new Map<SoundCategory, number>();
  let archivos = 0;
  for (const e of cargado.entries) {
    porCategoria.set(e.category, (porCategoria.get(e.category) ?? 0) + 1);
    // TODAS las tomas, no solo la principal: un instrumento al que le falte una
    // grabación no da error, da un agujero en el teclado — y eso se descubre
    // tocándolo.
    const ficheros = e.samples && e.samples.length > 0 ? e.samples.map((s) => s.file) : [e.file];
    if (e.samples && !e.samples.some((s) => s.file === e.file)) {
      throw new Error(`"${e.id}": la toma principal no está entre sus samples`);
    }
    // Las capas de cada altura tienen que tapar el 0..1 entero y sin pisarse.
    // Un hueco es una nota muda a esa fuerza y un solape es una nota que suena
    // el doble: las dos cosas se descubren TOCANDO, y ninguna da error.
    if (e.samples) {
      const porNota = new Map<number, { velLow: number; velHigh: number }[]>();
      for (const s of e.samples) {
        const lista = porNota.get(s.rootMidi) ?? [];
        lista.push({ velLow: s.velLow ?? 0, velHigh: s.velHigh ?? 1 });
        porNota.set(s.rootMidi, lista);
      }
      for (const [nota, capas] of porNota) {
        capas.sort((a, b) => a.velLow - b.velLow);
        const donde = `"${e.id}" en la nota ${nota}`;
        if (capas[0]!.velLow !== 0) throw new Error(`${donde}: nadie cubre la velocidad 0`);
        if (capas[capas.length - 1]!.velHigh !== 1) {
          throw new Error(`${donde}: nadie cubre la velocidad máxima`);
        }
        for (let k = 1; k < capas.length; k++) {
          const hueco = capas[k]!.velLow - capas[k - 1]!.velHigh;
          if (hueco <= 0) throw new Error(`${donde}: dos capas se pisan`);
          if (hueco > 0.01) throw new Error(`${donde}: hueco entre capas`);
        }
      }
    }
    for (const file of ficheros) {
      const ruta = path.join(PACK_DIR, file);
      if (!fs.existsSync(ruta)) throw new Error(`Falta el fichero ${file}`);
      archivos++;
      const bytes = fs.readFileSync(ruta);
      totalBytes += bytes.length;
      const db = picoDeWavDb(bytes);
      picoPorCategoria.set(e.category, Math.max(picoPorCategoria.get(e.category) ?? -Infinity, db));
    }
  }

  console.log('\nResumen por categoría:');
  for (const [cat, n] of porCategoria) {
    const db = picoPorCategoria.get(cat) ?? -Infinity;
    console.log(`  ${cat.padEnd(18)} ${String(n).padStart(2)} sonidos · pico máx ${db.toFixed(1)} dBFS`);
    if (db <= -20) throw new Error(`Categoría ${cat}: ningún WAV supera -20 dBFS`);
  }
  console.log(
    `\nTotal: ${cargado.entries.length} sonidos · ${archivos} archivos · ` +
    `${(totalBytes / 1024 / 1024).toFixed(2)} MB`,
  );
  // 15 → 24 MB al entrar los instrumentos con altura (v0.5); 24 → 48 al pasar
  // el pack a multisample (v0.6), que son tres tomas por instrumento en vez de
  // una; 48 → 80 al entrar las capas de fuerza, que vuelven a doblar los
  // instrumentos: 72 grabaciones pasan a 144; y 80 → 98,87 (medido, no
  // estimado) al entrar la TERCERA capa de fuerza, que vuelve a doblar el
  // paso: 144 grabaciones pasan a 216. El tope existe porque este pack viaja
  // DENTRO del instalador: no es un límite técnico, es la promesa de que
  // descargarse Orbit sigue siendo rápido. Subirlo es una decisión, no un
  // trámite — y la de esta vez la tomó el usuario sabiendo lo que costaba.
  // 115 deja el mismo margen (~16 %) que tenía el tope de 80 sobre los 70 MB
  // reales de antes de esta capa. Desde la v3.24 el pack mide 113,04: el margen
  // está gastado y el próximo instrumento obliga a decidir.
  const TOPE_MB = 115;
  if (totalBytes > TOPE_MB * 1024 * 1024) {
    throw new Error(`El pack supera los ${TOPE_MB} MB: recorta colas o duraciones`);
  }
  console.log('Pack generado y verificado.');
}

main();
