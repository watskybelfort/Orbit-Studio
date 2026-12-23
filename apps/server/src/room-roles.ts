/**
 * Los roles de una sala, decididos por el SERVIDOR.
 *
 * El rol era autodeclarado: el cliente decía el suyo en su presencia y lo
 * sellaba en cada entrada del log. Servía para repartir trabajo entre gente
 * que se conoce, no para impedir nada — cambiar un campo bastaba para
 * "ascender". Aquí vive la parte que sí decide:
 *
 * - quién es productor (el primero que entra; si se va, hereda el siguiente
 *   más antiguo, para que la sala no se quede sin nadie que reparta);
 * - qué rol tiene cada conexión y quién puede cambiárselo a otro;
 * - y si una entrada del log la puede firmar quien la firma.
 *
 * Es un módulo puro sobre identificadores: ni sockets ni Yjs, para poder
 * probarlo entero sin levantar nada.
 */

import { checkRole, trackDeletionTargets, type CollabRole } from '@orbit/collab';
import { assertNoReservedIds, commandProblem, tr, type Command, type Id } from '@orbit/core';

/** Rol de quien entra en una sala que ya tiene productor. */
export const JOIN_ROLE: CollabRole = 'invitado';

/** Identificador interno de una conexión (el orden de llegada). */
export type ConnKey = number;

export interface RoleAssignment {
  /** Rol que le toca. */
  role: CollabRole;
  /** true si es el productor por ser el primero (o por herencia). */
  host: boolean;
}

/**
 * Roles de una sala. Guarda el orden de llegada porque de ahí sale quién
 * hereda el mando cuando el productor se va.
 */
export class RoomRoles {
  private readonly roles = new Map<ConnKey, CollabRole>();
  /** Orden de llegada (el primero de la lista es el más antiguo). */
  private readonly order: ConnKey[] = [];

  /** Entra una conexión: productor si no hay ninguno, invitado si ya lo hay. */
  join(key: ConnKey): RoleAssignment {
    if (this.roles.has(key)) {
      return { role: this.roles.get(key)!, host: this.roles.get(key) === 'productor' };
    }
    const hasProducer = [...this.roles.values()].includes('productor');
    const role: CollabRole = hasProducer ? JOIN_ROLE : 'productor';
    this.roles.set(key, role);
    this.order.push(key);
    return { role, host: role === 'productor' };
  }

  /**
   * Vuelve una conexión que ya tenía sesión. Si la sala se quedó sin
   * productor, la recupera; si ya hay otro, un productor que vuelve entra como
   * invitado (no se le quita el mando a quien está dentro). Un rol guardado de
   * invitado/oyente se respeta.
   */
  rejoin(key: ConnKey, preferred: CollabRole): RoleAssignment {
    if (this.roles.has(key)) return this.join(key);
    const hasProducer = [...this.roles.values()].includes('productor');
    const role: CollabRole = !hasProducer
      ? 'productor'
      : preferred === 'productor'
        ? JOIN_ROLE
        : preferred;
    this.roles.set(key, role);
    this.order.push(key);
    return { role, host: role === 'productor' };
  }

  /**
   * Se va una conexión. Si era la única productora y queda gente, el mando
   * pasa a la más antigua: una sala sin productor no se puede administrar (y
   * nadie podría volver a repartir roles).
   */
  leave(key: ConnKey): { promoted: ConnKey | null } {
    const wasProducer = this.roles.get(key) === 'productor';
    this.roles.delete(key);
    const at = this.order.indexOf(key);
    if (at >= 0) this.order.splice(at, 1);
    if (!wasProducer) return { promoted: null };
    if ([...this.roles.values()].includes('productor')) return { promoted: null };
    const heir = this.order[0];
    if (heir === undefined) return { promoted: null };
    this.roles.set(heir, 'productor');
    return { promoted: heir };
  }

