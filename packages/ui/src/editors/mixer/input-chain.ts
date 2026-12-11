/**
 * Las dos cadenas de efectos de una pista del Mixer (v3.20, docs/AUTOTUNE.md
 * §3.4): los INSERTS, que se aplican al reproducir, y la ENTRADA, que se aplica
 * a la voz antes de grabarla (la toma sale «impresa», como se oyó).
 *
 * La UI pinta las dos con la misma fila (LED, nombre, mezcla, quitar); lo que
 * cambia es la familia de comandos —regla 1: todo por el bus— y eso vive aquí,
 * puro, para que un test diga qué comando sale de cada gesto sin montar React.
 */

import {
  EFFECT_LABELS,
  INPUT_SLOTS,
  MIXER_SLOTS,
  firstFreeSlot,
  printsInput,
  type Command,
  type EffectSlot,
  type MixerTrack,
} from '@orbit/core';

export type MixerChain = 'insert' | 'input';

/** Textos de los menús de un slot (y del glosario de la paleta). */
export const MOVE_TO_INPUT_LABEL = 'Grabar con este efecto (mover a entrada)';
export const MOVE_TO_INSERTS_LABEL = 'Mover a inserts';
/** La insignia corta de la pista que graba con efectos de entrada. */
export const PRINTED_BADGE = 'IMPRESO';
export const INPUT_SECTION_LABEL = 'Entrada';

/** Cuántos huecos tiene cada cadena. */
export function chainLength(chain: MixerChain): number {
  return chain === 'input' ? INPUT_SLOTS : MIXER_SLOTS;
}

/** Los slots de una cadena, a longitud fija (huecos = null). */
export function chainSlots(track: Pick<MixerTrack, 'slots' | 'inputSlots'>, chain: MixerChain): (EffectSlot | null)[] {
  const list = chain === 'input' ? (track.inputSlots ?? []) : track.slots;
  return Array.from({ length: chainLength(chain) }, (_, i) => list[i] ?? null);
}

/** Poner (o quitar, con null) el efecto de un hueco. */
export function setSlotCommand(chain: MixerChain, trackIndex: number, slotIndex: number, slot: EffectSlot | null): Command {
  return chain === 'input'
    ? { type: 'setInputEffect', trackIndex, slotIndex, slot }
    : { type: 'setEffect', trackIndex, slotIndex, slot };
}

/** Encender/apagar o cambiar la mezcla de un slot. */
export function patchSlotCommand(
  chain: MixerChain,
  trackIndex: number,
  slotIndex: number,
  patch: Partial<Pick<EffectSlot, 'enabled' | 'mix'>>,
): Command {
  return chain === 'input'
    ? { type: 'patchInputEffect', trackIndex, slotIndex, patch }
    : { type: 'patchEffect', trackIndex, slotIndex, patch };
}

/** Una perilla de un slot. */
export function slotParamCommand(chain: MixerChain, trackIndex: number, slotIndex: number, key: string, value: number): Command {
  return chain === 'input'
    ? { type: 'setInputEffectParam', trackIndex, slotIndex, key, value }
    : { type: 'setEffectParam', trackIndex, slotIndex, key, value };
}

/**
 * Clave de fusión de una ráfaga de perilla. Distinta por cadena: el slot 0 de
 * la entrada y el 0 de inserts son efectos distintos y no pueden fundirse en
 * el mismo paso de undo.
 */
export function slotMergeKey(chain: MixerChain, trackIndex: number, slotIndex: number, key: string): string {
  return `${chain === 'input' ? 'fxin' : 'fx'}:${trackIndex}:${slotIndex}:${key}`;
}

/**
 * Pasar un efecto a la otra cadena (un paso de undo), o null si en la otra no
 * queda hueco o el slot está vacío.
 */
export function moveSlotCommand(
  track: Pick<MixerTrack, 'slots' | 'inputSlots'>,
  chain: MixerChain,
  trackIndex: number,
  slotIndex: number,
): Command | null {
  if (!chainSlots(track, chain)[slotIndex]) return null;
  if (chain === 'insert') {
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
export function slotMenuEntries(
  track: Pick<MixerTrack, 'slots' | 'inputSlots' | 'name'>,
  chain: MixerChain,
  trackIndex: number,
  slotIndex: number,
): SlotMenuEntry[] {
  const slot = chainSlots(track, chain)[slotIndex];
  if (!slot || trackIndex === 0) return [];
  const command = moveSlotCommand(track, chain, trackIndex, slotIndex);
  const name = slot.kind === 'plugin' ? EFFECT_LABELS.plugin : EFFECT_LABELS[slot.kind];
  if (chain === 'insert') {
    return [{
      label: MOVE_TO_INPUT_LABEL,
      title: command
        ? `${name} pasa a la entrada de «${track.name}»: te oyes con él al cantar y la toma se graba con él (la voz cruda se guarda aparte).`
        : `La entrada de «${track.name}» está llena (${INPUT_SLOTS} efectos).`,
      disabled: !command,
      command,
    }];
  }
  return [{
    label: MOVE_TO_INSERTS_LABEL,
    title: command
      ? `${name} vuelve a los efectos de «${track.name}»: se aplica al reproducir y las tomas nuevas se graban crudas.`
      : `Los efectos de «${track.name}» están llenos (${MIXER_SLOTS}).`,
    disabled: !command,
    command,
  }];
}

/** ¿Lleva la pista la insignia «IMPRESO»? Solo con algún efecto de entrada ENCENDIDO. */
export function printedBadge(track: Pick<MixerTrack, 'inputSlots'>): { show: boolean; title: string } {
  const on = (track.inputSlots ?? []).filter((slot): slot is EffectSlot => slot !== null && slot.enabled);
  if (on.length === 0 || !printsInput(track)) return { show: false, title: '' };
  const names = on.map((slot) => (slot.kind === 'plugin' ? EFFECT_LABELS.plugin : EFFECT_LABELS[slot.kind]));
  return {
    show: true,
    title: `Graba impreso: la voz entra con ${names.join(', ')} y la toma se guarda así (la cruda, aparte).`,
  };
}

/** Etiqueta del paso de undo al mover. */
export function moveSlotLabel(chain: MixerChain): string {
  return chain === 'insert' ? 'Grabar con el efecto' : 'Mover a inserts';
}
