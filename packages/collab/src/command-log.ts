/**
 * Replicación por log de comandos sobre Yjs (docs/COLLAB.md).
 *
 * El doc contiene:
 * - Y.Array 'commands': log append-only de entradas {cmd, origin, user, client, seq}.
 * - Y.Map 'meta': {snapshot: JSON del proyecto base, snapshotSeq: nº de
 *   comandos ya absorbidos por el snapshot}.
 *
 * Cada cliente anexa sus comandos locales (origin 'local' | 'claude') al log
 * dentro de una transacción con origen propio, y aplica los remotos con
 * `store.dispatch(cmd, {origin: 'remote:<user>'})`. La idempotencia la da un
 * guard por (clientID, seq). Como los comandos de core son deterministas y el
 * log Yjs tiene orden total, todos los clientes convergen: si un merge inserta
 * entradas ANTES de algo ya aplicado (edición concurrente), se re-deriva el
 * estado completo desde snapshot + log para respetar ese orden total —salvo que
 * lo cruzado conmute (dos perillas distintas), que se aplica sin más: ver
 * `crossed` y commute.ts—.
 *
 * Compactación: cuando el log supera el umbral, el host (clientID más bajo
 * presente) escribe snapshot = serializeProjectCompact(proyecto), suma las entradas
 * absorbidas a snapshotSeq y recorta el log en la misma transacción.
 */

import * as Y from 'yjs';
import {
  applyCommand,
  COMMANDS_VERSION,
  commandProblem,
  commandWrites,
  forVersion,
  missedPlaces,
  sameWrites,
  tr,
  parseProject,
  roomRefusal,
  serializeProjectCompact,
  type Command,
  type FieldWrite,
  type Id,
  type Project,
  type ProjectStore,
} from '@orbit/core';
import {
  checkRole,
  isCollabRole,
  masterHasAutotune,
  trackDeletionTargets,
  DEFAULT_ROLE,
  type CollabRole,
  type RoleContext,
} from './roles';
import { LateCommands } from './commute';

/**
 * Contexto con el que se juzga una entrada del log: `own` viaja sellado en la
 * entrada; si el master tiene Autotune se mira en el proyecto sobre el que se
 * aplica (el que se está reconstruyendo en un replay, o el vivo).
 */
function roleContext(entry: { own?: boolean }, project: Project): RoleContext {
  return { ownCreation: entry.own === true, masterHasAutotune: masterHasAutotune(project) };
}

/** Identidad visible de un colaborador. */
export interface CollabUser {
  name: string;
  color: string;
}

/** Entrada del log de comandos replicado. */
export interface LogEntry {
  /** Comando serializable de core. */
  cmd: Command;
  /** Origen original en el cliente emisor ('local' | 'claude'). */
  origin: string;
  /** Nombre visible del usuario emisor (para 'remote:<user>' y el historial). */
  user: string;
  /** clientID Yjs del emisor — junto a `seq` identifica la entrada. */
  client: number;
  /** Contador monótono por cliente. */
  seq: number;
  /** Rol del emisor al emitir (lo validan TODOS los clientes por igual). */
  role?: CollabRole;
  /** El emisor borra algo que él mismo creó en esta sesión (ver roles.ts). */
  own?: boolean;
  /**
   * `mergeKey` del dispatch original (ráfaga de una perilla). El receptor lo usa
   * para fundir la ráfaga en su historial igual que el emisor (01-H2). Solo
   * afecta al historial, nunca al proyecto: un valor raro se ignora.
   */
  mergeKey?: string;
}

/** Tope de longitud de un `mergeKey` que viene de la red. */
const MAX_MERGE_KEY = 200;

/** El `mergeKey` de una entrada si es usable, o undefined. */
function remoteMergeKey(entry: LogEntry): string | undefined {
  const key = entry.mergeKey;
  return typeof key === 'string' && key.length > 0 && key.length <= MAX_MERGE_KEY ? key : undefined;
}

/** Aviso de comando rechazado por permisos (para que la UI lo enseñe). */
export interface DeniedInfo {
  cmd: Command;
  role: CollabRole;
  reason: string;
  /** Nombre del emisor: uno mismo si `local`, o el colaborador remoto. */
  user: string;
  /** ¿Lo rechazamos nuestro (true) o veníamos de la red (false)? */
  local: boolean;
}

