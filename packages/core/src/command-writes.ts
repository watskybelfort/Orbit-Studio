/**
 * Qué campos escribe cada comando de «poner un valor». La única tabla del repo.
 *
 * La lee la sala (`collab/src/command-log.ts`): con dos personas editando a la
 * vez los comandos se cruzan en la red, y al cliente le llega uno que en el log
 * va ANTES de otro que él ya aplicó. La salida general es re-derivar el proyecto
 * entero desde el snapshot, y eso le cuesta su Deshacer… por cada comando
 * cruzado. Pero dos perillas DISTINTAS dan lo mismo en los dos órdenes, y de la
 * misma gana la última del log.
 *
 * **Dar de alta un comando nuevo.** El compilador pide su fila en `FIELDS`. Si
 * solo pone valores en campos que ya existen, dila y ya conmuta y se agrupa. Si
 * crea, borra o reordena, `null`: su sitio en el orden importa. (Poner, quitar y
 * mover efectos sí tienen fila: dicen qué cadena tocan, y lo demás conmuta con ellos.)
 */

import type { Command } from './commands';
import { chainOfCommand, sameChain, slotOfCommand, type SetSlotCommand, type SlotCommand } from './effect-chain';
import { TEMPO_MAX, TEMPO_MIN } from './model/paramref';
import { chainOf, type ChainRef } from './model/slot-ref';
import type { Project } from './model/types';
import { esUnset } from './model/unset';

/** Un campo del proyecto que un comando escribe. */
export interface FieldWrite {
  /** Camino desde la raíz. Dos escrituras chocan si uno es el otro o su principio. */
  path: string;
  /**
   * `set` deja un valor que no depende del anterior, así que otra escritura
   * posterior lo tapa entero. `drop` quita el campo. `edit` cambia lo que haya
   * (las notas de un patrón): nada la tapa. `none`: aquí ya no hay a quién
   * escribir, porque ese efecto no está en su cadena.
   */
  kind: 'set' | 'drop' | 'edit' | 'none';
  /**
   * ¿Da igual CUÁNDO se aplique, mientras nadie más toque ese campo? No si lo
   * crea —el objeto quedaría con las claves en otro orden que en los demás
   * clientes— ni si puede fallar según lo que haya en el proyecto.
   */
  movable: boolean;
  /** Un trozo del proyecto del que depende que valga: si otro lo toca, el orden importa. */
  needs?: string;
}

type Owner = object | null | undefined;

/** Entre los tramos de un camino. Un id que lo lleve dentro se escapa: no puede hacerse pasar por otro. */
const SEP = '\u0000';

function at(...keys: (string | number)[]): string {
  return keys.map((key) => (String(key).includes(SEP) ? JSON.stringify(key) : String(key))).join(SEP);
}

/** Los cables de la mesa, todos juntos: uno vale o no según los demás, porque no puede cerrar un bucle. */
const CABLES = at('mixer', 'cables');

function chainPath(chain: ChainRef): string {
  return chain.chain === 'channel'
    ? at('channels', chain.channelId, 'fx')
    : at('mixer', chain.trackIndex, chain.chain === 'insert' ? 'slots' : 'inputSlots');
}

/** Quién va en qué hueco de una cadena. */
const orderPath = (chain: ChainRef): string => `${chainPath(chain)}${SEP}${SEP}order`;

const slotPath = (chain: ChainRef, id: string | number): string => `${chainPath(chain)}${SEP}${at(id)}`;

/** En qué cadena está un efecto. En ninguna, o en una: ponerlo donde sea depende de que no esté en otra. */
const wherePath = (id: string): string => at('effects', id);

/** Lo que apunta una fila de la tabla. */
class Writes {
  readonly out: FieldWrite[] = [];

  constructor(readonly project: Project) {}

