/**
 * Lo que el compositor respeta del tema en el que compone (V24-03).
 *
 * Una tonalidad puesta a mano y un tempo que alguien eligió son decisiones de
 * la persona, y valen igual con el proyecto en blanco que con medio tema hecho.
 * Antes, sin contenido, no se miraba ninguna: el beat salía en Si menor con el
 * tema en Fa, y el Autotune, que sigue al tema, afinaba la voz fuera del beat.
 *
 * La regla es una para el panel y para el puente de Claude, y solo rellena lo
 * que no se pidió: lo que alguien escriba al componer manda siempre.
 */

import { DEFAULT_TEMPO, SCALES, isProjectEmpty, type Project, type ProjectKey } from '@orbit/core';
import { COMPOSE_BPM, type BeatPlan, type ComposeOptions } from './compose';
import { GENRE_PRESETS, genreVariants, type ComposerGenre, type GenrePreset } from './genres';

export interface SongContext {
  tempo: number;
  key: ProjectKey | undefined;
  /** ¿Hay ya algo, canales o clips? */
  hasContent: boolean;
  /** El tempo que decidió el compositor en un beat anterior, no la persona (`composedTempoAfter`). */
  composedTempo?: number;
}

export function songContext(project: Project, composedTempo?: number): SongContext {
  return { tempo: project.tempo, key: project.key, hasContent: !isProjectEmpty(project), composedTempo };
}

/**
 * El tempo que un beat deja sin que nadie lo eligiera, para el `songContext` del
 * siguiente. Se arrastra de uno a otro: el segundo trap va a los 142 del primero
 * y siguen siendo del compositor; los 100 que alguien puso a mano, nunca.
 */
export function composedTempoAfter(
  song: SongContext,
  options: Pick<ComposeOptions, 'bpm'>,
  plan: Pick<BeatPlan, 'bpm'>,
): number | undefined {
  if (options.bpm === undefined) return plan.bpm;
  return options.bpm === song.composedTempo ? song.composedTempo : undefined;
}

/** Lo que se pidió al componer: `undefined` es «Auto». */
export type AskedBeat = Pick<ComposeOptions, 'genre' | 'variant' | 'bpm' | 'keyRoot' | 'scale'>;

/** El preset de un género y su variante; una variante que ya no existe cuenta como ninguna. */
export function presetOf(genre: ComposerGenre, variant?: string | null): GenrePreset {
  return genreVariants(genre).find((v) => v.id === variant)?.preset ?? GENRE_PRESETS[genre];
}

/** ¿Este tempo es de los que lleva el género (y su variante)? */
export function tempoFitsGenre(tempo: number, genre: ComposerGenre, variant?: string | null): boolean {
  const { min, max } = presetOf(genre, variant).bpm;
  return Number.isFinite(tempo) && tempo >= min && tempo <= max;
}

/** ¿Alguien eligió este tempo? El de fábrica en un proyecto en blanco, no. */
export function tempoWasChosen(song: SongContext): boolean {
  return song.hasContent || song.tempo !== DEFAULT_TEMPO;
}

function songTempo(asked: AskedBeat, song: SongContext): number | undefined {
  const { tempo } = song;
  if (!tempoWasChosen(song) || !(tempo >= COMPOSE_BPM.min && tempo <= COMPOSE_BPM.max)) return undefined;
  if (tempoFitsGenre(tempo, asked.genre, asked.variant)) return tempo;
  // Pasar de un trap a un reggaetón sin salir del panel: los 142 los puso el
  // primer beat y el segundo tiene derecho a los suyos.
  const ownTempo = song.composedTempo !== undefined && Math.abs(song.composedTempo - tempo) < 0.1;
  return ownTempo ? undefined : tempo;
}

/**
 * Lo que «Auto» toma del tema: su tempo y su tonalidad. Con una referencia
 * soltada, el tempo y el tono los trae ella; solo le gana una tonalidad a mano.
 */
export function songDefaults(
  asked: AskedBeat,
  song: SongContext,
  hasReference = false,
): Pick<ComposeOptions, 'bpm' | 'keyRoot' | 'scale'> {
  const out: Pick<ComposeOptions, 'bpm' | 'keyRoot' | 'scale'> = {};
  if (asked.bpm === undefined && !hasReference) {
    const bpm = songTempo(asked, song);
    if (bpm !== undefined) out.bpm = bpm;
  }
  const { key } = song;
  if (key && (key.source === 'manual' || (song.hasContent && !hasReference))) {
    const root = ((Math.round(key.root) % 12) + 12) % 12;
    if (asked.keyRoot === undefined) out.keyRoot = root;
    // La escala solo tiene sentido con su tónica. `hasOwn`: «toString» no es una escala.
    if (asked.scale === undefined && (asked.keyRoot ?? root) === root && Object.hasOwn(SCALES, key.scale)) out.scale = key.scale;
  }
  return out;
}