export interface CommandLogOptions {
  /** Nº de entradas a partir del cual el host compacta (por defecto 2000). */
  compactThreshold?: number;
  /**
   * ¿Es este cliente el host? Solo el host compacta. Con awareness es "el
   * clientID más bajo presente" (lo pasa CollabSession); sin red (un solo
   * cliente o tests) el valor por defecto `true` es el correcto.
   */
  isHost?: () => boolean;
  /**
   * Rol de ESTE cliente en la sala. Es una función para que cambiarlo en
   * caliente (el productor te asciende) no obligue a rehacer el binding.
   */
  getRole?: () => CollabRole;
  /**
   * Con qué versión de comandos se habla en la sala: la más baja de quienes están
   * (ver `command-version.ts` de core). Por defecto, la nuestra.
   */
  getRoomVersion?: () => number;
  /** Se llama cuando un comando se rechaza por permisos (no rompe la sesión). */
  onDenied?: (info: DeniedInfo) => void;
  /**
   * El proyecto se ha SUSTITUIDO entero (unirse a la sala o re-derivar tras un
   * merge cruzado). Quien escucha esto tiene que rehidratar todo lo que no vive
   * en el proyecto serializado — sobre todo los BYTES de los samples: tras un
   * replaceProject el modelo está lleno de referencias y el kernel, vacío.
   */
  onProjectReplaced?: () => void;
  /**
   * Cambios NUESTROS que la sala no ha podido aplicar: en su orden, otra persona
   * había borrado antes algo de lo que nombraban, y un lote entra entero o no
   * entra. Aquí se habían visto hechos y han desaparecido, así que hay que
   * decírselo a quien los hizo. Una vez por cambio, y juntos los que caen a la vez.
   */
  onLost?: (commands: Command[]) => void;
  /**
   * Un arrastre manda al log como mucho una entrada cada tantos ms, más la
   * última (por defecto `COALESCE_MS`; 0 = todas).
   */
  coalesceMs?: number;
}

/**
 * Ritmo al que un arrastre de perilla viaja por la sala. El arrastre emite un
 * comando por fotograma y cada uno era una entrada: 10 s de perilla, 610
 * entradas, y a las 2 000 el proyecto entero vuelve a viajar a todos en una
 * compactación (auditoría 2026-12-17, 01-H3). El motor de cada peer agrupa sus
 * cambios cada 40 ms, así que más de 20 por segundo no se oyen.
 */
export const COALESCE_MS = 50;

/** Escritura local ya aplicada que aún no está en el log (ver `append`). */
interface HeldWrite {
  cmd: Command;
  origin: string;
  mergeKey: string;
  role: CollabRole;
}

/** Umbral de compactación por defecto. */
export const DEFAULT_COMPACT_THRESHOLD = 2000;

/** Clave de idempotencia de una entrada. */
function entryKey(client: number, seq: number): string {
  return `${client}:${seq}`;
}

/**
 * Aplica el log entero a un proyecto, en orden, con la MISMA regla de idempotencia
 * que `process`: la PRIMERA aparición de una clave gana y las siguientes se saltan.
 *
 * Sin esto, entrar tarde y re-derivar divergían de los clientes que ya estaban:
 * `process` se saltaba la segunda entrada con una clave repetida (150) y quien
 * entraba después se la aplicaba igual (160), así que la misma sala tenía dos
 * proyectos distintos según cuándo se entra, y guardar o exportar dependía del
 * cliente (medido en la tarjeta 015). Con la regla repetida aquí, todas las
 * pasadas del log —unirse, re-derivar y procesar— coinciden.
 */
export function applyLogAlProyecto(
  project: Project,
  entries: LogEntry[],
  isAllowed: (entry: LogEntry) => boolean,
  safeApply: (project: Project, cmd: Command, key: string) => void,
): Set<string> {
  const claves = new Set<string>();
  for (const entry of entries) {
    const clave = entryKey(entry.client, entry.seq);
    if (claves.has(clave)) continue;
    claves.add(clave);
    if (isAllowed(entry)) safeApply(project, structuredClone(entry.cmd), clave);
  }
  return claves;
}

/**
 * Ids de pistas/patrones que borra un comando, entrando también en los lotes.
 *
 * El log de una sala se reproduce entero al entrar, y sus entradas las escribió
 * la red: `commands` puede no ser una lista. Un `.flatMap` a ciegas aquí reventaba
 * la excepción EN MEDIO DE LA REPRODUCCIÓN y el resto del log se quedaba sin
 * aplicar —la sala se quedaba a medias y sin avisar—. Con la lista vacía, lo que
 * no se puede recorrer no borra nada y el comando se juzga por su forma después.
 */
function collectTrackDeletions(cmd: Command): Id[] {
  if (cmd.type === 'batch') {
    const subs = Array.isArray(cmd.commands) ? cmd.commands : [];
    return subs.flatMap((sub) => collectTrackDeletions(sub));
  }
  return trackDeletionTargets(cmd);
}

/** ¿Solo quita cosas? Si otro las quitó antes, ha quedado como se quería. */
function onlyRemoves(cmd: Command): boolean {
  return cmd.type === 'batch' ? cmd.commands.every(onlyRemoves) : cmd.type.startsWith('remove');
}

/**
 * ¿Se aplica esta entrada? Se decide igual en todas partes (rol y `own` viajan
 * sellados en ella), así que lo que se rechaza se rechaza en toda la sala.
 *
 * El filtro de FORMA va antes que el de rol a propósito: `checkRole` recorre el
 * lote (`for (const sub of cmd.commands)`) y el registro de dueños lee
 * `cmd.channel.id`, así que una entrada con `commands: [null]` o `channel: null`
 * —que escribe la red— reventaba ahí dentro. Y con la misma barrera que el
 * servidor: un validador que revienta no es permiso para aplicarla.
 */
