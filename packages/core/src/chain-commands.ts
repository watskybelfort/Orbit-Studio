/**
 * Qué comando sale de cada gesto con los efectos de una cadena (PLG-18): mover,
 * duplicar, copiar, pegar, reemplazar, vaciar.
 *
 * Se piden por el id del efecto y por su cadena (`ChainRef`), nunca por un número de
 * hueco: los vacíos no se ven, y mientras se arrastra otra persona puede haber
 * movido algo. Cada función devuelve UN comando —un gesto, un Deshacer—, o null si
 * no hay nada que mandar: ya está así, ese efecto ya no existe, o no cabe
 * (`freeSlots` dice cuántos caben, para decirlo antes).
 *
 * Todo es puro: no despacha nada.
 */

import type { Command } from './commands';
import { CHAIN_SIZES, sameChain } from './effect-chain';
import { tr } from './i18n';
import { newId } from './ids';
import { defaultEffectParams } from './model/params';
import { chainOf, findSlot, type ChainRef, type SlotPlace } from './model/slot-ref';
import type { EffectSlot, Id, Project } from './model/types';

// ── Los comandos de cada cadena ──────────────────────────────────────────────

const FAMILY = { insert: 'Effect', input: 'InputEffect', channel: 'ChannelEffect' } as const;

const owner = (at: ChainRef) => (at.chain === 'channel' ? { channelId: at.channelId } : { trackIndex: at.trackIndex });

/** `slotId` es el que ocupaba el hueco; null = nadie. */
const put = (at: ChainRef, slotIndex: number, slot: EffectSlot | null, slotId: Id | null): Command =>
  ({ type: `set${FAMILY[at.chain]}`, ...owner(at), slotIndex, slot, slotId }) as Command;

const patch = (at: ChainRef, slotIndex: number, slotId: Id, values: Partial<EffectSlot>): Command =>
  ({ type: `patch${FAMILY[at.chain]}`, ...owner(at), slotIndex, slotId, patch: values }) as Command;

const param = (at: ChainRef, slotIndex: number, slotId: Id, key: string, value: number): Command =>
  ({ type: `set${FAMILY[at.chain]}Param`, ...owner(at), slotIndex, slotId, key, value }) as Command;

const batch = (label: string, commands: Command[]): Command | null =>
  commands.length === 0 ? null : { type: 'batch', label, commands };

// ── Sitio ────────────────────────────────────────────────────────────────────

const chainAt = (place: SlotPlace): ChainRef =>
  place.chain === 'channel' ? { chain: 'channel', channelId: place.channelId } : { chain: place.chain, trackIndex: place.trackIndex };

/** Todos los huecos de una cadena, con quién los ocupa. Ninguno si la pista o el canal ya no están. */
function chainIds(project: Project, at: ChainRef): (Id | null)[] {
  const exists = at.chain === 'channel' ? project.channels[at.channelId] : project.mixer[at.trackIndex];
  const slots = chainOf(project, at);
  return Array.from({ length: exists ? CHAIN_SIZES[at.chain] : 0 }, (_, i) => slots[i]?.id ?? null);
}

/** El hueco que sigue al último ocupado. */
function afterLast(ids: readonly (Id | null)[]): number {
  let end = ids.length;
  while (end > 0 && ids[end - 1] === null) end--;
  return end;
}

/** Cuántos efectos más caben. */
export function freeSlots(project: Project, at: ChainRef): number {
  return chainIds(project, at).filter((id) => id === null).length;
}

/** Una cadena que se va cambiando, y los comandos que la dejan así. */
class ChainEdit {
  readonly commands: Command[] = [];
  private readonly ids: (Id | null)[];

  constructor(project: Project, private readonly at: ChainRef) {
    this.ids = chainIds(project, at);
  }

  /** Mete uno de fuera justo delante de `before` (null = el último). `bring`, con qué comando entra. false = no cabe. */
  insert(id: Id, before: Id | null, bring: (slotIndex: number) => Command): boolean {
    // Si queda un hueco vacío en ese sitio, entra ahí y no se mueve a nadie.
    const gap = afterLast(this.ids.slice(0, this.spot(before)));
    const direct = this.ids[gap] === null;
    const slotIndex = direct ? gap : this.ids.indexOf(null);
    if (slotIndex < 0) return false;
    this.ids[slotIndex] = id;
    this.commands.push(bring(slotIndex));
    if (!direct) this.shift(id, before);
    return true;
  }