  get(key: ConnKey): CollabRole | undefined {
    return this.roles.get(key);
  }

  /** Rol con el que se juzga a un desconocido: el más restringido que edita. */
  roleOf(key: ConnKey | undefined): CollabRole {
    if (key === undefined) return JOIN_ROLE;
    return this.roles.get(key) ?? JOIN_ROLE;
  }

  isProducer(key: ConnKey): boolean {
    return this.roles.get(key) === 'productor';
  }

  /**
   * Un productor cambia el rol de otro. Devuelve false si quien lo pide no es
   * productor, si el destino no existe, o si sería el último productor
   * degradándose a sí mismo (la sala se quedaría sin quien reparta).
   */
  setRole(by: ConnKey, target: ConnKey, role: CollabRole): boolean {
    if (!this.isProducer(by)) return false;
    if (!this.roles.has(target)) return false;
    if (this.roles.get(target) === role) return false;
    if (
      role !== 'productor' &&
      this.roles.get(target) === 'productor' &&
      [...this.roles.values()].filter((r) => r === 'productor').length === 1
    ) {
      return false;
    }
    this.roles.set(target, role);
    return true;
  }

  /** Tabla completa (para el mensaje que ve todo el mundo). */
  entries(): [ConnKey, CollabRole][] {
    return this.order
      .filter((key) => this.roles.has(key))
      .map((key) => [key, this.roles.get(key)!] as [ConnKey, CollabRole]);
  }

  get size(): number {
    return this.roles.size;
  }
}

/**
 * Tope de bytes (JSON) de UNA entrada del log. Antes el único tope era el
 * `maxPayload` del socket (192 MB) y un `setMeta` con un título de 8 MB entraba,
 * se repartía y se guardaba (auditoría 2026-12-17, 01-H4). 4 MB deja sitio a lo
 * legítimo más gordo —una letra entera en `setTranscript`, un `addNotes` de
 * decenas de miles de notas al importar un MIDI— y corta lo desmesurado.
 */
export const MAX_ENTRY_BYTES = 4 * 1024 * 1024;

/** Topes de los textos de `setMeta` (título, autor, comentarios y género). */
export const MAX_META_TITLE = 500;
export const MAX_META_AUTHOR = 500;
export const MAX_META_COMMENTS = 100_000;
export const MAX_META_GENRE = 40;

/** Tope de los campos de texto sueltos de una entrada (`user`, `origin`, `mergeKey`). */
const MAX_ENTRY_FIELD = 200;

/** Motivo por el que una entrada es demasiado grande, o null. */
export function entrySizeProblem(entry: RawLogEntry): string | null {
  const raw = entry as Record<string, unknown>;
  for (const campo of ['user', 'origin', 'mergeKey']) {
    const v = raw[campo];
    if (typeof v === 'string' && v.length > MAX_ENTRY_FIELD) {
      return tr(`El campo «${campo}» de la entrada es demasiado largo.`, `The entry's “${campo}” field is too long.`);
    }
  }
  const cmd = entry.cmd as { type?: unknown; patch?: unknown };
  if (cmd.type === 'setMeta' && typeof cmd.patch === 'object' && cmd.patch !== null) {
    const patch = cmd.patch as Record<string, unknown>;
    const topes: [string, number][] = [
      ['title', MAX_META_TITLE],
      ['author', MAX_META_AUTHOR],
      ['comments', MAX_META_COMMENTS],
      ['genre', MAX_META_GENRE],
    ];
    for (const [campo, tope] of topes) {
      const v = patch[campo];
      if (typeof v === 'string' && v.length > tope) {
        return tr(
          `Texto de «${campo}» demasiado largo (máximo ${tope} caracteres).`,
          `“${campo}” text too long (at most ${tope} characters).`,
        );
      }
    }
  }
  let bytes: number;
  try {
    bytes = Buffer.byteLength(JSON.stringify(entry));
  } catch {
    return tr('Entrada que no se puede serializar.', "Entry that can't be serialized.");
  }
  if (bytes > MAX_ENTRY_BYTES) {
    const kb = Math.round(bytes / 1024);
    const mb = MAX_ENTRY_BYTES / 1024 / 1024;
    return tr(`Entrada demasiado grande (${kb} KB; máximo ${mb} MB).`, `Entry too large (${kb} KB; at most ${mb} MB).`);
  }
  return null;
}