function logEntryAllowed(entry: LogEntry, project: Project): boolean {
  try {
    if (commandProblem(entry.cmd) !== null) return false;
  } catch (err) {
    console.warn('[collab] comando que no se puede juzgar, se descarta:', err);
    return false;
  }
  const role = isCollabRole(entry.role) ? entry.role : DEFAULT_ROLE;
  return checkRole(role, entry.cmd, roleContext(entry, project)).allowed;
}

/** `snapshotSeq` de un `meta`, sin lo que se sumó para obligar a releer la base (`compactForOlder`). */
function readSnapshotSeq(meta: Y.Map<string | number>): number {
  const read = (key: string) => {
    const value = Number(meta.get(key) ?? 0);
    return Number.isFinite(value) ? value : 0;
  };
  return read('snapshotSeq') - read('snapshotForced');
}

/**
 * Mete el log entero en la base de la sala, para quien no entiende lo que hay en él.
 * La v3.24 se salta los comandos que no conoce y se quedaría con otro proyecto; la
 * base sí la abre. Lo hace el servidor, dentro de su propia transacción.
 *
 * `snapshotSeq` sube uno de más a propósito: una v3.24 que ya se había saltado algo
 * ve que las cuentas no le salen y relee la base, que es lo que hace falta. Los
 * demás saben que ese uno no cuenta (`snapshotForced`) y conservan su Deshacer.
 * false = la base no se puede leer, y no se ha tocado nada.
 */
export function compactForOlder(doc: Y.Doc, origin: unknown): boolean {
  const log = doc.getArray<LogEntry>('commands');
  const meta = doc.getMap<string | number>('meta');
  const snapshot = meta.get('snapshot');
  if (typeof snapshot !== 'string') return false;
  let project: Project;
  try {
    project = parseProject(snapshot);
  } catch {
    return false;
  }
  const entries = log.toArray();
  applyLogAlProyecto(project, entries, (entry) => logEntryAllowed(entry, project), (p, cmd) => {
    try {
      applyCommand(p, cmd);
    } catch {
      // Determinista: si aquí no aplica, no aplica en ningún cliente.
    }
  });
  const raw = Number(meta.get('snapshotSeq') ?? 0);
  const forced = Number(meta.get('snapshotForced') ?? 0);
  doc.transact(() => {
    meta.set('snapshot', serializeProjectCompact(project));
    meta.set('snapshotSeq', raw + entries.length + 1);
    meta.set('snapshotForced', forced + 1);
    log.delete(0, entries.length);
  }, origin);
  return true;
}

/**
 * Enlaza un ProjectStore con el log de comandos de un Y.Doc. Es la pieza que
 * CollabSession usa por dentro; no sabe nada de WebSockets, así que se puede
 * testear conectando dos Y.Doc a mano.
 */
export class CommandLogBinding {
  private readonly store: ProjectStore;
  private readonly doc: Y.Doc;
  private readonly user: CollabUser;
  private readonly log: Y.Array<LogEntry>;
  private readonly meta: Y.Map<string | number>;
  private readonly compactThreshold: number;
  private readonly isHost: () => boolean;
  private readonly getRole: () => CollabRole;
  private readonly getRoomVersion: () => number;
  private readonly onDenied: ((info: DeniedInfo) => void) | undefined;
  private readonly onProjectReplaced: (() => void) | undefined;
  private readonly onLost: ((commands: Command[]) => void) | undefined;

  /** Entradas ya aplicadas a (u originadas por) nuestro store. */
  private applied = new Set<string>();
  /**
   * De las aplicadas, las que echaron algo en falta: lo crearon, o no pudieron
   * escribirlo porque otro lo había quitado. Con lo que llegue tarde harían otra cosa.
   */
  private missed = new Map<string, string[]>();
  /** Lo nuestro que no se pudo aplicar: lo ya avisado, y lo que falta por avisar. */
  private lostKeys = new Set<string>();
  private lost: Command[] = [];
  /** Último `snapshotSeq` visto: distingue compactar de retirar una entrada. */
  private lastSnapshotSeq = 0;
  /** Ids de pistas/patrones creados por NOSOTROS en esta sesión (ver roles.ts). */
  private ownCreations = new Set<Id>();
  /** Estamos revirtiendo un comando denegado: no re-anexar el inverso. */
  private reverting = false;
  /** Contador propio para numerar entradas. */
  private seq = 0;
  private unsubscribeCommands: (() => void) | null = null;
  private observer:
    | ((event: Y.YArrayEvent<LogEntry>, transaction: Y.Transaction) => void)
    | null = null;
  private started = false;
  private readonly coalesceMs: number;
  /** Lo último de un arrastre, esperando su turno para entrar en el log. */
  private held: HeldWrite | null = null;
  private heldTimer: ReturnType<typeof setTimeout> | null = null;
  /** El arrastre en curso: qué escribe y cuándo mandó su última entrada. */
  private burst: { mergeKey: string; origin: string; writes: FieldWrite[]; at: number } | null = null;

