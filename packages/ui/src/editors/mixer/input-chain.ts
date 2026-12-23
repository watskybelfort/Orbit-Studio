/**
 * Lo propio de la ENTRADA de una pista del Mixer (v3.20, docs/AUTOTUNE.md §3.4):
 * lo que hay en ella se aplica a la voz ANTES de grabarla, y la toma sale
 * «impresa», como se oyó. Aquí van sus textos, el paso de un efecto entre la
 * entrada y los inserts, y la insignia de la pista que graba así.
 *
 * La lista que pinta las dos cadenas y sus comandos comunes (poner, quitar,
 * encender, mover una perilla) son los de cualquier efecto: `fx-chain/`.
 */

import {
  INPUT_SLOTS,
  MIXER_SLOTS,
  effectLabel,
  firstFreeSlot,
  printsInput,
  tr,
  type Command,
  type EffectSlot,
  type MixerTrack,
} from '@orbit/core';
import { type TrackChain, type TrackSlotAddress } from '../fx-chain/chain-address';

type TrackChains = Pick<MixerTrack, 'slots' | 'inputSlots'>;

function slotAt(track: TrackChains, at: TrackSlotAddress): EffectSlot | null {
  return (at.chain === 'input' ? track.inputSlots : track.slots)?.[at.slotIndex] ?? null;
}

/** Textos de los menús de un slot (y del glosario de la paleta). */
export const MOVE_TO_INPUT_LABEL = tr('Grabar con este efecto (mover a entrada)', 'Record with this effect (move to input)');
export const MOVE_TO_INSERTS_LABEL = tr('Mover a inserts', 'Move to inserts');
/** La insignia corta de la pista que graba con efectos de entrada. */
export const PRINTED_BADGE = tr('IMPRESO', 'PRINTED');
export const INPUT_SECTION_LABEL = tr('Entrada', 'Input');

/**
 * Pasar un efecto a la otra cadena (un paso de undo), o null si en la otra no
 * queda hueco o el slot está vacío.
 */
export function moveSlotCommand(track: TrackChains, at: TrackSlotAddress): Command | null {
  const { trackIndex, slotIndex } = at;
  if (!slotAt(track, at)) return null;
  if (at.chain === 'insert') {
    if (firstFreeSlot(track.inputSlots, INPUT_SLOTS) < 0) return null;
    return { type: 'moveEffectToInput', trackIndex, slotIndex };
  }
  if (firstFreeSlot(track.slots, MIXER_SLOTS) < 0) return null;
  return { type: 'moveInputToEffect', trackIndex, slotIndex };
}

/** Una entrada del menú «⋯» de un slot. */
export interface SlotMenuEntry {
  label: string;
  title: string;
  disabled: boolean;
  command: Command | null;
}

/**
 * El menú de un slot: moverlo a la otra cadena. El master no tiene entrada (no
 * se graba voz en el master).
 */
export function slotMenuEntries(track: TrackChains & Pick<MixerTrack, 'name'>, at: TrackSlotAddress): SlotMenuEntry[] {
  const slot = slotAt(track, at);
  if (!slot || at.trackIndex === 0) return [];
  const command = moveSlotCommand(track, at);
  const name = effectLabel(slot.kind);
  if (at.chain === 'insert') {
    return [{
      label: MOVE_TO_INPUT_LABEL,
      title: command
        ? tr(
            `${name} pasa a la entrada de «${track.name}»: te oyes con él al cantar y la toma se graba con él (la voz cruda se guarda aparte).`,
            `${name} moves to the input of “${track.name}”: you hear yourself through it while singing and the take is recorded with it (the raw vocal is kept separately).`,
          )
        : tr(
            `La entrada de «${track.name}» está llena (${INPUT_SLOTS} efectos).`,
            `The input of “${track.name}” is full (${INPUT_SLOTS} effects).`,
          ),
      disabled: !command,
      command,
    }];
  }
  return [{
    label: MOVE_TO_INSERTS_LABEL,
    title: command
      ? tr(
          `${name} vuelve a los efectos de «${track.name}»: se aplica al reproducir y las tomas nuevas se graban crudas.`,
          `${name} goes back to the effects of “${track.name}”: it applies on playback and new takes are recorded raw.`,
        )
      : tr(`Los efectos de «${track.name}» están llenos (${MIXER_SLOTS}).`, `The effects of “${track.name}” are full (${MIXER_SLOTS}).`),
    disabled: !command,
    command,
  }];
}

/** ¿Lleva la pista la insignia «IMPRESO»? Solo con algún efecto de entrada ENCENDIDO. */
export function printedBadge(track: Pick<MixerTrack, 'inputSlots'>): { show: boolean; title: string } {
  const on = (track.inputSlots ?? []).filter((slot): slot is EffectSlot => slot !== null && slot.enabled);
  if (on.length === 0 || !printsInput(track)) return { show: false, title: '' };
  const names = on.map((slot) => effectLabel(slot.kind));
  return {
    show: true,
    title: tr(
      `Graba impreso: la voz entra con ${names.join(', ')} y la toma se guarda así (la cruda, aparte).`,
      `Records printed: the vocal comes in through ${names.join(', ')} and the take is saved that way (the raw one, separately).`,
    ),
  };
}

/** Etiqueta del paso de undo al mover. */
export function moveSlotLabel(chain: TrackChain['chain']): string {
  return chain === 'insert' ? tr('Grabar con el efecto', 'Record with the effect') : tr('Mover a inserts', 'Move to inserts');
}