  field(path: string, owner: Owner, key: string, value: unknown, how: { fails?: boolean; needs?: string } = {}): void {
    this.out.push({
      path: `${path}${SEP}${at(key)}`,
      kind: value === undefined || esUnset(value) ? 'drop' : 'set',
      movable: !how.fails && owner != null && Object.hasOwn(owner, key),
      ...(how.needs === undefined ? null : { needs: how.needs }),
    });
  }

  /** Un parche: cada clave es un campo. */
  patch(path: string, owner: Owner, values: object, needs?: string): void {
    for (const [key, value] of Object.entries(values)) this.field(path, owner, key, value, { needs });
  }

  /** Un parche por entidad, cada uno con su `id`. */
  patches(path: string, patches: readonly { id: string }[], find: (id: string) => Owner): void {
    for (const { id, ...values } of patches) this.patch(`${path}${SEP}${at(id)}`, find(id), values);
  }

  param(path: string, owner: { params: object } | undefined, c: { key: string; value: number; dropKey?: boolean }, needs?: string): void {
    this.field(`${path}${SEP}params`, owner?.params, c.key, c.dropKey ? undefined : c.value, { needs });
  }

  /**
   * Algo de un efecto. Va por su id y no por su hueco: moverlo dentro de su
   * cadena y girarle una perilla no chocan. El comando que viene sin id sí
   * depende de quién esté en ese hueco.
   */
  slot(c: SlotCommand): void {
    const chain = chainOfCommand(c);
    const slot = slotOfCommand(this.project, c)?.slot;
    if (!slot && c.slotId !== undefined) {
      const path = slotPath(chain, c.slotId);
      this.out.push({ path, kind: 'none', movable: true, needs: path });
      return;
    }
    const path = slotPath(chain, slot?.id ?? c.slotIndex);
    const needs = c.slotId === undefined ? orderPath(chain) : undefined;
    if ('patch' in c) this.patch(path, slot, c.patch, needs);
    else this.param(path, slot, c, needs);
  }

  /**
   * Quién ocupa un hueco. El que se quita se va con lo que le giren. El que se pone
   * no tapa un giro anterior, aunque llegue entero: si ya estaba vivo en otro sitio
   * no se pone.
   */
  occupant(c: SetSlotCommand): void {
    const chain = chainOfCommand(c);
    // La primera vez crea la lista. Y sin id no se sabe a quién quita: puede ser a cualquiera.
    const movable = c.slotId !== undefined && chainOf(this.project, chain).length > 0;
    this.out.push({ path: orderPath(chain), kind: 'edit', movable });
    if (c.slotId === undefined) this.out.push({ path: chainPath(chain), kind: 'edit', movable });
    if (c.slotId && c.slotId !== c.slot?.id) this.out.push({ path: slotPath(chain, c.slotId), kind: 'drop', movable });
    if (c.slot) this.out.push({ path: slotPath(chain, c.slot.id), kind: 'edit', movable });
    for (const id of [c.slotId, c.slot?.id]) if (id) this.out.push({ path: wherePath(id), kind: 'edit', movable });
  }

  /**
   * Mover en la cadena solo cambia el orden: no choca con los giros, que van por
   * id. A otra se lleva dentro lo que le hayan girado, así que con eso sí.
   */
  move(c: Extract<Command, { type: 'moveEffect' }>): void {
    const { at: from, into = from, slotId } = c;
    if (sameChain(from, into)) {
      this.out.push({ path: orderPath(from), kind: 'edit', movable: true });
      return;
    }
    const movable = chainOf(this.project, into).length > 0;
    this.out.push({ path: wherePath(slotId), kind: 'edit', movable });
    for (const chain of [from, into]) {
      this.out.push({ path: orderPath(chain), kind: 'edit', movable });
      this.out.push({ path: slotPath(chain, slotId), kind: 'edit', movable });
    }
  }

  /** La lista de notas de un canal: quién va delante de quién también cuenta. */
  notes(c: { patternId: string; channelId: string }): void {
    const notes = this.project.patterns[c.patternId]?.notes;
    this.out.push({
      path: at('patterns', c.patternId, 'notes', c.channelId),
      kind: 'edit',
      movable: notes !== undefined && Object.hasOwn(notes, c.channelId),
    });
  }