  constructor(
    store: ProjectStore,
    doc: Y.Doc,
    user: CollabUser,
    opts: CommandLogOptions = {},
  ) {
    this.store = store;
    this.doc = doc;
    this.user = user;
    this.log = doc.getArray<LogEntry>('commands');
    this.meta = doc.getMap<string | number>('meta');
    this.compactThreshold = opts.compactThreshold ?? DEFAULT_COMPACT_THRESHOLD;
    this.isHost = opts.isHost ?? (() => true);
    this.getRole = opts.getRole ?? (() => DEFAULT_ROLE);
    this.getRoomVersion = opts.getRoomVersion ?? (() => COMMANDS_VERSION);
    this.onDenied = opts.onDenied;
    this.onProjectReplaced = opts.onProjectReplaced;
    this.onLost = opts.onLost;
    this.coalesceMs = opts.coalesceMs ?? COALESCE_MS;
  }

  /**
   * Arranca el binding. Si el doc ya tiene snapshot (room existente), carga
   * snapshot + log en el store (unirse = recibir el proyecto completo); si el
   * doc está vacío, publica el proyecto local como snapshot base (crear room).
   */
  start(): void {
    if (this.started) return;
    this.started = true;

    const snapshot = this.meta.get('snapshot');
    if (typeof snapshot === 'string') {
      this.join(snapshot);
    } else {
      this.bootstrap();
    }

    // Entradas remotas nuevas → aplicar (las transacciones propias se saltan).
    this.observer = (event, transaction) => {
      if (transaction.origin === this) return;
      if (this.processAppend(event)) return;
      // Lo que esté esperando ya está aplicado aquí: entra en el log antes de
      // la pasada completa, o una re-derivación se lo llevaría por delante.
      this.flushHeld();
      this.process();
    };
    this.log.observe(this.observer);

    // Comandos locales (o de Claude) → anexar al log. Los que aplicamos
    // nosotros desde el log llegan con origin 'remote:*' y no se re-anexan.
    this.unsubscribeCommands = this.store.subscribeCommands((cmd, origin, _label, mergeKey, inverse) => {
      if (origin.startsWith('remote:')) return;
      // El inverso de un comando denegado que estamos revirtiendo: ni al log.
      if (this.reverting) return;
      const version = this.getRoomVersion();
      const refusal = roomRefusal(cmd, version);
      if (refusal !== null) {
        this.revertLocal(cmd, origin, this.getRole(), refusal);
        return;
      }
      const sent = forVersion(cmd, inverse, this.store.project, version);
      if (sent) this.append(sent.cmd, sent.inverse, origin, mergeKey, cmd);
    });

    // Por si el doc traía entradas pendientes fuera del caso estándar.
    this.process();
  }

  /** Suelta observers y suscripciones. No toca el doc ni el store. */
  destroy(): void {
    this.flushHeld();
    this.unsubscribeCommands?.();
    this.unsubscribeCommands = null;
    if (this.observer) {
      this.log.unobserve(this.observer);
      this.observer = null;
    }
    this.started = false;
  }

  // ── Unirse / crear ─────────────────────────────────────────────────────────

  /**
   * `parseProject` sin morir por la base de la sala. Un snapshot que no parsea
   * (un cliente modificado, un .bin tocado a mano) no puede dejar la sala
   * inentrable ni tumbar una re-derivación: se avisa, se sigue SIN base y el
   * log se aplica encima del proyecto que ya se tenía.
   */
  private parseSnapshot(snapshotJson: string): Project | null {
    try {
      return parseProject(snapshotJson);
    } catch (err) {
      console.warn('[collab] el snapshot de la sala no parsea; se sigue sin base:', err);
      return null;
    }
  }

  /** Carga snapshot + log en el store (sustituye el proyecto local). */
  private join(snapshotJson: string): void {
    const project = this.parseSnapshot(snapshotJson);
    // La base que tenemos es la de ESTE snapshot: lo que absorba la próxima
    // compactación se cuenta desde aquí (ver `process`).
    this.lastSnapshotSeq = this.currentSnapshotSeq();
    if (!project) return;
    // Con la regla de idempotencia de `applyLogAlProyecto`: la primera entrada de
    // cada clave gana (BUG 015). Antes se aplicaban todas, y quien entraba tarde
    // acababa con un proyecto distinto del que tenían los que ya estaban dentro.
    this.applied = this.applyLog(project, this.log.toArray());
    this.store.replaceProject(project);
    this.notifyProjectReplaced();
  }

  /** Publica el proyecto local como base del room. */
  private bootstrap(): void {
    this.doc.transact(() => {
      this.meta.set('snapshot', serializeProjectCompact(this.store.project));
      this.meta.set('snapshotSeq', 0);
    }, this);
  }