  /** Corre uno de dentro hasta dejarlo justo delante de `before` (null = el último). false = ya estaba ahí. */
  shift(id: Id, before: Id | null): boolean {
    const from = this.ids.indexOf(id);
    const spot = this.spot(before);
    const to = from < spot ? spot - 1 : spot;
    const [low, high] = from < to ? [from, to] : [to, from];
    if (before === id || this.ids.slice(low, high + 1).every((x) => x === null || x === id)) return false;
    this.ids.splice(to, 0, ...this.ids.splice(from, 1));
    this.commands.push({ type: 'moveEffect', at: this.at, from, to, slotId: id });
    return true;
  }

  /** El hueco de `before`, o el que sigue al último si es null o si ya no está. */
  private spot(before: Id | null): number {
    const index = before === null ? -1 : this.ids.indexOf(before);
    return index >= 0 ? index : afterLast(this.ids);
  }
}

// ── Añadir ───────────────────────────────────────────────────────────────────

/**
 * Poner un efecto nuevo en el hueco `slotIndex`, que está libre. Un Clip en el Máster entra delante del limitador:
 * detrás no le llega ningún pico y no hace nada.
 */
export function addEffectCommand(project: Project, at: ChainRef, slotIndex: number, slot: EffectSlot): Command {
  if (slot.kind === 'clipper' && at.chain === 'insert' && at.trackIndex === 0) {
    const limiter = chainOf(project, at).slice(0, slotIndex).find((other) => other?.kind === 'limiter');
    const edit = new ChainEdit(project, at);
    if (limiter && edit.insert(slot.id, limiter.id, (to) => put(at, to, slot, null))) {
      return edit.commands.length === 1 ? edit.commands[0]! : batch(tr('Añadir efecto', 'Add effect'), edit.commands)!;
    }
  }
  return put(at, slotIndex, slot, null);
}

// ── Mover y duplicar ─────────────────────────────────────────────────────────

/**
 * Llevar un efecto a la cadena `into`, justo delante de `before` (null = el último).
 * Con su id: sus curvas y sus LFO lo siguen, y su cola no se corta. En la entrada se
 * quedan en espera, porque la entrada no se automatiza.
 */
export function moveEffectCommand(project: Project, slotId: Id, into: ChainRef, before: Id | null): Command | null {
  const place = findSlot(project, slotId);
  if (!place) return null;
  const at = chainAt(place);
  const edit = new ChainEdit(project, into);
  const moved = sameChain(at, into)
    ? edit.shift(slotId, before)
    : edit.insert(slotId, before, (to) => ({ type: 'moveEffect', at, from: place.slotIndex, to, slotId, into }));
  if (!moved) return null;
  return edit.commands.length === 1 ? edit.commands[0]! : batch(tr('Mover efecto', 'Move effect'), edit.commands);
}

/** Otro igual, justo detrás. Las curvas se quedan con el original. */
export function duplicateEffectCommand(project: Project, slotId: Id): Command | null {
  const place = findSlot(project, slotId);
  if (!place) return null;
  const at = chainAt(place);
  const next = chainOf(project, at).slice(place.slotIndex + 1).find((slot) => slot !== null)?.id ?? null;
  const copy: EffectSlot = { ...structuredClone(place.slot), id: newId() };
  const edit = new ChainEdit(project, at);
  if (!edit.insert(copy.id, next, (slotIndex) => put(at, slotIndex, copy, null))) return null;
  return batch(tr('Duplicar efecto', 'Duplicate effect'), edit.commands);
}

// ── Copiar y pegar ───────────────────────────────────────────────────────────

/** Un efecto fuera de un proyecto: sin id, porque pegado es otro. */
export type EffectCopy = Pick<EffectSlot, 'kind' | 'pluginId' | 'enabled' | 'mix' | 'params'> & {
  /** Escuchaba a otra pista: al pegarlo en otro proyecto hay que volver a decirle a cuál. */
  wantsSidechain?: true;
};

/** Unos efectos seguidos. Es también lo que guarda un archivo de cadena (02 §9.4). */
export interface EffectChainFile {
  format: 'orbit-fx-chain';
  v: 1;
  name?: string;
  tags?: string[];
  slots: EffectCopy[];
}

/** Lo que va al portapapeles. */
export interface CopiedEffects {
  chain: EffectChainFile;
  /** A quién escucha cada uno. Solo vale en el proyecto del que salió: en otro, la pista 1 es otra cosa. */
  sources: Pick<EffectSlot, 'sidechainSource' | 'midiSource'>[];
  projectId: Id;
}