  cables(): void {
    this.out.push({ path: CABLES, kind: 'edit', movable: false });
  }

  /** Anota `cmd`. false = no es un comando de poner valores. */
  run(cmd: Command): boolean {
    // Un lote escribe lo que escriban todos sus hijos… si se sabe de todos.
    if (cmd.type === 'batch') return cmd.commands.every((sub) => this.run(sub));
    if (!setsValues(cmd.type)) return false;
    (FIELDS[cmd.type] as (w: Writes, cmd: Command) => void)(this, cmd);
    return true;
  }
}

/** Los rangos que mira el bus al aplicar: fuera de ellos el comando no entra. */
const timeSigFails = (...parts: number[]): boolean => !parts.every((n) => Number.isInteger(n) && n >= 1 && n <= 32);

const FIELDS: {
  [T in Exclude<Command['type'], 'batch'>]: ((w: Writes, c: Extract<Command, { type: T }>) => void) | null;
} = {
  setTempo: (w, c) => w.field('', w.project, 'tempo', c.tempo, { fails: !(c.tempo >= TEMPO_MIN && c.tempo <= TEMPO_MAX) }),
  setSwing: (w, c) => w.field('', w.project, 'swing', c.swing, { fails: !(c.swing >= 0 && c.swing <= 1) }),
  setTimeSig: (w, c) => w.field('', w.project, 'timeSig', c.timeSig, { fails: timeSigFails(c.timeSig.num, c.timeSig.den) }),
  setMeta: (w, c) => w.patch(at('meta'), w.project.meta, c.patch),

  addChannel: null,
  removeChannel: null,
  restoreChannel: null,
  moveChannel: null,
  patchChannel: (w, c) => {
    for (const [key, value] of Object.entries(c.patch)) {
      w.field(at('channels', c.channelId), w.project.channels[c.channelId], key, value, { fails: key === 'fx' });
    }
  },
  setChannelParam: (w, c) => w.param(at('channels', c.channelId), w.project.channels[c.channelId], c),
  addChannelGroup: null,
  removeChannelGroup: null,
  patchChannelGroup: (w, c) => w.patch(at('channelGroups', c.groupId), w.project.channelGroups[c.groupId], c.patch),
  setChannelEffect: (w, c) => w.occupant(c),
  patchChannelEffect: (w, c) => w.slot(c),
  setChannelEffectParam: (w, c) => w.slot(c),

  addPattern: null,
  removePattern: null,
  restorePattern: null,
  patchPattern: (w, c) => w.patch(at('patterns', c.patternId), w.project.patterns[c.patternId], c.patch),
  addNotes: (w, c) => w.notes(c),
  removeNotes: (w, c) => w.notes(c),
  restoreNotes: (w, c) => w.notes(c),
  patchNotes: (w, c) => {
    const notes = new Map(w.project.patterns[c.patternId]?.notes[c.channelId]?.map((n) => [n.id, n]));
    w.patches(at('patterns', c.patternId, 'notes', c.channelId), c.patches, (id) => notes.get(id));
  },

  addPlaylistTrack: null,
  removePlaylistTrack: null,
  restorePlaylistTrack: null,
  patchPlaylistTrack: (w, c) => w.patch(at('playlistTracks', c.trackId), w.project.playlistTracks[c.trackId], c.patch),
  addClips: null,
  removeClips: null,
  restoreClips: null,
  patchClips: (w, c) => w.patches(at('clips'), c.patches, (id) => w.project.clips[id]),
  addArrangement: null,
  removeArrangement: null,
  restoreArrangement: null,
  patchArrangement: (w, c) => w.patch(at('arrangements', c.arrangementId), w.project.arrangements[c.arrangementId], c.patch),
  setActiveArrangement: (w, c) => w.field('', w.project, 'activeArrangementId', c.arrangementId),
  setLayout: null,
  addLfos: null,
  removeLfos: null,
  restoreLfos: null,
  patchLfo: (w, c) => w.patch(at('lfos', c.lfoId), w.project.lfos[c.lfoId], c.patch),
  addSections: null,
  removeSections: null,
  restoreSections: null,
  patchSections: (w, c) => w.patches(at('sections'), c.patches, (id) => w.project.sections[id]),
  addMarker: null,
  removeMarker: null,
  patchMarker: (w, c) => w.patch(at('markers', c.markerId), w.project.markers[c.markerId], c.patch),

  patchMixerTrack: (w, c) => {
    if (Object.hasOwn(c.patch, 'routeTo')) w.cables();
    w.patch(at('mixer', c.trackIndex), w.project.mixer[c.trackIndex], c.patch);
  },
  setRoute: null,
  setSend: (w, c) => {
    const path = at('mixer', c.trackIndex, 'sends', c.target);
    const send = w.project.mixer[c.trackIndex]?.sends.find((s) => s.target === c.target);
    if (c.level !== null && !c.send) return w.field(path, send, 'level', c.level, { needs: CABLES });
    // Quitarlo o reponerlo entero.
    w.out.push({ path, kind: c.send ? 'set' : 'drop', movable: false });
    w.cables();
  },
  patchSend: (w, c) => {
    const send = w.project.mixer[c.trackIndex]?.sends.find((s) => s.target === c.target);
    w.patch(at('mixer', c.trackIndex, 'sends', c.target), send, c.patch);
  },
  setEffect: (w, c) => w.occupant(c),
  patchEffect: (w, c) => w.slot(c),
  setEffectParam: (w, c) => w.slot(c),
  setInputEffect: (w, c) => w.occupant(c),
  patchInputEffect: (w, c) => w.slot(c),
  setInputEffectParam: (w, c) => w.slot(c),
  moveEffect: (w, c) => w.move(c),
  moveEffectToInput: null,
  moveInputToEffect: null,

  addInputRoute: null,
  removeInputRoute: null,
  patchInputRoute: (w, c) => w.patch(at('inputRoutes', c.routeId), w.project.inputRoutes[c.routeId], c.patch),
  registerSample: null,
  unregisterSample: null,
  patchSample: (w, c) => w.patch(at('samples', c.sampleId), w.project.samples[c.sampleId], c.patch),
  setTranscript: (w, { sampleId, transcript }) =>
    w.field(at('transcripts'), w.project.transcripts, sampleId, transcript ?? undefined, {
      fails: transcript !== null && transcript.sampleId !== sampleId,
    }),
  setPrompterTrack: null,

  // Cambia también los Autotune que siguen la tonalidad.
  setProjectKey: null,
  setVocalTune: null,
  patchTunedNote: (w, c) => {
    // Lo que tiene que valer es la nota RESULTANTE: no puede acabar antes de empezar.
    const path = at('vocalTunes', c.clipId, 'notes', c.noteId);
    w.patch(path, w.project.vocalTunes?.[c.clipId]?.notes.find((n) => n.id === c.noteId), c.patch, path);
  },
  setPrintedTake: null,
  usePrintedTake: null,
};