  // ── Local → log ────────────────────────────────────────────────────────────

  /** `done` es lo que se hizo aquí, si a la sala se le dice de otra forma (`forVersion`). */
  private append(cmd: Command, inverse: Command, origin: string, mergeKey?: string, done = cmd): void {
    const role = this.getRole();
    const own = this.deletesOnlyOwnTracks(cmd);
    const verdict = checkRole(role, cmd, { ownCreation: own, masterHasAutotune: masterHasAutotune(this.store.project) });
    if (!verdict.allowed) {
      this.revertLocal(done, origin, role, verdict.reason ?? tr('Tu rol no permite este cambio.', "Your role doesn't allow this change."));
      return;
    }
    this.rememberOwnCreations(cmd);

    if (this.hold(cmd, origin, role, mergeKey)) return;
    this.noteMissed(this.push(cmd, origin, role, own, mergeKey), cmd, inverse);
  }

  /**
   * ¿Se queda esperando este comando? Solo un arrastre que reescribe LO MISMO
   * (misma ráfaga, mismo destino): el valor intermedio no lo necesita nadie, y
   * el último entra siempre, como tarde a los `coalesceMs`. Cualquier otro
   * comando manda antes lo que estuviera esperando, así que el log conserva el
   * orden en que pasaron las cosas.
   */
  private hold(cmd: Command, origin: string, role: CollabRole, mergeKey: string | undefined): boolean {
    const writes = mergeKey && this.coalesceMs > 0 ? commandWrites(this.store.project, cmd) : null;
    if (!mergeKey || writes === null || writes.some((w) => w.kind !== 'set')) {
      this.flushHeld();
      this.burst = null;
      return false;
    }
    const now = performance.now();
    const burst = this.burst;
    const same =
      burst !== null && burst.mergeKey === mergeKey && burst.origin === origin && sameWrites(burst.writes, writes);
    if (!same) {
      this.flushHeld();
      this.burst = { mergeKey, origin, writes, at: now };
      return false;
    }
    const wait = burst.at + this.coalesceMs - now;
    if (wait <= 0 && this.held === null) {
      burst.at = now;
      return false;
    }
    this.held = { cmd: structuredClone(cmd), origin, mergeKey, role };
    this.heldTimer ??= setTimeout(() => this.flushHeld(), Math.max(0, wait));
    return true;
  }

  /** Manda al log lo que estuviera esperando, si algo. */
  private flushHeld(): void {
    if (this.heldTimer !== null) {
      clearTimeout(this.heldTimer);
      this.heldTimer = null;
    }
    const held = this.held;
    if (held === null) return;
    this.held = null;
    if (this.burst) this.burst.at = performance.now();
    // Con el rol de cuando se hizo, no el de ahora. Un 'set' no borra nada:
    // `own` no le aplica.
    this.push(held.cmd, held.origin, held.role, false, held.mergeKey);
  }

  /** Apunta lo que echó en falta la entrada `key`, recién aplicada. `inverse` null = no se pudo. */
  private noteMissed(key: string, cmd: Command, inverse: Command | null, project = this.store.project): void {
    const missed = missedPlaces(project, cmd, inverse);
    if (missed.length > 0) this.missed.set(key, missed);
  }

  /** La entrada `key` no se pudo aplicar. Si es nuestra, su autor tiene que saberlo. */
  private noteLost(key: string, cmd: Command): void {
    if (!key.startsWith(`${this.doc.clientID}:`) || this.lostKeys.has(key) || onlyRemoves(cmd)) return;
    this.lostKeys.add(key);
    this.lost.push(cmd);
  }

  /** Avisa de lo perdido en la última pasada, cuando el proyecto ya está como la sala. */
  private tellLost(): void {
    if (this.lost.length === 0) return;
    this.onLost?.(this.lost.splice(0));
  }

  /** Escribe la entrada en el log (el comando ya está aplicado en local) y devuelve su clave. */
  private push(cmd: Command, origin: string, role: CollabRole, own: boolean, mergeKey?: string): string {
    const entry: LogEntry = {
      // Clon profundo: congela los valores en el momento del append (los
      // objetos del comando siguen vivos dentro del proyecto y mutarían el
      // contenido almacenado en Yjs).
      cmd: structuredClone(cmd),
      origin,
      user: this.user.name,
      client: this.doc.clientID,
      seq: this.seq++,
      role,
      ...(own ? { own: true } : null),
      ...(mergeKey && mergeKey.length <= MAX_MERGE_KEY ? { mergeKey } : null),
    };
    // Ya está aplicado localmente (dispatch ocurrió antes de emitir).
    const key = entryKey(entry.client, entry.seq);
    this.applied.add(key);
    this.doc.transact(() => {
      this.log.push([entry]);
    }, this);
    this.maybeCompact();
    return key;
  }

  // ── Permisos ───────────────────────────────────────────────────────────────

