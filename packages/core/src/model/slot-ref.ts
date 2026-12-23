/**
 * A qué EFECTO apunta una curva, un LFO o un mando MIDI (PLG-06).
 *
 * Manda el id del efecto (`slotId`); el número de hueco es solo una pista. Así,
 * mover un efecto se lleva sus curvas, y poner otro en su hueco no las hereda.
 * El número se mantiene al día porque es lo único que entiende una versión
 * anterior: con él, un archivo guardado aquí también suena bien allí.
 *
 * Hay referencias sin id —un cliente viejo en la sala, un mando aprendido hace
 * tiempo— y valen por su número hasta que algo mueva efectos: entonces se les
 * pone (ver `ProjectStore.dispatch`).
 *
 * Aquí todo es puro: solo se mira el proyecto.
 */

import type { ClipPatch } from '../commands';
import type { EffectSlot, Id, Lfo, ParamRef, Project } from './types';

/** Una cadena de efectos: los inserts o la entrada de una pista, o la de un canal. */
export type ChainRef =
  | { chain: 'insert' | 'input'; trackIndex: number }
  | { chain: 'channel'; channelId: Id };

/** Un hueco ocupado, y por quién. */
export type SlotPlace = ChainRef & { slotIndex: number; slot: EffectSlot };

type SlotRef = Extract<ParamRef, { kind: 'effect' | 'channelFx' }>;

const isSlotRef = (ref: ParamRef): ref is SlotRef => ref.kind === 'effect' || ref.kind === 'channelFx';

/** Los huecos de una cadena. Vacío si la pista o el canal no existen, o no tienen ninguno. */
export function chainOf(project: Project, at: ChainRef): readonly (EffectSlot | null)[] {
  if (at.chain === 'channel') return project.channels[at.channelId]?.fx ?? [];
  const track = project.mixer[at.trackIndex];
  return (at.chain === 'insert' ? track?.slots : track?.inputSlots) ?? [];
}

/** Dónde está el efecto `id` ahora mismo, en cualquier cadena del proyecto. */
export function findSlot(project: Project, id: Id): SlotPlace | null {
  const within = (at: ChainRef): SlotPlace | null => {
    const slotIndex = chainOf(project, at).findIndex((slot) => slot?.id === id);
    return slotIndex < 0 ? null : { ...at, slotIndex, slot: chainOf(project, at)[slotIndex]! };
  };
  for (const chain of ['insert', 'input'] as const) {
    for (let trackIndex = 0; trackIndex < project.mixer.length; trackIndex++) {
      const place = within({ chain, trackIndex });
      if (place) return place;
    }
  }
  for (const channelId of Object.keys(project.channels)) {
    const place = within({ chain: 'channel', channelId });
    if (place) return place;
  }
  return null;
}

/** El efecto al que apunta `ref`, esté donde esté. null = ese efecto ya no existe (o el hueco está vacío). */
export function resolveSlot(ref: SlotRef, project: Project): SlotPlace | null {
  const at: ChainRef = ref.kind === 'effect'
    ? { chain: 'insert', trackIndex: ref.trackIndex }
    : { chain: 'channel', channelId: ref.channelId };
  const slot = chainOf(project, at)[ref.slotIndex];
  if (slot && (ref.slotId === undefined || slot.id === ref.slotId)) return { ...at, slotIndex: ref.slotIndex, slot };
  return ref.slotId === undefined ? null : findSlot(project, ref.slotId);
}

/** El destino de un parámetro de ese efecto. null en la entrada: solo suena al grabar, no se automatiza. */
export function slotParamRef(place: SlotPlace, param: string): SlotRef | null {
  const { slotIndex, slot } = place;
  if (place.chain === 'input') return null;
  return place.chain === 'channel'
    ? { kind: 'channelFx', channelId: place.channelId, slotIndex, slotId: slot.id, param }
    : { kind: 'effect', trackIndex: place.trackIndex, slotIndex, slotId: slot.id, param };
}

/**
 * El mismo destino, dicho con el sitio en el que el efecto está AHORA. null =
 * sin destino: se quitó, o está en la entrada. Lo que no es un efecto, y lo que
 * va sin id a un hueco vacío, vuelve tal cual.
 */
export function liveRef(ref: ParamRef, project: Project): ParamRef | null {
  if (!isSlotRef(ref)) return ref;
  const place = resolveSlot(ref, project);
  if (place) return slotParamRef(place, ref.param);
  return ref.slotId === undefined ? ref : null;
}

/** `ref` puesto al día —con su id y el número de ahora—, o null si ya lo está o no tiene a quién seguir. */
function refreshed(ref: ParamRef | undefined, project: Project): ParamRef | null {
  if (!ref || !isSlotRef(ref)) return null;
  const live = liveRef(ref, project) as SlotRef | null;
  if (live === null) return null;
  const owner = (r: SlotRef) => (r.kind === 'effect' ? r.trackIndex : r.channelId);
  const same = live.kind === ref.kind && live.slotIndex === ref.slotIndex && live.slotId === ref.slotId && owner(live) === owner(ref);
  return same ? null : live;
}

/** Las curvas y los LFO cuyo destino no está al día, con el que les toca. */
export function staleSlotRefs(project: Project): { clips: ClipPatch[]; lfos: Pick<Lfo, 'id' | 'target'>[] } {
  const clips: ClipPatch[] = [];
  const lfos: Pick<Lfo, 'id' | 'target'>[] = [];
  for (const clip of Object.values(project.clips)) {
    const target = refreshed(clip.target, project);
    if (target) clips.push({ id: clip.id, target });
  }
  for (const lfo of Object.values(project.lfos)) {
    const target = refreshed(lfo.target, project);
    if (target) lfos.push({ id: lfo.id, target });
  }
  return { clips, lfos };
}

/** Pone al día los destinos EN el proyecto. Para abrir un archivo: con el proyecto en uso, eso va por el bus. */
export function refreshSlotRefs(project: Project): void {
  const stale = staleSlotRefs(project);
  for (const { id, target } of stale.clips) project.clips[id]!.target = target;
  for (const { id, target } of stale.lfos) project.lfos[id]!.target = target;
}

/** El proyecto con los destinos al día, para guardarlo. No toca el original; si ya lo están, es el mismo. */
export function withFreshSlotRefs(project: Project): Project {
  const { clips, lfos } = staleSlotRefs(project);
  if (clips.length === 0 && lfos.length === 0) return project;
  const out = { ...project, clips: { ...project.clips }, lfos: { ...project.lfos } };
  for (const { id, target } of clips) out.clips[id] = { ...out.clips[id]!, target };
  for (const { id, target } of lfos) out.lfos[id] = { ...out.lfos[id]!, target };
  return out;
}