/** Lo que escribe `cmd`, o null si no se sabe (y entonces no conmuta con nada). */
export function commandWrites(project: Project, cmd: Command): FieldWrite[] | null {
  const writes = new Writes(project);
  return writes.run(cmd) ? writes.out : null;
}

/** ¿Está en la tabla? De un lote no se sabe sin mirar sus hijos. Un tipo desconocido, no. */
export function setsValues(type: string): boolean {
  return Object.hasOwn(FIELDS, type) && FIELDS[type as keyof typeof FIELDS] !== null;
}

/** ¿`b` pone exactamente los mismos campos que `a`, y por tanto lo tapa entero? */
export function sameWrites(a: readonly FieldWrite[], b: readonly FieldWrite[]): boolean {
  return a.length === b.length && a.every((w, i) => w.kind === 'set' && b[i]!.kind === 'set' && w.path === b[i]!.path);
}

/**
 * Lo que `cmd` echó en falta al aplicarse: los campos que creó, y el sitio de los
 * que no llegó a escribir porque no estaba. Lo dice su inverso (null = no se pudo
 * aplicar). Si en el orden de la sala alguien toca eso ANTES, ya no vale lo que hizo.
 */
export function missedPlaces(project: Project, cmd: Command, inverse: Command | null): string[] {
  const before = new WriteIndex();
  before.add((inverse && commandWrites(project, inverse)) ?? []);
  return (commandWrites(project, cmd) ?? []).flatMap(({ path, kind }) => {
    if (kind === 'edit') return inverse ? [] : [path];
    const was = before.look(path);
    if (kind === 'none' || was === 'set' || was === 'edit') return [];
    return [before.look(path, true) === 'drop' ? path : path.slice(0, path.lastIndexOf(SEP))];
  });
}