/** Entrada del log tal y como la ve el servidor (no confía en su forma). */
export interface RawLogEntry {
  cmd?: unknown;
  client?: unknown;
  seq?: unknown;
  user?: unknown;
  role?: unknown;
  own?: unknown;
  mergeKey?: unknown;
}

export interface EntryVerdict {
  allowed: boolean;
  reason?: string;
}

/**
 * ¿Puede esta entrada estar en el log, con el rol que el SERVIDOR le da a su
 * emisor? Una entrada sin comando reconocible se rechaza igual: el log es el
 * proyecto, y ahí no entra lo que no se entiende.
 *
 * `ownCreation` lo calcula el SERVIDOR (¿los ids que borra los creó ese mismo
 * socket?), NO se lee de `entry.own`: ese campo lo escribe el cliente y creerlo
 * dejaba a un invitado borrar cualquier pista/patrón con solo poner `own:true`.
 */
export function checkEntry(entry: RawLogEntry, role: CollabRole, ownCreation: boolean): EntryVerdict {
  const cmd = entry.cmd;
  if (typeof cmd !== 'object' || cmd === null || typeof (cmd as Command).type !== 'string') {
    return { allowed: false, reason: tr('Entrada sin comando válido.', 'Entry without a valid command.') };
  }
  const tamano = entrySizeProblem(entry);
  if (tamano !== null) return { allowed: false, reason: tamano };
  // La FORMA primero: un tipo de comando inexistente o un `commands: null`
  // llegaban al switch y devolvían `undefined` —quien espera un inverso se come
  // un `undefined` sin saber de dónde— o reventaban al reproducir el lote, desde
  // el SOCKET y sin red detrás. Con el motivo en la respuesta y sin tocar el
  // log (BUG 018).
  //
  // Y con una barrera más: si el validador REVienta (un hueco suyo, no del
  // comando), la entrada se rechaza igual, con el motivo. Antes la excepción se
  // subía al manejador del mensaje, que la cazaba y ya está: la entrada quedaba
  // APLICADA en el doc, repartida a todos y guardada en el .bin, sin `denied`
  // para nadie (medido con `{kind:'toString'}` en un `addLfos`: log 4→7 y
  // `denied` vacío). Un validador que no puede opinar no es permiso para entrar.
  let problema: string | null;
  try {
    problema = commandProblem(cmd);
  } catch (error) {
    return {
      allowed: false,
      reason: tr(
        `Comando que no se puede juzgar: ${(error as Error).message}`,
        `Command that can't be judged: ${(error as Error).message}`,
      ),
    };
  }
  if (problema !== null) {
    return { allowed: false, reason: tr(`Comando inválido: ${problema}`, `Invalid command: ${problema}`) };
  }
  // Un id RESERVADO no puede entrar en el log. El bus de core ya lo rechaza al
  // aplicar, pero aquí importa otra cosa: la entrada se reparte a TODOS los
  // peers y se registra, así que si el servidor la aceptara y el bus la
  // rechazara en unos y no en otros, la sala divergiría —y el log guardaría
  // justo el comando que todos van a rechazar—. Se decide antes de escribir.
  try {
    assertNoReservedIds(cmd, (cmd as Command).type);
  } catch (error) {
    return { allowed: false, reason: (error as Error).message };
  }
  return checkRole(role, cmd as Command, { ownCreation });
}