  /**
   * Comando local denegado: ya se aplicó al store (dispatch avisa DESPUÉS de
   * mutar), así que lo deshacemos por su propio origen para volver al estado
   * que ve la sala. Nunca llega al log, así que nadie más lo ve. La sesión
   * sigue viva: solo se avisa.
   */
  private revertLocal(cmd: Command, origin: string, role: CollabRole, reason: string): void {
    this.reverting = true;
    let reverted = false;
    try {
      // Si lo denegado salió de un Deshacer, lo contrario es rehacer: otro Deshacer
      // se llevaría por delante el paso anterior.
      reverted = this.store.isLastUndone(cmd, origin) ? this.store.redo(origin) : this.store.undo(origin);
    } finally {
      this.reverting = false;
    }
    if (!reverted) {
      // No debería pasar (dispatch siempre deja su entrada en el historial),
      // pero si pasa conviene verlo: el local quedaría por delante de la sala.
      console.warn('[collab] comando denegado sin poder revertirse en local:', cmd.type);
    }
    this.onDenied?.({ cmd, role, reason, user: this.user.name, local: true });
  }

  private entryAllowed(entry: LogEntry, project: Project = this.store.project): boolean {
    return logEntryAllowed(entry, project);
  }

  /** Apunta lo que creamos nosotros (para poder deshacer su creación). */
  private rememberOwnCreations(cmd: Command): void {
    switch (cmd.type) {
      case 'addChannel':
      case 'restoreChannel':
        this.ownCreations.add(cmd.channel.id);
        break;
      case 'addPattern':
      case 'restorePattern':
        // Desde que borrar un patrón cuenta como borrado protegido, sin esto un
        // invitado no podría deshacer ni su propio "patrón nuevo".
        this.ownCreations.add(cmd.pattern.id);
        break;
      case 'addPlaylistTrack':
      case 'restorePlaylistTrack':
        this.ownCreations.add(cmd.track.id);
        break;
      case 'addArrangement':
      case 'restoreArrangement':
        this.ownCreations.add(cmd.arrangement.id);
        break;
      case 'batch':
        // Misma regla que arriba: si `commands` no es una lista, no se recuerda
        // nada de ese lote. Nadie va a depender de recordar lo que no se pudo leer.
        if (Array.isArray(cmd.commands)) {
          for (const sub of cmd.commands) this.rememberOwnCreations(sub);
        }
        break;
      default:
        break;
    }
  }

  /** ¿El comando borra pistas y TODAS son nuestras de esta sesión? */
  private deletesOnlyOwnTracks(cmd: Command): boolean {
    const targets = collectTrackDeletions(cmd);
    if (targets.length === 0) return false;
    return targets.every((id) => this.ownCreations.has(id));
  }

  // ── Log → store ────────────────────────────────────────────────────────────

  /**
   * Aplica en orden las entradas pendientes. Si el merge dejó entradas nuevas
   * ANTES de alguna ya aplicada, el orden local difiere del orden total del
   * log → re-derivar todo el estado (snapshot + log).
   */
  /**
   * El caso normal, sin recorrer el log: el update solo AÑADE entradas al final
   * (ni borra nada ni inserta delante de lo ya aplicado) y no hubo
   * compactación. Entonces lo pendiente es exactamente lo insertado, en orden.
   * Antes cada update rehacía el conjunto de aplicadas y el array del log
   * entero: 0,64 ms por comando con el log cerca del umbral (auditoría
   * 2026-12-17, 01-H12). Devuelve false si no es el caso normal (y entonces
   * decide `process`).
   */
  private processAppend(event: Y.YArrayEvent<LogEntry>): boolean {
    if (event.changes.deleted.size > 0) return false;
    if (this.currentSnapshotSeq() !== this.lastSnapshotSeq) return false;
    const delta = event.changes.delta;
    let inserted: LogEntry[] | null = null;
    let retained = 0;
    for (const part of delta) {
      if (part.retain !== undefined) {
        if (inserted !== null) return false; // algo insertado ANTES de lo que había
        retained += part.retain;
      } else if (part.insert !== undefined) {
        if (inserted !== null || !Array.isArray(part.insert)) return false;
        inserted = part.insert as LogEntry[];
      } else {
        return false;
      }
    }
    if (inserted === null) return false;
    // Lo que va detrás de lo insertado (si algo): ediciones nuestras que se
    // cruzaron con estas en la red.
    const after = this.log.length - retained - inserted.length;
    // Lo de antes de este update tiene que estar todo aplicado: si no, algo
    // quedó pendiente de otra pasada y la decisión es de `process`.
    if (after < 0 || this.applied.size < retained + after) return false;
    const pending: LogEntry[] = [];
    const enEstaPasada = new Set<string>();
    for (const entry of inserted) {
      const key = entryKey(entry.client, entry.seq);
      if (this.applied.has(key) || enEstaPasada.has(key)) continue;
      enEstaPasada.add(key);
      pending.push(entry);
    }
    const ready = after === 0 && this.held === null
      ? pending
      : this.crossed(pending, after === 0 ? [] : this.log.slice(retained + inserted.length));
    if (ready === null) return false;
    this.applyPending(ready);
    this.maybeCompact();
    return true;
  }