/**
 * `cmd` sin los campos de `gone`, o null si no queda nada. Es lo que hay que
 * aplicar de un comando que llega tarde cuando parte de lo suyo ya la tapó algo
 * posterior.
 */
export function withoutWrites(project: Project, cmd: Command, gone: ReadonlySet<string>): Command | null {
  if (cmd.type === 'batch') {
    const commands = cmd.commands.flatMap((sub) => withoutWrites(project, sub, gone) ?? []);
    return commands.length === 0 ? null : { ...cmd, commands };
  }
  const writes = commandWrites(project, cmd) ?? [];
  const keep = writes.map((w) => !gone.has(w.path));
  if (!keep.includes(false)) return cmd;
  if (!keep.includes(true)) return null;
  // Más de un campo solo lo escriben los parches, y en el orden de sus claves.
  let i = 0;
  const thin = (values: object): object => Object.fromEntries(Object.entries(values).filter(() => keep[i++]));
  if ('patches' in cmd) {
    const patches = cmd.patches.map(({ id, ...values }) => ({ id, ...thin(values) }));
    return { ...cmd, patches: patches.filter((p) => Object.keys(p).length > 1) } as Command;
  }
  return { ...cmd, patch: thin((cmd as { patch: object }).patch) } as Command;
}

/** Lo que ya se escribió, para preguntar por un campo: ¿alguien tocó ese, o lo que lo contiene? */
export class WriteIndex {
  private readonly last = new Map<string, Exclude<FieldWrite['kind'], 'none'> | 'inside'>();

  add(writes: readonly FieldWrite[]): void {
    for (const { path, kind } of writes) {
      if (kind === 'none') continue;
      // Ni lo que venga después tapa un `edit`.
      if (this.last.get(path) !== 'edit') this.last.set(path, kind);
      for (let cut = path.lastIndexOf(SEP); cut > 0; cut = path.lastIndexOf(SEP, cut - 1)) {
        const up = path.slice(0, cut);
        if (!this.last.has(up)) this.last.set(up, 'inside');
      }
    }
  }

  /** Apunta sitios enteros: quien toque algo de ahí, lo toca. */
  addPlaces(paths: readonly string[]): void {
    this.add(paths.map((path) => ({ path, kind: 'edit', movable: false })));
  }

  /**
   * Qué le hizo el último que lo tocó, a ese campo o a algo que lo contiene (salvo
   * que se pregunte solo por él). `inside` = solo se tocó algo de dentro. null = nadie.
   */
  look(path: string, only = false): Exclude<FieldWrite['kind'], 'none'> | 'inside' | null {
    const own = this.last.get(path) ?? null;
    if (only || (own !== null && own !== 'inside')) return own;
    for (let cut = path.lastIndexOf(SEP); cut > 0; cut = path.lastIndexOf(SEP, cut - 1)) {
      const up = this.last.get(path.slice(0, cut));
      if (up !== undefined && up !== 'inside') return up;
    }
    return own;
  }
}