/**
 * Comando con `type` string Y con la FORMA que el bus puede aplicar, o `null`.
 *
 * El filtro de forma no es una segunda barrera, es la primera: el servidor usa
 * esto para saber qué borra o crea una entrada ANTES de juzgarla, así que un
 * `batch` con `commands: [null]` o un `addChannel` con `channel: null` llegaban
 * al recorrido y reventaban al leer `cmd.type`. Aquí se cortan; el motivo lo da
 * `checkEntry` cuando la entrada se retira del log.
 */
export function entryCommand(entry: RawLogEntry): Command | null {
  const cmd = entry.cmd;
  if (typeof cmd !== 'object' || cmd === null || typeof (cmd as Command).type !== 'string') {
    return null;
  }
  try {
    if (commandProblem(cmd) !== null) return null;
  } catch {
    // Misma razón que en `checkEntry`: si el validador no puede opinar, el comando
    // no entra (y así tampoco se recorre para decidir qué borra).
    return null;
  }
  return cmd as Command;
}

/**
 * Los subcomandos de un lote, o una lista VACÍA si `commands` no es una lista.
 *
 * Un lote llega por el socket, y estos walked se ejecutan ANTES de que el
 * validador de forma juzgue la entrada (el servidor necesita saber qué borra el
 * comando para decidir `ownCreation`). Si aquí se hiciera `.flatMap` a ciegas, un
 * `commands: null` reventaba la excepción DENTRO del manejador de Yjs y el
 * comando se quedaba en el log: justo lo que la tarjeta dice que pasaba. Con
 * esto, la excepción la lanza el validador, con nombre y sin tocar la sala.
 */
function batchDe(cmd: Command): Command[] {
  // El `as` es porque `Array.isArray` no estrecha el union de `Command`, y aquí la
  // pregunta es justo si lo que trae es una lista: no se puede dar por supuesto
  // viniendo de la red.
  const subs = (cmd as { commands?: unknown }).commands;
  return Array.isArray(subs) ? (subs as Command[]) : [];
}

/** Ids de pista/patrón que borra un comando (recursivo en batches). */
export function collectTrackDeletions(cmd: Command): Id[] {
  if (cmd.type === 'batch') return batchDe(cmd).flatMap(collectTrackDeletions);
  return trackDeletionTargets(cmd);
}

/**
 * Ids de entidades que CREA un comando (add/restore de canal/patrón/pista/
 * arrangement), recursivo en batches. El servidor apunta cada uno bajo el socket
 * que lo creó, para poder juzgar luego si un borrado con `own` es legítimo.
 */
export function collectCreations(cmd: Command): Id[] {
  switch (cmd.type) {
    case 'addChannel':
    case 'restoreChannel':
      return [cmd.channel.id];
    case 'addPattern':
    case 'restorePattern':
      return [cmd.pattern.id];
    case 'addPlaylistTrack':
    case 'restorePlaylistTrack':
      return [cmd.track.id];
    case 'addArrangement':
    case 'restoreArrangement':
      return [cmd.arrangement.id];
    case 'batch':
      return batchDe(cmd).flatMap(collectCreations);
    default:
      return [];
  }
}

/** De menos a más restringido. Sirve para quedarse con el peor de dos roles. */
const ROLE_RANK: Record<CollabRole, number> = { productor: 0, invitado: 1, oyente: 2 };

/**
 * El más restringido de dos roles.
 *
 * Hace falta cuando una entrada llega por un socket pero dice venir de otro
 * cliente. Eso pasa de verdad —Yjs reenvía lo que a uno le llegó— y también es
 * la forma obvia de intentar colarse: un invitado firma su comando con el
 * clientID del productor. Quedarse con el peor de los dos roles cierra el
 * engaño sin tener que prohibir el reenvío.
 */
export function strictestRole(a: CollabRole, b: CollabRole): CollabRole {
  return ROLE_RANK[a] >= ROLE_RANK[b] ? a : b;
}