  /**
   * `pending` va en el log ANTES de `later`, que aquí ya está aplicado. ¿Se
   * puede aplicar ahora sin re-derivar el proyecto? Sí si cada pendiente
   * conmuta con todo lo posterior: escriben cosas distintas, o lo posterior
   * tapa lo del pendiente (la misma perilla: gana la última del log), que
   * entonces no se aplica. Lo que está esperando (`held`) cuenta como
   * posterior: entrará en el log detrás de todo esto. Devuelve lo que hay que
   * aplicar, en orden, o null si hay que re-derivar. Ver commute.ts.
   */
  private crossed(pending: LogEntry[], later: LogEntry[]): LogEntry[] | null {
    const late = new LateCommands(this.store.project);
    const keys = new Set<string>();
    for (const entry of later) {
      const key = entryKey(entry.client, entry.seq);
      if (!this.applied.has(key) || keys.has(key)) return null;
      keys.add(key);
      if (!this.entryAllowed(entry)) continue; // denegada: no llegó a escribir nada
      if (!late.addLater(entry.cmd, this.missed.get(key))) return null;
    }
    if (this.held && !late.addLater(this.held.cmd)) return null;
    const ready: LogEntry[] = [];
    const covered: string[] = [];
    for (const entry of pending) {
      if (!this.entryAllowed(entry)) {
        ready.push(entry); // `applyPending` la descarta y avisa
        continue;
      }
      const cmd = late.fit(entry.cmd);
      if (cmd === null) return null;
      if (cmd === 'covered') covered.push(entryKey(entry.client, entry.seq));
      else ready.push(cmd === entry.cmd ? entry : { ...entry, cmd });
    }
    for (const key of covered) this.applied.add(key);
    return ready;
  }

  private process(): void {
    const entries = this.log.toArray();
    const pending: LogEntry[] = [];
    const present = new Set<string>();
    // Lo ya aplicado MÁS lo que se aplique en ESTA pasada. Sin esto, dos entradas
    // con la misma clave que llegan en un mismo envío (un solo update) se aplicaban
    // las dos aquí, mientras que quien entraba después se aplicaba solo la primera:
    // otra vez la sala partida por el mismo bug (BUG 015).
    const vistas = new Set(this.applied);
    let sawPending = false;
    let outOfOrder = false;
    for (const entry of entries) {
      const key = entryKey(entry.client, entry.seq);
      present.add(key);
      if (vistas.has(key)) {
        if (sawPending) {
          outOfOrder = true;
        }
      } else {
        vistas.add(key);
        sawPending = true;
        pending.push(entry);
      }
    }

    // ¿Ha DESAPARECIDO del log algo que ya habíamos aplicado? Dos motivos
    // posibles: una compactación (el snapshot se lo tragó y avanza
    // `snapshotSeq`) o que el servidor RETIRARA una entrada que nuestro rol no
    // permitía. Lo primero es rutina; lo segundo obliga a re-derivar, o nos
    // quedaríamos con un cambio aplicado que la sala ya no tiene.
    let removed = 0;
    for (const key of this.applied) {
      if (!present.has(key)) removed++;
    }
    const snapshotSeq = this.currentSnapshotSeq();
    const compacted = snapshotSeq !== this.lastSnapshotSeq;
    const absorbed = snapshotSeq - this.lastSnapshotSeq;
    this.lastSnapshotSeq = snapshotSeq;
    // Compactación: el snapshot se tragó `absorbed` entradas. Si no son
    // EXACTAMENTE las que nosotros habíamos aplicado y ya no están, el snapshot
    // trae trabajo que este cliente nunca vio como entradas: es lo que pasa al
    // volver de un corte, cuando el sync step2 trae «snapshot nuevo + log
    // recortado» de una vez y lo intermedio llega ya borrado (auditoría
    // 2026-12-17, 01-H1: B se quedaba con swing 0 y A con 0.3, sin aviso). La
    // única base fiable entonces es el snapshot: se re-deriva. Si además se
    // retiró algo por permisos a la vez, el conteo tampoco cuadra y re-derivar
    // también es lo correcto.
    if (compacted ? removed !== absorbed : removed > 0) {
      this.replay(entries);
      this.maybeCompact();
      return;
    }
    if (removed > 0) {
      // Compactación al día: lo absorbido sale de `applied` para que la
      // comprobación de arriba no mienta la próxima vez.
      this.applied = new Set([...this.applied].filter((key) => present.has(key)));
      this.missed = new Map([...this.missed].filter(([key]) => present.has(key)));
    }

    if (outOfOrder) {
      this.replay(entries);
    } else {
      this.applyPending(pending);
    }
    this.maybeCompact();
  }

