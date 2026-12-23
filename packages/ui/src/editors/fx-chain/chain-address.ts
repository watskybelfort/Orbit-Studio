/**
 * Dónde está una cadena de efectos y qué comando sale de cada gesto.
 *
 * Una cadena vive en tres sitios: los INSERTS de una pista del Mixer, su
 * ENTRADA (lo que se graba impreso, docs/AUTOTUNE.md §3) y los efectos PROPIOS
 * de un canal (`Channel.fx`, antes de su pista). La lista, las perillas y el
 * panel del Autotune son los mismos en los tres; lo que cambia es la familia de
 * comandos —regla 1: todo por el bus—, y se elige aquí y en ningún otro sitio.
 *
 * Sin React ni store: un test dice qué comando sale de cada gesto.
 */

import {
  CHANNEL_SLOTS,
  INPUT_SLOTS,
  MIXER_SLOTS,
  type Command,
  type EffectSlot,
  type Id,
  type ParamRef,
  type Project,
} from '@orbit/core';

/** Una cadena de una pista del Mixer: sus inserts o su entrada. */
export interface TrackChain {
  chain: 'insert' | 'input';
  trackIndex: number;
}

/** Los efectos propios de un canal. */
export interface ChannelChain {
  chain: 'channel';
  channelId: Id;
}

export type ChainAddress = TrackChain | ChannelChain;

export type TrackSlotAddress = TrackChain & { slotIndex: number };
export type ChannelSlotAddress = ChannelChain & { slotIndex: number };
export type SlotAddress = TrackSlotAddress | ChannelSlotAddress;

/** Lo que se puede cambiar de un efecto sin tocar sus perillas, en las tres cadenas. */
export type SlotPatch = Partial<Pick<EffectSlot, 'enabled' | 'mix'>>;

/** Clave de una cadena: la misma cadena, la misma clave. */
export function chainKey(at: ChainAddress): string {
  return at.chain === 'channel' ? `channel:${at.channelId}` : `${at.chain}:${at.trackIndex}`;
}

/** Cuántos huecos tiene. En el modelo siguen siendo 10, 4 y 4: solo dejan de pintarse vacíos. */
export function chainSize(chain: ChainAddress['chain']): number {
  switch (chain) {
    case 'insert':
      return MIXER_SLOTS;
    case 'input':
      return INPUT_SLOTS;
    case 'channel':
      return CHANNEL_SLOTS;
  }
}

/** Los huecos de una cadena, a longitud fija (vacío = null). */
export function readChain(project: Pick<Project, 'mixer' | 'channels'>, at: ChainAddress): (EffectSlot | null)[] {
  const track = at.chain === 'channel' ? undefined : project.mixer[at.trackIndex];
  const list = at.chain === 'channel' ? project.channels[at.channelId]?.fx : at.chain === 'input' ? track?.inputSlots : track?.slots;
  return Array.from({ length: chainSize(at.chain) }, (_, i) => list?.[i] ?? null);
}

// ── Sitio para uno más ───────────────────────────────────────────────────────

/**
 * Dónde entra «Añadir efecto»: detrás del último, que es donde se ve el botón.
 * Si el último hueco ya está ocupado, en el hueco libre más cercano al final.
 * null = no cabe ninguno. Nadie se mueve de sitio: la automatización y los LFO
 * apuntan al número de hueco.
 */
export function appendIndex(slots: readonly (EffectSlot | null)[]): number | null {
  let last = slots.length - 1;
  while (last >= 0 && !slots[last]) last--;
  if (last + 1 < slots.length) return last + 1;
  for (let i = slots.length - 1; i >= 0; i--) if (!slots[i]) return i;
  return null;
}

/**
 * El hueco libre justo DELANTE de un efecto, o null si no hay. Con la lista
 * compacta los huecos de en medio no se ven, pero siguen siendo un sitio donde
 * meter algo entre dos efectos.
 */
export function gapBefore(slots: readonly (EffectSlot | null)[], slotIndex: number): number | null {
  const before = slotIndex - 1;
  return before >= 0 && !slots[before] ? before : null;
}

// ── Comandos ─────────────────────────────────────────────────────────────────

/** Poner (o quitar, con null) el efecto de un hueco. */
export function setSlotCommand(a: SlotAddress, slot: EffectSlot | null): Command {
  switch (a.chain) {
    case 'channel':
      return { type: 'setChannelEffect', channelId: a.channelId, slotIndex: a.slotIndex, slot };
    case 'input':
      return { type: 'setInputEffect', trackIndex: a.trackIndex, slotIndex: a.slotIndex, slot };
    case 'insert':
      return { type: 'setEffect', trackIndex: a.trackIndex, slotIndex: a.slotIndex, slot };
  }
}

/** Encender, apagar o cambiar la mezcla. */
export function patchSlotCommand(a: SlotAddress, patch: SlotPatch): Command {
  switch (a.chain) {
    case 'channel':
      return { type: 'patchChannelEffect', channelId: a.channelId, slotIndex: a.slotIndex, patch };
    case 'input':
      return { type: 'patchInputEffect', trackIndex: a.trackIndex, slotIndex: a.slotIndex, patch };
    case 'insert':
      return { type: 'patchEffect', trackIndex: a.trackIndex, slotIndex: a.slotIndex, patch };
  }
}

/** Mover una perilla. */
export function paramCommand(a: SlotAddress, key: string, value: number): Command {
  switch (a.chain) {
    case 'channel':
      return { type: 'setChannelEffectParam', channelId: a.channelId, slotIndex: a.slotIndex, key, value };
    case 'input':
      return { type: 'setInputEffectParam', trackIndex: a.trackIndex, slotIndex: a.slotIndex, key, value };
    case 'insert':
      return { type: 'setEffectParam', trackIndex: a.trackIndex, slotIndex: a.slotIndex, key, value };
  }
}

/**
 * Clave de fusión del Deshacer para una ráfaga de perilla. Una por cadena: el
 * hueco 0 de la entrada y el 0 de los inserts son efectos distintos y no pueden
 * fundirse en el mismo paso. Y una sola por perilla: moverla en la lista o en el
 * panel del Autotune es el mismo paso.
 */
export function slotMergeKey(a: SlotAddress, key: string): string {
  switch (a.chain) {
    case 'channel':
      return `chfx:${a.channelId}:${a.slotIndex}:${key}`;
    case 'input':
      return `fxin:${a.trackIndex}:${a.slotIndex}:${key}`;
    case 'insert':
      return `fx:${a.trackIndex}:${a.slotIndex}:${key}`;
  }
}

/**
 * La perilla como destino (automatización, LFO, mando MIDI). La entrada no
 * tiene: no se reproduce, se graba, así que no hay tiempo en el que moverla.
 */
export function slotParamRef(a: SlotAddress, param: string): ParamRef | undefined {
  switch (a.chain) {
    case 'channel':
      return { kind: 'channelFx', channelId: a.channelId, slotIndex: a.slotIndex, param };
    case 'insert':
      return { kind: 'effect', trackIndex: a.trackIndex, slotIndex: a.slotIndex, param };
    case 'input':
      return undefined;
  }
}