/** Copia esos efectos, en ese orden. Los que ya no estén se saltan. */
export function copyEffects(project: Project, slotIds: readonly Id[]): CopiedEffects {
  const slots = slotIds.flatMap((id) => findSlot(project, id)?.slot ?? []);
  return {
    chain: {
      format: 'orbit-fx-chain',
      v: 1,
      slots: slots.map(({ kind, pluginId, enabled, mix, params, sidechainSource }) => ({
        kind,
        ...(pluginId === undefined ? null : { pluginId }),
        enabled,
        mix,
        params: { ...params },
        ...(sidechainSource === undefined ? null : { wantsSidechain: true as const }),
      })),
    },
    sources: slots.map(({ sidechainSource, midiSource }) => ({
      ...(sidechainSource === undefined ? null : { sidechainSource }),
      ...(midiSource === undefined ? null : { midiSource }),
    })),
    projectId: project.id,
  };
}

/**
 * Pegar en la cadena `at`: delante de `before` (null = al final), o en vez de lo que
 * hay con `replace`. Si no caben todos no se pega ninguno.
 */
export function pasteEffectsCommand(
  project: Project,
  at: ChainRef,
  { chain, sources, projectId }: CopiedEffects,
  { before = null, replace = false }: { before?: Id | null; replace?: boolean } = {},
): Command | null {
  const slots = chain.slots.map(({ wantsSidechain: _, ...copy }, i): EffectSlot => ({
    id: newId(), ...structuredClone(copy), ...(projectId === project.id ? sources[i] : null),
  }));
  const label = tr('Pegar efectos', 'Paste effects');
  if (replace) {
    const now = chainIds(project, at);
    if (slots.length === 0 || slots.length > now.length) return null;
    return batch(label, now.flatMap((id, i) => (id || slots[i] ? put(at, i, slots[i] ?? null, id) : [])));
  }
  const edit = new ChainEdit(project, at);
  if (!slots.every((slot) => edit.insert(slot.id, before, (slotIndex) => put(at, slotIndex, slot, null)))) return null;
  return batch(label, edit.commands);
}

/** Los ajustes de un efecto, para dárselos a otro igual: pegar ajustes, un preajuste, A/B, restablecer. */
export type EffectValues = Pick<EffectSlot, 'kind' | 'pluginId' | 'params'> & { mix?: number };

/**
 * Ponerle esos ajustes a un efecto. Manda solo lo que cambia; lo que falte vuelve a
 * su valor de fábrica —así suena igual venga de donde venga—, salvo en un plugin, que
 * los suyos los sabe su archivo. Sin `mix`, la mezcla no se toca.
 */
export function applyEffectValuesCommand(project: Project, slotId: Id, values: EffectValues): Command | null {
  const place = findSlot(project, slotId);
  if (!place || place.slot.kind !== values.kind || place.slot.pluginId !== values.pluginId) return null;
  const { slot, slotIndex } = place;
  const at = chainAt(place);
  const factory = values.kind === 'plugin' ? {} : defaultEffectParams(values.kind);
  const now = { ...factory, ...slot.params };
  const commands = Object.entries({ ...factory, ...values.params })
    .filter(([key, value]) => now[key] !== value)
    .map(([key, value]) => param(at, slotIndex, slotId, key, value));
  if (values.mix !== undefined && values.mix !== slot.mix) commands.push(patch(at, slotIndex, slotId, { mix: values.mix }));
  return batch(tr('Ajustes del efecto', 'Effect settings'), commands);
}

// ── Reemplazar, vaciar y encender ────────────────────────────────────────────

/** Otro efecto en el mismo sitio, encendido o apagado como estaba. `slot` trae su propio id: es otro, y nace sin curvas. */
export function replaceEffectCommand(project: Project, slotId: Id, slot: EffectSlot): Command | null {
  const place = findSlot(project, slotId);
  return place && put(chainAt(place), place.slotIndex, { ...slot, enabled: place.slot.enabled }, slotId);
}

/** Quitar todos los efectos de una cadena. */
export function clearChainCommand(project: Project, at: ChainRef): Command | null {
  return batch(tr('Quitar todos los efectos', 'Remove all effects'), chainIds(project, at).flatMap((id, i) => (id ? put(at, i, null, id) : [])));
}

/** Encender o apagar todos los efectos de una cadena, para oírla con y sin ellos. */
export function enableChainCommand(project: Project, at: ChainRef, enabled: boolean): Command | null {
  const label = enabled ? tr('Encender los efectos', 'Turn effects on') : tr('Apagar los efectos', 'Turn effects off');
  return batch(label, chainOf(project, at).flatMap((slot, i) => (slot && slot.enabled !== enabled ? patch(at, i, slot.id, { enabled }) : [])));
}