  /** Aplica en orden entradas nuevas del log (ya sabidas pendientes). */
  private applyPending(pending: LogEntry[]): void {
    for (const entry of pending) {
      const key = entryKey(entry.client, entry.seq);
      this.applied.add(key);
      if (!this.entryAllowed(entry)) {
        // Un cliente con permisos caducados (o manipulado) mandó algo que su
        // rol no permite: se descarta en TODOS los clientes por igual.
        const role = isCollabRole(entry.role) ? entry.role : DEFAULT_ROLE;
        this.onDenied?.({
          cmd: entry.cmd,
          role,
          reason: checkRole(role, entry.cmd, roleContext(entry, this.store.project)).reason ?? '',
          user: entry.user,
          local: false,
        });
        continue;
      }
      this.dispatchEntry(entry, key);
    }
  }

  /** Aplica al store una entrada de otro. */
  private dispatchEntry(entry: LogEntry, key: string): void {
    let inverse: Command | null = null;
    try {
      inverse = this.store.dispatch(structuredClone(entry.cmd), {
        origin: `remote:${entry.user}`,
        mergeKey: remoteMergeKey(entry),
      });
    } catch (err) {
      // Determinista: si aquí no aplica, no aplica en ningún cliente.
      console.warn('[collab] comando remoto no aplicable (se ignora):', err);
    }
    this.noteMissed(key, entry.cmd, inverse);
  }

  /**
   * Reconstruye el proyecto desde snapshot + log completo en orden total.
   * Coste: sustituye el proyecto (el historial de undo local se pierde);
   * solo ocurre con ediciones concurrentes que se cruzaron en el merge.
   */
  private replay(entries: LogEntry[]): void {
    this.burst = null;
    this.lastSnapshotSeq = this.currentSnapshotSeq();
    const snapshotJson = this.meta.get('snapshot');
    const project = typeof snapshotJson === 'string' ? this.parseSnapshot(snapshotJson) : null;
    if (!project) {
      // Sin snapshot (o con uno ilegible) no hay base para re-derivar: aplica
      // lo pendiente y sigue.
      for (const entry of entries) {
        const key = entryKey(entry.client, entry.seq);
        if (this.applied.has(key)) continue;
        this.applied.add(key);
        if (this.entryAllowed(entry)) this.dispatchEntry(entry, key);
      }
      return;
    }
    this.applied = this.applyLog(project, entries);
    this.store.replaceProject(project);
    this.notifyProjectReplaced();
    this.tellLost();
  }

  /** `snapshotSeq` del doc ahora mismo (0 si falta o no es un número). Ver `readSnapshotSeq`. */
  private currentSnapshotSeq(): number {
    return readSnapshotSeq(this.meta);
  }

  /** El log entero sobre `project`, que aún no es el del store. Devuelve las claves aplicadas. */
  private applyLog(project: Project, entries: LogEntry[]): Set<string> {
    this.missed.clear();
    return applyLogAlProyecto(project, entries, (entry) => this.entryAllowed(entry, project), (p, cmd, key) => {
      let inverse: Command | null = null;
      try {
        inverse = applyCommand(p, cmd);
      } catch (err) {
        console.warn('[collab] comando del log no aplicable (se ignora):', err);
        this.noteLost(key, cmd);
      }
      this.noteMissed(key, cmd, inverse, p);
    });
  }

  /**
   * Avisa de que el proyecto se cambió de golpe. Va aislado en su try porque
   * quien escucha esto toca el motor de audio: que se le atragante un sample no
   * puede tumbar la réplica.
   */
  private notifyProjectReplaced(): void {
    try {
      this.onProjectReplaced?.();
    } catch (err) {
      console.warn('[collab] rehidratación tras replaceProject falló:', err);
    }
  }

  // ── Compactación ───────────────────────────────────────────────────────────

  /**
   * El host recorta el log cuando supera el umbral: escribe el proyecto
   * actual como snapshot, acumula snapshotSeq y borra las entradas absorbidas
   * en la misma transacción. Solo compacta si está al día con TODO el log
   * (si no, el snapshot no representaría esas entradas).
   */
  private maybeCompact(): void {
    if (this.log.length <= this.compactThreshold) return;
    if (!this.isHost()) return;
    const entries = this.log.toArray();
    for (const entry of entries) {
      if (!this.applied.has(entryKey(entry.client, entry.seq))) return;
    }
    const count = entries.length;
    const prev = this.meta.get('snapshotSeq');
    const snapshotSeq = (typeof prev === 'number' ? prev : 0) + count;
    this.doc.transact(() => {
      this.meta.set('snapshot', serializeProjectCompact(this.store.project));
      this.meta.set('snapshotSeq', snapshotSeq);
      this.log.delete(0, count);
    }, this);
    // Nuestra propia compactación no pasa por `process` (el observer salta las
    // transacciones propias): se anota aquí que lo absorbido ya está contado.
    this.lastSnapshotSeq = this.currentSnapshotSeq();
    for (const entry of entries) {
      const key = entryKey(entry.client, entry.seq);
      this.applied.delete(key);
      this.missed.delete(key);
    }
  }
}
