/**
 * «Grabar con autotune» del menú de grabar (docs/AUTOTUNE.md §3.4), en puro.
 *
 * El interruptor NO tiene estado propio: lo que dice se lee del proyecto —¿hay
 * un Autotune ENCENDIDO en la cadena de entrada del canal de mixer por el que
 * entra la grabación?—, así que un deshacer, la sala o el Mixer lo mueven y el
 * menú lo cuenta igual. Encenderlo:
 *
 * 1. si en la entrada ya hay un Autotune apagado, se enciende;
 * 2. si hay uno en los inserts, se MUEVE a la entrada (`moveEffectToInput`):
 *    es el mismo efecto, con sus ajustes, que ahora se graba;
 * 3. si no hay ninguno, entra uno nuevo en la entrada con el preset del estilo,
 *    la tonalidad del tema y el modo Directo (poca latencia para cantar
 *    escuchándose).
 *
 * Apagarlo lo devuelve a inserts (`moveInputToEffect`). Siempre UN comando, o
 * sea un paso de undo.
 *
 * El canal es el de la ENTRADA PRINCIPAL armada (`ResolvedInputRoute.mixerTrack`):
 * es por donde el kernel pasa la voz y donde imprime la cadena (§3.2). La pista
 * de playlist donde cae el clip puede ser otra; la cadena va con el canal.
 */

import {
  EFFECT_LABELS,
  INPUT_SLOTS,
  MIXER_SLOTS,
  firstFreeSlot,
  type Command,
  type EffectSlot,
  type Project,
  tr,
} from '@orbit/core';
import { autotuneParams, VOCAL_STYLE_PRESET } from '../editors/mixer/vocal-chain';

export interface RecordAutotuneState {
  /** Canal de mixer por el que entra la grabación; null si no hay ninguno válido. */
  trackIndex: number | null;
  /** Nombre del canal, para el menú. */
  trackName: string;
  /** ¿Se graba ya con autotune? (uno encendido en la entrada). */
  on: boolean;
  /** Hueco del Autotune en la entrada (encendido o no), o -1. */
  inputSlot: number;
  /** Hueco del Autotune en inserts, o -1. */
  insertSlot: number;
  /** Por qué no se puede tocar ahora; null si se puede. */
  blocked: string | null;
}

const isAutotune = (slot: EffectSlot | null | undefined): slot is EffectSlot => !!slot && slot.kind === 'autotune';

/**
 * Lo que el menú enseña. `trackIndex` es el canal de la entrada principal (o
 * null sin entrada armada). El master no vale: la voz no se graba en el master.
 */
export function recordAutotuneState(project: Project, trackIndex: number | null): RecordAutotuneState {
  const none = (blocked: string): RecordAutotuneState => ({
    trackIndex: null, trackName: '', on: false, inputSlot: -1, insertSlot: -1, blocked,
  });
  if (trackIndex === null) return none(tr('No hay ninguna entrada armada para grabar.', 'No input is armed for recording.'));
  if (!(trackIndex > 0) || trackIndex >= project.mixer.length) {
    return none(
      tr(
        'La entrada va al Master: elige un canal de mixer para la voz en Ajustes → Entradas.',
        'The input goes to the Master: pick a mixer channel for the vocal in Settings → Inputs.',
      ),
    );
  }
  const track = project.mixer[trackIndex]!;
  const inputSlot = (track.inputSlots ?? []).findIndex(isAutotune);
  const insertSlot = track.slots.findIndex(isAutotune);
  const on = inputSlot >= 0 && track.inputSlots![inputSlot]!.enabled;
  let blocked: string | null = null;
  if (!on && inputSlot < 0 && firstFreeSlot(track.inputSlots, INPUT_SLOTS) < 0) {
    blocked = tr(
      `La entrada de «${track.name}» está llena (${INPUT_SLOTS} efectos).`,
      `The input chain of “${track.name}” is full (${INPUT_SLOTS} effects).`,
    );
  } else if (on && firstFreeSlot(track.slots, MIXER_SLOTS) < 0) {
    blocked = tr(
      `Los inserts de «${track.name}» están llenos: no hay dónde devolver el Autotune.`,
      `The inserts of “${track.name}” are full: there’s nowhere to put the Autotune back.`,
    );
  }
  return { trackIndex, trackName: track.name, on, inputSlot, insertSlot, blocked };
}

/**
 * El comando que lleva el interruptor a `on` (un solo paso de undo), o null si
 * ya está así o no se puede. `presetId` es el preset de un Autotune nuevo.
 */
export function recordAutotuneCommand(
  project: Project,
  trackIndex: number | null,
  on: boolean,
  opts: { presetId: string; newId: () => string },
): Command | null {
  const state = recordAutotuneState(project, trackIndex);
  if (state.trackIndex === null || state.on === on || state.blocked) return null;
  const t = state.trackIndex;
  if (!on) {
    // Apagar: el Autotune vuelve a inserts, con sus ajustes.
    return { type: 'moveInputToEffect', trackIndex: t, slotIndex: state.inputSlot };
  }
  if (state.inputSlot >= 0) {
    // Estaba en la entrada pero apagado: basta con encenderlo.
    return { type: 'patchInputEffect', trackIndex: t, slotIndex: state.inputSlot, patch: { enabled: true } };
  }
  if (state.insertSlot >= 0) {
    return { type: 'moveEffectToInput', trackIndex: t, slotIndex: state.insertSlot };
  }
  const track = project.mixer[t]!;
  const slot: EffectSlot = {
    id: opts.newId(),
    kind: 'autotune',
    enabled: true,
    mix: 1,
    params: autotuneParams(project, opts.presetId, { live: true }),
  };
  return {
    type: 'setInputEffect',
    trackIndex: t,
    slotIndex: firstFreeSlot(track.inputSlots, INPUT_SLOTS),
    slot,
  };
}

/** Etiqueta del paso de undo. */
export function recordAutotuneLabel(on: boolean): string {
  return on
    ? tr(`Grabar con ${EFFECT_LABELS.autotune}`, `Record with ${EFFECT_LABELS.autotune}`)
    : tr(`Grabar sin ${EFFECT_LABELS.autotune}`, `Record without ${EFFECT_LABELS.autotune}`);
}

/**
 * El preset de un Autotune nuevo según el género que se adivina por el tempo
 * (`guessGenre` de claude-bridge): el de la Cadena vocal de ese estilo, y
 * «Natural» cuando el tempo no dice ningún género.
 */
export function presetForGenre(genre: string): string {
  if (genre === 'trap' || genre === 'reggaeton' || genre === 'boombap') return VOCAL_STYLE_PRESET[genre];
  return 'natural';
}
