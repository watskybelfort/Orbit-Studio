/**
 * @orbit/server — servidor de colaboración (rooms + presencia).
 *
 * Relay del protocolo y-websocket implementado a mano con `ws` + y-protocols
 * (la build actual de y-websocket ya no publica `bin/utils`, así que el
 * setupWSConnection es nuestro):
 *
 * - Un Y.Doc + Awareness por room; rooms por path: ws://host:7900/<código>
 *   (código de 6 chars A-Z2-9 sin ambiguos; se aceptan guiones/minúsculas).
 * - messageType 0 → y-sync (step1/step2/update), messageType 1 → awareness.
 * - Persistencia: al cerrar el último socket de un room se guarda
 *   Y.encodeStateAsUpdate en <roomsDir>/<código>.bin; al abrirlo, se recarga.
 *   Ahí dentro van también los BYTES de los samples de la sala, así que el que
 *   vuelva mañana sigue oyendo los sonidos que subió el otro.
 * - GET /health → {rooms, conns, roomCapacity}.
 * - Cuánta gente cabe en una sala: ORBIT_ROOM_CAPACITY (o `roomCapacity` al
 *   arrancar la librería); 16 por defecto, entre 2 y 64.
 *
 * Este módulo es una LIBRERÍA: `startServer()` arranca una instancia y devuelve
 * un handle para cerrarla. La app de escritorio lo arranca en proceso (botón del
 * panel de colaboración) y el CLI (`src/cli.ts`) lo corre suelto con `tsx`.
 */

import { createServer } from 'node:http';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { WebSocketServer, WebSocket as WsSocket, type RawData } from 'ws';
import * as Y from 'yjs';
import { COMMANDS_VERSION, getLocale, parseProject, setLocale, tr, understood, type Command } from '@orbit/core';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import {
  AUDIO_MAX_SAMPLES,
  INVITE_MAX_PER_ROOM,
  MAX_ASSET_BYTES,
  MAX_ROOM_ASSET_BYTES,
  MESSAGE_AUDIO,
  MESSAGE_CONTROL,
  authMessage,
  compactForOlder,
  consumeInvite,
  encodeAudioChunk,
  encodeControl,
  huellaDe,
  makeInviteRecord,
  newInviteToken,
  parseControl,
  publicInvite,
  randomNonce,
  readAudioChunkBody,
  verifyProof,
  isChatMessage,
  chatOversize,
  MAX_CHAT_MESSAGES,
  isSampleAsset,
  type CollabRole,
  type RoomAuthRecord,
  type RoomInviteRecord,
  type SampleAsset,
} from '@orbit/collab';
import { RoomAuthStore } from './auth-store';
import { normalizeRoomCode } from './room-path';
import { sweepRooms } from './room-cleanup';
import {
  RoomRoles,
  checkEntry,
  collectCreations,
  collectTrackDeletions,
  entryCommand,
  strictestRole,
  type RawLogEntry,
} from './room-roles';

// Dónde escuchar (localhost, una IP concreta, todas) vive aparte y se
// reexporta: la app de escritorio lo necesita para su desplegable.
export {
  HOST_ALL,
  HOST_LOCAL,
  describeAddress,
  hostWasHonored,
  isOpenToNetwork,
  resolveHost,
  sortAddresses,
  type HostAddress,
} from './host';

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
// MESSAGE_CONTROL (2) lo define @orbit/collab: es el canal por el que el
// servidor reparte los roles y retira lo que un rol no permite.

// 7900 evita los rangos que Hyper-V reserva en Windows (p. ej. 7698-7797,
// donde caía el 7777 clásico): netsh interface ipv4 show excludedportrange
const DEFAULT_PORT = Number(process.env.PORT ?? 7900);
// Por defecto SOLO localhost: la colaboración es entre pestañas/máquina propia y
// el server no tiene autenticación. Para colaborar entre máquinas hay que abrirlo
// a la red a conciencia con HOST=0.0.0.0 (idealmente detrás de un túnel/VPN).
const DEFAULT_HOST = process.env.HOST ?? '127.0.0.1';
// Carpeta de persistencia de salas; startServer puede cambiarla (p. ej. a
// userData cuando la arranca la app empaquetada, donde ./rooms sería de solo lectura).
let roomsDir = resolve('./rooms');
/**
 * Cuándo se guarda una sala con actividad: tras `debounceMs` de calma, pero
 * nunca más tarde de `maxWaitMs` desde el primer cambio sin guardar. Antes cada
 * update reiniciaba el debounce y una sesión con cambios constantes no
 * guardaba hasta que hubiera calma (auditoría 2026-12-17, 01-H5).
 */
const persistTiming = { debounceMs: 1500, maxWaitMs: 10_000 };
const PING_INTERVAL_MS = 30000;

// Cotas para que un cliente hostil no agote memoria/disco abriendo salas y
// conexiones sin fin (el server crea una Room por cada código válido).
const MAX_ROOMS = 200;
/**
 * Cuánta gente cabe en una sala. Era una constante de 16; ahora es solo el
 * valor POR DEFECTO y se puede mover por opción (`startServer`) o por entorno
 * (`ORBIT_ROOM_CAPACITY`): el tope existe para acotar memoria, no para decidir
 * con cuánta gente se puede trabajar.
 */
export const DEFAULT_ROOM_CAPACITY = 16;
/** Rango admitido: con menos de 2 no hay sala, y más de 64 no lo aguanta el sync. */
export const MIN_ROOM_CAPACITY = 2;
export const MAX_ROOM_CAPACITY = 64;

/** Capacidad válida a partir de un valor cualquiera (undefined y NaN incluidos). */
export function clampRoomCapacity(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_ROOM_CAPACITY;
  return Math.min(MAX_ROOM_CAPACITY, Math.max(MIN_ROOM_CAPACITY, Math.round(value)));
}
const MAX_CONNS_TOTAL = 512;
/**
 * Cuántos clientID «soltados» se recuerdan, y con qué credencial (BUG 012). Es un
 * tope de memoria, no de seguridad: pasado ese número, el ID más viejo vuelve a
 * ser reclamable, y da igual porque hace tiempo que nadie lo reclama.
 */
const MAX_LIBERADOS = 4096;

/**
 * ¿Es un SHA-1 en hexadecimal? (40 caracteres, el formato de `SampleRef.hash`).
 *
 * Las claves de un sample son el sha1 de sus bytes por construcción. Lo que NO lo es
 * son las que dejó la versión vieja del cliente, que caía al id de la parte cuando
 * no había WebCrypto (`sha1Hex(...) ?? part.id`): esas se aceptan por huella, para
 * no dejar sin audio una sala ya existente.
 */
function esSha1(texto: string): boolean {
  return /^[0-9a-f]{40}$/i.test(texto);
}

/** El sha1 de unos bytes: la identidad real del contenido. */
function sha1De(bytes: Uint8Array): string {
  return createHash('sha1').update(bytes).digest('hex');
}

/**
 * ¿Contradice estos bytes la identidad de la clave?
 *
 * Con clave sha1 se exige la CORRESPONDENCIA REAL: lo que llega tiene que ser
 * justamente el archivo que dice ser. Esto es lo que cierra también el
 * borrar-y-volver-a-publicar, porque no depende de que el servidor recuerde el
 * asset anterior (que al borrarlo ya no tiene): comparar contra la clave funciona
 * siempre, y también para la primera publicación —que si no podía ser falsa—.
 *
 * Con clave heredada (no sha1) no hay correspondencia que exigir, así que se
 * recuerda la huella de lo aceptado. Un historical de huellas son ~40 bytes por
 * sample, no los WAV enteros: la memoria no depende de lo que se oiga en la sala.
 */
function contradiceIdentidad(
  hash: string,
  bytes: Uint8Array,
  huellas: Map<string, string>,
): boolean {
  if (esSha1(hash)) return sha1De(bytes) !== hash.toLowerCase();
  const previa = huellas.get(hash);
  if (previa === undefined) return false;
  return previa !== huellaDe(bytes);
}

/** Origen de las transacciones del guardia de roles (para no re-juzgarlas). */
const ROLE_ENFORCER = 'orbit:roles';

/**
 * ¿Este valor puede ser la base del proyecto? El snapshot de `meta` es lo que
 * carga todo el que entra: un texto que no parsea convierte la sala en
 * inentrable (y el .bin conserva el veneno). No basta con mirar el rol.
 */
function isProjectSnapshot(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    parseProject(value);
    return true;
  } catch {
    return false;
  }
}

// El doc de una sala ya no lleva solo comandos: lleva los BYTES de los samples
// (Y.Map 'assets', ver packages/collab/src/assets.ts). El primer sync manda el
// estado ENTERO en un solo mensaje, así que el tope de payload tiene que quedar
// por encima del presupuesto de assets (64 MB) MÁS el proyecto, el log y el
// chat. Los 100 MiB por defecto de `ws` dan poco margen para una sala llena.
const MAX_PAYLOAD_BYTES = 192 * 1024 * 1024;

/**
 * Topes por TIPO de mensaje, comprobados antes de decodificar.
 *
 * `maxPayload` protege la memoria del socket, pero el tope de 192 MB se
 * aplicaba también a un `control` o a un frame de presencia: el servidor
 * materializaba el array entero y hacía `JSON.parse` del mensaje completo antes
 * de mirar si le correspondía. Un invitado podía bloquear el hilo principal con
 * uno solo. El sync sí puede ser grande (lleva el documento), pero control,
 * presencia y audio tienen tamaños conocidos.
 */
const MAX_CONTROL_BYTES = 8 * 1024;
const MAX_AUDIO_MESSAGE_BYTES = 512 * 1024;

/**
 * Un `denied` con el motivo en los dos idiomas. El servidor corre en Node, donde
 * `tr` siempre da español, y el usuario con la interfaz en inglés veía «Solo el
 * productor puede compactar el log. (delete did not reach the room)»
 * (auditoría 2026-12-17, 01-H10). El cliente elige con `tr(reason, reasonEn)`.
 */
function denied(es: string, en: string, command?: string): DeniedMessage {
  return command === undefined
    ? { type: 'denied', reason: es, reasonEn: en }
    : { type: 'denied', reason: es, reasonEn: en, command };
}

type DeniedMessage = { type: 'denied'; reason: string; reasonEn?: string; command?: string };

/**
 * Evalúa `fn` (que construye un motivo con `tr`) en español y en inglés. El
 * servidor es de un solo hilo y esto es síncrono: el cambio de idioma no se ve
 * desde ningún otro sitio.
 */
function enLosDos(fn: () => string): { es: string; en: string } {
  const prev = getLocale();
  try {
    setLocale('es');
    const es = fn();
    setLocale('en');
    const en = fn();
    return { es, en };
  } finally {
    setLocale(prev);
  }
}

function roomFile(code: string): string {
  return join(roomsDir, `${code}.bin`);
}

function toUint8(data: RawData): Uint8Array {
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data));
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

/**
 * Credencial de SESIÓN firmada por el servidor.
 *
 * El servidor ya tenía invitaciones (una credencial verificada), pero se
 * gastaban al entrar y no decían quién eras al reconectar; y quien entraba con
 * contraseña compartía la credencial vacía, así que podía reclamar los
 * clientID liberados del anfitrión. Esta pieza faltaba: un `sid` estable, con
 * rol, firmado con un secreto que solo vive en este proceso. El cliente lo
 * presenta al reconectar (`resume`) y el servidor recupera autoría, rol y
 * propiedad de sus clientID sin gastar otro uso de invitación.
 *
 * El secreto es del PROCESO, no del archivo: si el servidor se reinicia, los
 * tokens caducan con él y el cliente vuelve a la puerta (contraseña o
 * invitación). Es a propósito — un secreto persistido en disco sería otra cosa
 * que robar.
 */
const SESSION_SECRET = randomBytes(32);
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_SESSION_TOKEN = 512;

export interface SessionClaim {
  sid: string;
  room: string;
  role: CollabRole;
  exp: number;
}

export function signSession(claim: SessionClaim): string {
  const payload = Buffer.from(JSON.stringify(claim), 'utf8').toString('base64url');
  const sig = createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySession(token: string, room: string): SessionClaim | null {
  if (token.length > MAX_SESSION_TOKEN) return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0 || dot === token.length - 1) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac('sha256', SESSION_SECRET).update(payload).digest();
  let given: Buffer;
  try {
    given = Buffer.from(sig, 'base64url');
  } catch {
    return null;
  }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const claim = raw as Record<string, unknown>;
  if (typeof claim['sid'] !== 'string' || claim['sid'].length === 0 || claim['sid'].length > 64) {
    return null;
  }
  if (claim['room'] !== room) return null;
  if (claim['role'] !== 'productor' && claim['role'] !== 'invitado' && claim['role'] !== 'oyente') {
    return null;
  }
  if (typeof claim['exp'] !== 'number' || !Number.isFinite(claim['exp'])) return null;
  if (claim['exp'] <= Date.now()) return null;
  return {
    sid: claim['sid'],
    room,
    role: claim['role'],
    exp: claim['exp'],
  };
}

/**
 * Tope de clientIDs que un socket puede anunciar. *
 * Un usuario = una pestaña = un clientID; 8 deja margen para reconexiones de la
 * misma sesión, pero corta el mensaje de 20 000 IDs que un oyente podía meter
 * (medido: +18,5 MB de heap y una tabla de roles de 371 KB repartida a todos).
 */
const MAX_CLIENTS_PER_CONN = 8;
const MAX_AWARENESS_ANNOUNCEMENTS = MAX_CLIENTS_PER_CONN * 4;
/** Un update legítimo de 8 presencias no llega ni a 2 KB. */
const MAX_AWARENESS_BYTES = 64 * 1024;

/**
 * clientIDs (y si el anuncio los deja vacíos) que toca un update de awareness.
 * Se decodifica aquí, antes de aplicarlo, para poder descartar lo que venga
 * firmado con un clientID ajeno. `null` si el update no tiene la forma.
 */
function readAwarenessAnnouncements(  update: Uint8Array,
): { client: number; empty: boolean }[] | null {
  try {
    if (update.byteLength > MAX_AWARENESS_BYTES) return null;
    const decoder = decoding.createDecoder(update);
    const len = decoding.readVarUint(decoder);
    if (len > MAX_AWARENESS_ANNOUNCEMENTS) return null;
    const out: { client: number; empty: boolean }[] = [];
    for (let i = 0; i < len; i++) {
      const client = decoding.readVarUint(decoder);
      decoding.readVarUint(decoder); // clock
      const state = JSON.parse(decoding.readVarString(decoder));
      out.push({ client, empty: state === null });
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * El MISMO update, quitándole los clientIDs que no le corresponden a este socket.
 *
 * Descartar el mensaje entero (`ownsAwareness` devolviendo `false`) sería más
 * simple pero tiraría por el suelo los anuncios LEGÍTIMOS que venían en el mismo
 * paquete, que es como los manda y-protocols: varios estados en un mensaje. Aquí
 * se reconstruye el update con lo que sí vale, así que un presencia normal no se
 * pierde porque viaje junto a una suplantación.
 *
 * `null` si no queda nada que aplicar.
 */
function filtrarAwareness(update: Uint8Array, permitidos: ReadonlySet<number>): Uint8Array | null {
  try {
    const decoder = decoding.createDecoder(update);
    const len = decoding.readVarUint(decoder);
    const out: { client: number; clock: number; state: string }[] = [];
    for (let i = 0; i < len; i++) {
      const client = decoding.readVarUint(decoder);
      const clock = decoding.readVarUint(decoder);
      const state = decoding.readVarString(decoder);
      if (permitidos.has(client)) out.push({ client, clock, state });
    }
    if (out.length === 0) return null;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, out.length);
    for (const { client, clock, state } of out) {
      encoding.writeVarUint(encoder, client);
      encoding.writeVarUint(encoder, clock);
      encoding.writeVarString(encoder, state);
    }
    return encoding.toUint8Array(encoder);
  } catch {
    return null;
  }
}

/**
 * La clave de idempotencia de una entrada: `client:seq`.
 *
 * Una entrada repetida no es un cambio, es la misma clave dos veces. La clave la
 * escriben dos enteros que pone el cliente; si no lo son no identifica nada (dos
 * entradas malformadas compartirían clave y una taparía a la otra), así que se
 * devuelve `null` y la entrada se retira del log.
 */
function claveDeEntrada(entry: RawLogEntry): string | null {
  const client = (entry as { client?: unknown }).client;
  const seq = (entry as { seq?: unknown }).seq;
  if (!Number.isSafeInteger(client) || !Number.isSafeInteger(seq)) return null;
  if ((client as number) < 0 || (seq as number) < 0) return null;
  return `${String(client)}:${String(seq)}`;
}


// ── Room ─────────────────────────────────────────────────────────────────────

/**
 * Lo que la sala necesita del servidor para la puerta. La sala sabe QUIÉN puede
 * cambiar la contraseña (el rol es suyo); dónde se guarda, no es asunto suyo.
 */
interface RoomHooks {
  isProtected(): boolean;
  setPassword(record: RoomAuthRecord | null): void;
  /** Invitaciones vivas de esta sala. */
  invites(): RoomInviteRecord[];
  /** Guarda la lista; false si no hay dónde (sala sin contraseña). */
  setInvites(list: RoomInviteRecord[]): boolean;
}

class Room {
  readonly code: string;
  readonly doc = new Y.Doc();
  readonly awareness = new awarenessProtocol.Awareness(this.doc);
  /** Qué versión de comandos entiende cada socket. Falta mientras no ha dicho nada (`versionOf`). */
  private readonly versions = new Map<WsSocket, number>();
  /** Con la que se habla: la más baja de los que están y la de este servidor. */
  private version = COMMANDS_VERSION;
  /** Ha entrado en el log algo que alguien de la sala no entiende. */
  private notForAll = false;
  /** Socket → clientIDs de awareness que controla (para limpiar al cerrar). */
  readonly conns = new Map<WsSocket, Set<number>>();
  /** Roles de la sala: los decide el servidor, no el cliente (room-roles.ts). */
  private readonly roles = new RoomRoles();
  /** Socket → su identificador interno en la tabla de roles. */
  private readonly connKeys = new Map<WsSocket, number>();
  private nextConnKey = 1;
  /** clientID de Yjs → socket que lo controla (para saber quién firma qué). */
  private readonly clientOwner = new Map<number, WsSocket>();
  /**
   * clientID que fueron de alguien que se fue, y que ya no se pueden reclamar.
   *
   * Antes, al soltarse un clientID (se fue quien lo tenía) quedaba LIBRE, y el
   * primero que lo anunciara se lo quedaba: un recién llegado podía reclamar el
   * clientID del que se acaba de caer y todos veían su nombre y su rol bajo el ID
   * del otro (medido en la tarjeta 012: el host recibía `user: {name: "Impostor"},
   * role: "productor"` bajo el ID del usuario caído).
   *
   * No se recuerda como una lápida plana sino como «este ID era de ESTE», y solo su
   * credencial puede recuperarlo: así el que reconecta con su invitación sigue
   * teniendo su presencia y otro no puede quedarse con ella. La excepción es el que
   * entra sin credencial (sala abierta): para el servidor todos esos sockets son la
   * misma cosa vacía, y se documenta como limitación conocida. El rol autoritativo
   * sigue siendo el de la conexión, así que esto no concede nada.
   */
  private readonly liberados = new Map<number, Set<string>>();
  /** El orden de liberación, para poder tapar los viejos (ver `soltar`). */
  private readonly ordenLiberados: number[] = [];
  /**
   * Id de entidad (canal/patrón/pista/arrangement) → QUIÉN la creó, según el
   * servidor. Es la verdad con la que se juzga si un borrado con `own` es legítimo —
   * nunca el campo `own` que escribe el cliente.
   *
   * La autoría es de AUTOR, no de SOCKET: la clave es la invitación con la que se
   * entró (una credencial, verificada por `consumeInvite`) y, para quien abrió la sala,
   * su socket. Con la clave del socket efímera, un corte de red dejaba al autor sin
   * poder deshacer su propio trabajo —el servidor le decía «como invitado no puedes
   * borrar pistas ni patrones» sobre algo que acababa de crear él— y encima el índice
   * guardaba las entradas del socket cerrado para siempre (medido en la tarjeta 011).
   *
   * Lo que NO se hace es aceptar una identidad que diga el cliente: sería volver a lo
   * que 013 cerró (creerse el `own` del cliente), con la diferencia de que ahora
   * falsearía también quién puede borrar qué.
   */
  private readonly ownCreations = new Map<string, Set<string>>();
  /**
   * Invitación con la que entró cada socket vivo. Se guarda como credencial para que
   * la autoría sobreviva a una reconexión (ver `ownCreations`).
   */
  private readonly connInvites = new Map<WsSocket, string>();
  /**
   * La sesión firmada de cada socket (ver `signSession`). Es la credencial de
   * autoría y de los clientID liberados; sobrevive a la reconexión.
   */
  private readonly connSessions = new Map<WsSocket, string>();
  /** Rol VIGENTE de cada sesión (un cambio de rol no puede revivir al reconectar). */
  private readonly sessionRoles = new Map<string, CollabRole>();
  /**
   * Guardado con retardo: un update por comando no puede ser una escritura de
   * todo el documento. Solo se guardaba al cerrar la última conexión, así que
   * un crash del servidor perdía la sesión entera (y COLLAB.md promete que
   * sobrevive).
   */
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  /** Cuándo llegó el primer cambio que aún no está en disco (null = al día). */
  private dirtySince: number | null = null;
  /** Hay una escritura asíncrona en marcha (nunca dos de la misma sala a la vez). */
  private writing = false;
  /** Llegaron cambios mientras se escribía: al acabar, otra vuelta. */
  private dirtyWhileWriting = false;
  /** Generación de cada instantánea codificada y la última que llegó al .bin. */
  private writeGen = 0;
  private renamedGen = 0;
  private destroyed = false;
  /** clientID que cada sesión puede reclamar al volver. */
  private readonly sessionClients = new Map<string, Set<number>>();
  /**
   * Copia autoritativa del log. Borrar entradas del log solo lo hace
   * legítimamente el compactador (productor); si un no-productor las borra, se
   * restauran desde aquí. Preserva el ORDEN original, que es lo que command-log
   * usa para re-derivar el proyecto.
   */
  private logShadow: RawLogEntry[] = [];
  /**
   * Las claves `client:seq` de `logShadow`. Lo que entra casi siempre va al
   * final del log, y para juzgarlo basta mirar aquí: recorrer el log entero por
   * cada comando costaba más cuanto más larga era la sesión (01-H12).
   */
  private logKeys = new Set<string>();
  /**
   * Copia autoritativa de los assets ACEPTADOS, **por referencia**: los bytes no
   * se copian (es el mismo `Uint8Array` del doc), así que lo que cuesta es una
   * entrada de mapa por sample.
   *
   * Existe para poder RESTAURAR un borrado no autorizado. Publicar muestras es
   * editar; **borrarlas también**, y el guardia solo miraba altas y updates
   * (`action !== 'delete'`): un oyente podía vaciar el audio compartido de la
   * sala, y como el borrado se aplicaba antes de ser juzgado, ni se rechazaba
   * ni quedaba copia para devolverlo (BUG 013). Con nombres por contenido, la
   * rehidratación de cada cliente futuro salía muda.
   */
  private assetShadow = new Map<string, SampleAsset>();
  /** Hashes a los que ya se les intentó cambiar los bytes (para avisar una vez). */
  private readonly assetRewrites = new Set<string>();
  /**
   * Huella del contenido aceptado en cada clave, para las claves que NO son un sha1.
   *
   * Con clave sha1 la comparación es la real (`sha1(bytes) === clave`), que no
   * necesita recordar nada. Esto es solo para las claves heredadas del cliente viejo
   * (`sha1Hex(...) ?? part.id`), donde sí hay que acordarse de qué se aceptó: son
   * ~40 bytes por sample y, a diferencia de los bytes, se pueden conservar después
   * de borrar el asset para que un republicado con otro contenido no cuele (BUG 055).
   */
  private readonly assetDigests = new Map<string, string>();

  constructor(
    code: string,
    private readonly hooks: RoomHooks,
  ) {
    this.code = code;
    this.awareness.setLocalState(null); // el server no tiene presencia propia

    const file = roomFile(code);
    if (existsSync(file)) {
      try {
        Y.applyUpdate(this.doc, new Uint8Array(readFileSync(file)));
        console.log(`[room ${code}] abierto (cargado de ${file})`);
      } catch (err) {
        // Un .bin truncado o corrupto NO puede dejar la sala imposible de abrir
        // para siempre: se aparta a .corrupt y la sala arranca vacía.
        const corrupt = `${file}.corrupt`;
        try {
          renameSync(file, corrupt);
        } catch {
          // si tampoco se puede apartar, al menos no propagamos
        }
        console.error(`[room ${code}] .bin ilegible, apartado a ${corrupt}; sala vacía:`, err);
      }
    } else {
      console.log(`[room ${code}] abierto (nuevo)`);
    }

    // Lo que ya estaba guardado se da por bueno: se validó cuando se escribió y
    // sus emisores hace tiempo que no están. Se carga ANTES de poner el
    // observador, así que no pasa por el guardia.
    // La copia autoritativa del log arranca con lo cargado del .bin, y la de los
    // samples con lo que ya había: un borrado no autorizado se restaura desde
    // ahí, y lo cargado del disco es lo único que hay (sus emisores ya no
    // están para reenviarlo).
    this.rebuildLogShadow();
    this.refreshAssetShadow();

    // El log es el proyecto: cada entrada nueva se juzga con el rol que ESTE
    // servidor le da a su emisor. Y el emisor es el SOCKET por el que entra, no
    // el `client` que la entrada dice traer: ese campo lo escribe el cliente, y
    // creerlo era dejar que un invitado firmara con el clientID del productor.
    this.doc.getArray<RawLogEntry>('commands').observe((event, transaction) => {
      if (transaction.origin === ROLE_ENFORCER) return;
      const from = transaction.origin instanceof WsSocket ? transaction.origin : undefined;
      this.enforceRoles(event, from);
    });

    // El log no es lo único que es el proyecto: en `meta` vive el SNAPSHOT, la
    // base que carga todo el que entra. Sin vigilarlo, un invitado reescribía
    // el proyecto entero sin tocar ni una entrada del log.
    this.doc.getMap<string | number>('meta').observe((event, transaction) => {
      if (transaction.origin === ROLE_ENFORCER) return;
      const from = transaction.origin instanceof WsSocket ? transaction.origin : undefined;
      this.enforceMeta(event, from);
    });

    // Los samples viven en el Y.Map 'assets' del mismo doc. Sus topes (16 MB por
    // sample, 64 MB por sala) eran SOLO del emisor: un cliente modificado los
    // saltaba y el server lo guardaba en el .bin y lo replicaba a todos (memoria
    // de cada peer + disco). Aquí se hacen cumplir server-side.
    this.doc.getMap<SampleAsset>('assets').observe((event, transaction) => {
      if (transaction.origin === ROLE_ENFORCER) return;
      const from = transaction.origin instanceof WsSocket ? transaction.origin : undefined;
      this.enforceAssets(event, from);
    });

    // El chat es otro Y.Array del mismo doc, y también es ENTRADA DE RED: lo
    // escribe cualquier peer del protocolo y no pasa por el log de comandos (un
    // mensaje no es una mutación del proyecto ni lo filtran los roles). Un `null`
    // dentro reventaba al leer la conversación en el host y en quien entraba tarde,
    // y el servidor lo guardaba en el .bin: el chat quedaba inservible hasta
    // limpiar el documento. Aquí se poda lo malformado del doc, que es lo único
    // que puede hacerse sin dividirlo entre peers.
    //
    // Y además los TOPES, que antes solo respetaba el cliente (auditoría
    // 2026-12-17, 01-H4: un mensaje de 8 MB, 1001 mensajes y 1000 firmados como
    // otro entraban, se repartían y se guardaban): texto/nombre/color/id
    // desmesurados fuera; un mensaje NUEVO cuyo `client` es el clientID de otro
    // socket vivo, fuera (la misma regla que el log en `clavesQueNoEntran`); y lo
    // que pase de MAX_CHAT_MESSAGES, recortado por la cabeza como hace el cliente.
    const pruneChat = (inserted?: ReadonlySet<number>, from?: WsSocket) => {
      const chat = this.doc.getArray<unknown>('chat');
      const malos = new Set<number>();
      const mensajes = chat.toArray();
      mensajes.forEach((mensaje, i) => {
        if (!isChatMessage(mensaje) || chatOversize(mensaje) !== null) {
          malos.add(i);
          return;
        }
        if (from !== undefined && inserted?.has(i)) {
          const dueno = this.clientOwner.get(mensaje.client);
          if (dueno !== undefined && dueno !== from) malos.add(i);
        }
      });
      let sobran = mensajes.length - malos.size - MAX_CHAT_MESSAGES;
      for (let i = 0; i < mensajes.length && sobran > 0; i++) {
        if (malos.has(i)) continue;
        malos.add(i);
        sobran--;
      }
      if (malos.size === 0) return;
      this.doc.transact(() => {
        // De atrás hacia delante: borrar por índice mueve lo que viene después.
        for (const indice of [...malos].sort((a, b) => b - a)) chat.delete(indice, 1);
      }, ROLE_ENFORCER);
    };
    this.doc.getArray<unknown>('chat').observe((event, transaction) => {
      if (transaction.origin === ROLE_ENFORCER) return;
      const from = transaction.origin instanceof WsSocket ? transaction.origin : undefined;
      // Índices (en el estado nuevo) de lo que entra en esta transacción.
      const inserted = new Set<number>();
      let index = 0;
      for (const part of event.changes.delta) {
        if (part.retain !== undefined) index += part.retain;
        else if (part.insert !== undefined) {
          const n = Array.isArray(part.insert) ? part.insert.length : 1;
          for (let k = 0; k < n; k++) inserted.add(index++);
        }
      }
      pruneChat(inserted, from);
    });
    // Una versión anterior pudo persistir el dato inválido antes de esta guarda.
    // Sanear también al abrir, antes de sincronizar el primer cliente.
    pruneChat();
    // Cualquier update del doc (venga del socket que venga) → a todos.
    this.doc.on('update', (update: Uint8Array) => {
      // Guardado periódico además del de cierre: 1,5 s de debounce agrupa las
      // ráfagas de un arrastre, con una espera máxima para que la actividad
      // constante no lo aplace sin fin (ver `schedulePersist`).
      this.schedulePersist();
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.writeUpdate(encoder, update);
      this.broadcast(encoding.toUint8Array(encoder));
    });

    // Cambios de presencia → a todos; además registra qué clientIDs
    // controla cada socket.
    this.awareness.on(
      'update',
      (
        changes: { added: number[]; updated: number[]; removed: number[] },
        origin: unknown,
      ) => {
        const controlled = this.conns.get(origin as WsSocket);
        // Lo que controlaba ANTES de este update: una baja de presencia solo se
        // replica si el socket era el dueño, y para entonces `clientOwner` ya no lo
        // tiene (se acabamos de borrar). Sin esta foto, el host se quedaba viendo
        // al que se fue para siempre.
        const antes = controlled === undefined ? new Set<number>() : new Set(controlled);
        if (controlled) {
          // First-writer-wins: un clientID pertenece al PRIMER socket que lo
          // anuncia. Sin esto, un invitado mandaba awareness para el clientID
          // del productor y el servidor lo apuntaba como suyo → roleForEntry
          // degradaba los comandos del propio productor (y podía suplantar su
          // presencia y, al desconectar, borrarla).
          for (const id of changes.added) {
            const owner = this.clientOwner.get(id);
            if (owner !== undefined && owner !== origin) continue; // ya es de otro
            // Y si se soltó, ese ID fue de alguien que se fue: solo su MISMA
            // credencial puede reclamarlo. Reclamarlo con otra credencial sería
            // suplantar su presencia (BUG 012): no se apunta a nadie y no se replica
            // (ver `replicables`).
            if (owner === undefined && !this.puedeReclamar(id, origin as WsSocket)) continue;
            controlled.add(id);
            this.clientOwner.set(id, origin as WsSocket);
          }
          for (const id of changes.updated) {
            // Solo el dueño del clientID puede actualizarlo.
            if (this.clientOwner.get(id) !== origin) continue;
            controlled.add(id);
          }
          for (const id of changes.removed) {
            // Solo el dueño puede retirarlo.
            if (this.clientOwner.get(id) !== origin) continue;
            controlled.delete(id);
            this.clientOwner.delete(id);
          }
          // Con la presencia ya sabemos quién firma qué: la tabla de roles se
          // reparte otra vez para que la UI pueda pintarla.
          if (changes.added.length > 0) this.broadcastRoles();
        }
        const changed = changes.added.concat(changes.updated, changes.removed);
        if (changed.length === 0) return;
        // La BAJA se reparte siempre: cuando se va un socket, las borra el propio
        // servidor (`removeAwarenessStates`) y para entonces `clientOwner` ya no
        // apunta a esos ids. Y cuando la baja la manda un cliente, `ownsAwareness` ya
        // ha comprobado antes que ese id es suyo. Lo que se filtra son los ANUNCIOS
        // (alta y cambio) de un id que el servidor no reconoce como suyo (BUG 012).
        const replicables = changes.added
          .concat(changes.updated)
          .filter((id) => this.replicable(id, origin as WsSocket, antes))
          .concat(changes.removed);
        if (replicables.length === 0) return;
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
        encoding.writeVarUint8Array(
          encoder,
          awarenessProtocol.encodeAwarenessUpdate(this.awareness, replicables),
        );
        this.broadcast(encoding.toUint8Array(encoder));
      },
    );
  }

  /**
   * ¿Este announce se reparte a los demás?
   *
   * Solo lo que el servidor reconoce como de ALGUIEN conectado: si un socket
   * anuncia un clientID libre que fue de otro, su presencia no existe para nadie
   * más (BUG 012). Sin esto, la suplantación se vería igual de clara en el host.
   */
  private replicable(id: number, origin: WsSocket, antes: ReadonlySet<number>): boolean {
    const owner = this.clientOwner.get(id);
    // `antes` cubre la BAJA: al dejar de controlar el ID, `clientOwner` ya no lo
    // apunta a nadie y sin esto el retiro no se repartiria.
    return owner === origin || (owner === undefined && antes.has(id));
  }

  /**
   * La credencial de un socket: la invitación con la que pasó la puerta, o la vacía si
   * entró sin ella (quien abre la sala). Es el mismo criterio que usa la autoría en
   * 011, para que «quién es» se pregunte una sola vez.
   */
  private credencialesDe(conn: WsSocket): string[] {
    const out: string[] = [];
    const sid = this.connSessions.get(conn);
    if (sid !== undefined) out.push(sid);
    const invite = this.connInvites.get(conn);
    if (invite !== undefined && invite !== '') out.push(invite);
    return out;
  }

  /** Manda al cliente la credencial de sesión y la apunta como suya. */
  private issueSession(conn: WsSocket, sid: string, role: CollabRole): void {
    this.connSessions.set(conn, sid);
    // El rol de la sesión no es el del momento en que se firmó: si el productor
    // degrada a alguien, su token viejo no puede devolverle el permiso tras un
    // corte de red. Se guarda por `sid` y `rejoin` lo usa como preferencia.
    this.sessionRoles.set(sid, role);
    this.podarSesiones();
    const token = signSession({
      sid,
      room: this.code,
      role,
      exp: Date.now() + SESSION_TTL_MS,
    });
    this.sendControl(conn, { type: 'session', token, role });
  }

  /**
   * Los mapas por sesión viven lo que viva la sala y una sala puede estar
   * ocupada días con gente entrando y saliendo. 512 sesiones es de sobra para
   * una sala (el aforo es 12) y evita que el mapa crezca sin tope; se tira la
   * más antigua, que es la que menos probablemente vuelva.
   */
  private podarSesiones(): void {
    while (this.sessionRoles.size > 512) {
      const first = this.sessionRoles.keys().next().value;
      if (first === undefined) break;
      this.sessionRoles.delete(first);
    }
    while (this.sessionClients.size > 512) {
      const first = this.sessionClients.keys().next().value;
      if (first === undefined) break;
      this.sessionClients.delete(first);
    }
  }

  /**
   * Devuelve a una sesión los clientID que ya eran suyos. Solo los del
   * conjunto `sessionClients[sid]`: un token robado no sirve para reclamar los
   * IDs de otra sesión, y uno de contraseña no puede tocar los del anfitrión.
   */
  private bindSessionClients(conn: WsSocket, sid: string, clientIds: readonly number[]): void {
    if (clientIds.length === 0) return;
    const owned = this.sessionClients.get(sid);
    if (!owned || owned.size === 0) return;
    const controlled = this.conns.get(conn);
    if (!controlled) return;
    for (const id of clientIds) {
      if (!owned.has(id)) continue;
      const owner = this.clientOwner.get(id);
      if (owner !== undefined && owner !== conn) continue;
      this.clientOwner.set(id, conn);
      controlled.add(id);
      this.liberados.delete(id);
    }
  }

  /** El cliente dice «soy esta sesión» en una sala abierta (sin puerta). */
  private resumeSession(conn: WsSocket, claim: SessionClaim, clientIds: readonly number[]): void {
    const key = this.connKeys.get(conn);
    if (key === undefined) return;
    this.connSessions.set(conn, claim.sid);
    // El rol VIGENTE de la sesión manda sobre el que se firmó en el token.
    const preferred = this.sessionRoles.get(claim.sid) ?? claim.role;
    const { role } = this.roles.rejoin(key, preferred);
    this.sendControl(conn, { type: 'role', role });
    this.broadcastRoles();
    this.bindSessionClients(conn, claim.sid, clientIds);
    this.issueSession(conn, claim.sid, role);
  }

  /**
   * ¿Puede este socket tomar un clientID que ahora mismo no tiene dueño?
   *
   * Si el ID no se soltó en esta sala, sí: es un clientID nuevo, o de alguien que se fue
   * hace tanto que ya ni se recuerda. Si se soltó, SOLO su credencial puede reclamarlo.
   * Eso es lo que deja trabajar al que reconecta (misma invitación, mismo doc) sin que
   * otro se le cuele encima por el hueco (BUG 012).
   *
   * Lo que NO se puede distinguir es a dos sockets de la MISMA credencial (una
   * invitación multiuso): para el servidor son la misma persona. Se documenta como
   * limitación conocida, igual que en la autoría de 011.
   */
  private puedeReclamar(id: number, conn: WsSocket): boolean {
    const anterior = this.liberados.get(id);
    // Nunca fue de nadie en esta sala: no hay a quién usurpare.
    if (anterior === undefined) return true;
    // Sala abierta: no hay credencial que distinguir; el código de sala es
    // toda la puerta que existe, y era el comportamiento de siempre.
    if (!this.hooks.isProtected()) return true;
    // Se lo llevó quien tenía la MISMA credencial: es su doc volviendo.
    // Se acepta tanto la sesión como la invitación: un cliente que aún no ha
    // recibido su token (o un peer de prueba) conserva el comportamiento de
    // siempre, y la sesión añade la identidad que la invitación no tenía.
    const actuales = this.credencialesDe(conn);
    return actuales.some((credential) => anterior.has(credential));
  }

  /**
   * Un clientID queda libre al irse quien lo tenía, y se recuerda PARA QUIÉN era: sin
   * ese recuerdo, el primero que llegue se lo queda y suplanta al que se fue (BUG 012).
   * Se tapan los más viejos para que no crezca sin límite: un ID soltado hace mucho ya
   * no lo va a reclamar nadie, y lo que se protege es el caso reciente.
   */
  private soltar(id: number, credenciales: readonly string[]): void {
    if (this.liberados.has(id)) return;
    this.liberados.set(id, new Set(credenciales.filter((c) => c !== '')));
    this.ordenLiberados.push(id);
    while (this.ordenLiberados.length > MAX_LIBERADOS) {
      const viejo = this.ordenLiberados.shift();
      if (viejo !== undefined) this.liberados.delete(viejo);
    }
  }

  addConn(
    conn: WsSocket,
    inviteId?: string,
    claim?: SessionClaim,
    clientIds: readonly number[] = [],
  ): void {
    this.conns.set(conn, new Set());
    const key = this.nextConnKey++;
    this.connKeys.set(conn, key);
    // La invitación sigue guardándose por compatibilidad, pero la credencial
    // estable es la SESIÓN: dos invitados con la misma invitación multiuso ya
    // no son la misma autoría.
    if (inviteId !== undefined && inviteId !== '') this.connInvites.set(conn, inviteId);
    const sid = claim?.sid ?? randomUUID();
    const preferred = claim ? (this.sessionRoles.get(claim.sid) ?? claim.role) : undefined;
    const { role } = claim
      ? this.roles.rejoin(key, preferred!)
      : this.roles.join(key);
    this.sendControl(conn, { type: 'role', role });
    this.issueSession(conn, sid, role);
    this.bindSessionClients(conn, sid, clientIds);
    // Si la sala tiene contraseña, el que entra ya la ha pasado; se le dice de
    // todas formas para que el panel pinte el candado y el productor sepa si
    // hay que ponerla.
    this.sendControl(conn, { type: 'roomAuth', protected: this.hooks.isProtected() });
    this.broadcastRoles();
    // El server también inicia el sync (modelo cliente-servidor de y-sync).
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(encoder, this.doc);
    conn.send(encoding.toUint8Array(encoder));
    // Presencia actual del room para el que entra.
    //
    // Solo la que el servidor reconoce como de ALGUIEN conectado. Volcar
    // `[...states.keys()]` a pelo entregaba al recién llegado TODO lo que hubiera
    // en el Awareness, incluida una presencia suplantada que el filtro de
    // replicación ya impedía repartir en vivo pero que se había quedado guardada
    // (S7). El estado espurio no debe entrar por la puerta de atrás: aquí se le
    // aplica la misma defensa que al observador.
    const states = this.awareness.getStates();
    const visibles = [...states.keys()].filter((id) => this.clientOwner.has(id));
    if (visibles.length > 0) {
      const aEncoder = encoding.createEncoder();
      encoding.writeVarUint(aEncoder, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(
        aEncoder,
        awarenessProtocol.encodeAwarenessUpdate(this.awareness, visibles),
      );
      conn.send(encoding.toUint8Array(aEncoder));
    }
  }

  handleMessage(conn: WsSocket, data: Uint8Array): void {
    try {
      const decoder = decoding.createDecoder(data);
      const messageType = decoding.readVarUint(decoder);
      switch (messageType) {
        case MESSAGE_SYNC: {
          // Sincroniza sin haber dicho qué entiende: es de antes de que se dijera.
          if (!this.versions.has(conn)) this.setVersion(conn, 1);
          const encoder = encoding.createEncoder();
          encoding.writeVarUint(encoder, MESSAGE_SYNC);
          syncProtocol.readSyncMessage(decoder, encoder, this.doc, conn);
          // Lo mandó quien aún no sabía que había entrado alguien de antes.
          if (this.notForAll) this.absorbLog();
          // step1 del cliente → respondemos step2 solo a él.
          if (encoding.length(encoder) > 1) {
            conn.send(encoding.toUint8Array(encoder));
          }
          break;
        }
        case MESSAGE_AWARENESS: {
          // Antes de decodificar: 64 KB es el tope de un update legítimo.
          if (data.byteLength > MAX_AWARENESS_BYTES) {
            console.warn(`[room ${this.code}] presencia gigante: se descarta`);
            break;
          }
          const update = decoding.readVarUint8Array(decoder);
          const permitido = this.ownsAwareness(conn, update);
          if (permitido === null) {
            console.warn(`[room ${this.code}] presencia con clientID ajeno: se descarta`);
            break;
          }
          awarenessProtocol.applyAwarenessUpdate(this.awareness, permitido, conn);
          break;
        }
        case MESSAGE_CONTROL: {
          if (data.byteLength > MAX_CONTROL_BYTES) {
            console.warn(`[room ${this.code}] control demasiado grande: se descarta`);
            break;
          }
          this.handleControl(conn, decoding.readVarString(decoder));
          break;
        }
        case MESSAGE_AUDIO: {
          if (data.byteLength > MAX_AUDIO_MESSAGE_BYTES) {
            console.warn(`[room ${this.code}] frame de audio demasiado grande: se descarta`);
            break;
          }
          const fiable = this.audioDeEmisorReal(conn, data);
          if (fiable !== null) this.broadcastExcept(conn, fiable);
          break;
        }
        default:
          break; // tipos desconocidos: se ignoran
      }
    } catch (err) {
      console.error(`[room ${this.code}] mensaje inválido:`, err);
    }
  }

  /**
   * El audio que se reparte, con la identidad REAL de quien lo manda.
   *
   * El streaming del master no se guarda (no es parte del proyecto), pero su campo
   * `from` es lo que le dice a quien escucha de quién es el audio que oye: es la
   * etiqueta del productor y el reloj del stream. El servidor solo miraba el tamaño
   * del paquete, así que un invitado podía mandar un trozo con el clientID del
   * PRODUCTOR y a todos les llegaba como suyo (medido en la tarjeta 014: el host
   * recibía audio con `claimedSender` = su propio ID vindo del socket del invitado).
   *
   * Aquí `from` se ata al socket: si es un clientID que este socket controla, el
   * paquete sale tal cual; si no, se reatribuye a un clientID suyo —el oyente que
   * sigue al productor oye el audio del QUE LO MANDA, no el que dice el paquete— y si
   * el socket no controla ninguno se descarta. Los streams legítimos de varios
   * invitados siguen funcionando con su identidad correcta: cada uno manda lo suyo.
   *
   * De paso el mensaje pasa por el lector del codec, así que un trozo mal formado o
   * de un tamaño disparatado ya no se reparte: antes solo se miraba el byteLength.
   *
   * @returns el mensaje a repartir, ya con su identidad correcta, o null si no vale.
   */
  private audioDeEmisorReal(conn: WsSocket, data: Uint8Array): Uint8Array | null {
    // El tamaño, como antes: un cliente roto —o listo— no llena la sala con un
    // trozo de diez minutos.
    if (data.byteLength > AUDIO_MAX_SAMPLES * 2 + 64) return null;
    const controlled = this.conns.get(conn);
    if (controlled === undefined || controlled.size === 0) return null;

    const decoder = decoding.createDecoder(data);
    decoding.readVarUint(decoder); // el tipo del mensaje, ya leído
    const chunk = readAudioChunkBody(decoder);
    if (chunk === null) return null; // codec o tamaño que no cuadran
    if (controlled.has(chunk.from)) return data;

    const propio = [...controlled][0]!;
    return encodeAudioChunk({ ...chunk, from: propio });
  }

  /**
   * ¿Puede este socket hablar de los clientID que trae su update de presencia?
   * Solo de los suyos. Un ID que ya pertenece a OTRO socket se descarta ANTES
   * de aplicarlo: sin esto, un invitado anunciaba presencia (nombre, color,
   * rol) con el clientID del productor, el servidor lo replicaba a todos y
   * además lo apuntaba como suyo. Los IDs libres se reclaman aquí mismo, para
   * que dos sockets no puedan reclamar el mismo a la vez.
   *
   * Devuelve el update YA FILTRADO con lo que este socket puede anunciar, o `null`
   * si no le queda nada. No devuelve un booleano porque «no aplica» y «aplica solo
   * parte» no son lo mismo: y-protocols manda varios estados en un mensaje, y con
   * un `false` se perdían también los legítimos que viajaban en el mismo paquete (S7).
   */
  private ownsAwareness(conn: WsSocket, update: Uint8Array): Uint8Array | null {
    const announcements = readAwarenessAnnouncements(update);
    if (!announcements) return null;
    const controlled = this.conns.get(conn);
    if (!controlled) return null;
    // Un socket anuncia SU clientID (y como mucho los de sus reconexiones).
    // Sin este tope un oyente metía 20 000 IDs y el mapa de dueños, la tabla
    // de roles y el Awareness del servidor crecían sin poder recuperarse.
    const nuevos = new Set<number>();
    for (const { client, empty } of announcements) {
      if (!empty && !controlled.has(client)) nuevos.add(client);
    }
    if (controlled.size + nuevos.size > MAX_CLIENTS_PER_CONN) return null;
    for (const { client } of announcements) {
      const owner = this.clientOwner.get(client);
      if (owner !== undefined && owner !== conn) return null;
    }
    let claimed = false;
    const permitidos = new Set<number>();
    for (const { client, empty } of announcements) {
      if (empty || this.clientOwner.has(client)) continue;
      // Un clientID LIBRE que se soltó no se lo queda cualquiera: solo su credencial
      // (ver `puedeReclamar`). Sin esta línea el filtro del observer llegaba tarde:
      // aquí el id ya quedaba apuntado a este socket como suyo, y la suplantación se
      // colaba igual (BUG 012).
      if (!this.puedeReclamar(client, conn)) continue;
      this.clientOwner.set(client, conn);
      controlled.add(client);
      // La sesión recuerda qué clientID eran suyos: es lo que le deja
      // recuperarlos al reconectar sin abrir la puerta a los de otra sesión.
      const sid = this.connSessions.get(conn);
      if (sid !== undefined) {
        let owned = this.sessionClients.get(sid);
        if (!owned) {
          owned = new Set();
          this.sessionClients.set(sid, owned);
        }
        owned.add(client);
      }
      // Ya es de alguien vivo otra vez: se olvida el recuerdo de la liberación.
      this.liberados.delete(client);
      claimed = true;
    }
    if (claimed) this.broadcastRoles();
    // Lo que NO se concede no se anuncia, y además no se guarda. Antes se anunciaba
    // igual: `continue` saltaba al siguiente cliente, pero el mensaje entero se
    // aplicaba igual después, así que el estado falso acababa en el Awareness del
    // servidor. De ahí salían los tres síntomas que quedaban (S7): un recién llegado
    // se lo llevaba entero en el volcado de `addConn`, sobrevivía al reaper de
    // y-protocols mientras el impostor lo refrescara, y —peor— cuando volvía su
    // dueño, y-protocols no protege un estado local de otro remoto con reloj mayor
    // que si sea `null`, así que su presencia se pisaba y su renovación de 15 s
    // reemitía el estado falso con un reloj que el servidor aceptaba.
    for (const { client } of announcements) {
      if (controlled.has(client)) permitidos.add(client);
    }
    return filtrarAwareness(update, permitidos);
  }

  removeConn(conn: WsSocket): void {
    const controlled = this.conns.get(conn);
    if (!controlled) return;
    this.conns.delete(conn);
    // La credencial se lee ANTES de olvidarla: es la que se queda atada a los IDs que
    // se sueltan, para que solo su dueño pueda recuperarlos (BUG 012).
    const credencial = this.credencialesDe(conn);
    for (const client of controlled) {
      this.clientOwner.delete(client);
      this.soltar(client, credencial);
    }
    if (controlled.size > 0) {
      awarenessProtocol.removeAwarenessStates(this.awareness, [...controlled], null);
    }
    const key = this.connKeys.get(conn);
    this.connKeys.delete(conn);
    // La invitación se olvida con el socket, pero la SESIÓN no: es lo que
    // permite que el mismo autor, al reconectar, siga pudiendo deshacer lo suyo
    // y recuperar sus clientID (S7/S10).
    this.connInvites.delete(conn);
    this.connSessions.delete(conn);
    if (this.versions.delete(conn)) this.updateVersion();
    if (key === undefined) return;
    const { promoted } = this.roles.leave(key);
    if (promoted !== null) {
      for (const [socket, other] of this.connKeys) {
        if (other === promoted) this.sendControl(socket, { type: 'role', role: 'productor' });
      }
      console.log(`[room ${this.code}] el mando pasa a la conexión ${promoted}`);
    }
    if (this.conns.size > 0) this.broadcastRoles();
  }

  /**
   * La poda de la autoría ya NO vive aquí, y el motivo está escrito porque la
   * versión que había era código muerto que parecía vivo.
   *
   * Leía `meta.get('project')`, y en el Y.Doc no existe tal clave: el proyecto
   * viaja en `meta.snapshot`, y solo se escribe al arrancar y al compactar. O sea
   * que la lectura devolvía `undefined`, la guarda de la línea siguiente cortaba y
   * el índice no borraba NUNCA —medido con una sonda sobre `Map.prototype.delete`:
   * 20 altas y 20 bajas de canal, cero `delete`—. El test que la acompaña pasaba
   * por vacuidad, porque afirmaba sobre la misma clave inexistente.
   *
   * Y cambiar `'project'` por `'snapshot'` no lo arregla, por un motivo que sale de
   * la propia forma del dato: el snapshot va DETRÁS del log (no se escribe en cada
   * cambio), así que al podar con él se borrarían autoría de entidades que sí
   * existen, y el primer `restore*` propio del invitado caería en "como invitado no
   * puedes borrar pistas ni patrones". Comprobado, no deducido.
   *
   * La poda que sí funciona es por BAJA ACEPTADA, en el recorrido de las entradas:
   * cuando el servidor concede un comando que borra, esa entidad ya no existe y su
   * autoría se suelta en el sitio donde ya se sabe eso. Es O(1) por borrado, no
   * puede perder la autoría de una entidad viva, y un `restore*` vuelve a
   * registrarla porque `collectCreations` ya la recorre.
   */
  get empty(): boolean {
    return this.conns.size === 0;
  }

  persist(): void {
    mkdirSync(roomsDir, { recursive: true });
    // Escritura atómica: a un temporal y rename. Un crash a mitad de escritura
    // no deja un .bin truncado que luego brickee la sala.
    const file = roomFile(this.code);
    const tmp = `${file}.tmp`;
    const gen = ++this.writeGen;
    writeFileSync(tmp, Y.encodeStateAsUpdate(this.doc));
    renameSync(tmp, file);
    this.renamedGen = gen;
    this.dirtySince = null;
  }

  /**
   * Programa el guardado tras un cambio: `debounceMs` de calma o, como tarde,
   * `maxWaitMs` desde el primer cambio pendiente.
   */
  private schedulePersist(): void {
    const now = Date.now();
    if (this.dirtySince === null) this.dirtySince = now;
    if (this.persistTimer !== null) clearTimeout(this.persistTimer);
    const limite = this.dirtySince + persistTiming.maxWaitMs - now;
    const delay = Math.max(0, Math.min(persistTiming.debounceMs, limite));
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.persistAsync();
    }, delay);
  }

  /**
   * Guardado periódico SIN bloquear el proceso con la escritura (hasta los
   * 64 MB de samples más el proyecto): se codifica en el hilo —Yjs no se puede
   * leer desde otro— y el disco se hace con `fs.promises`. Nunca hay dos
   * escrituras de la misma sala a la vez, y una instantánea más vieja que la
   * que ya está en disco (el guardado síncrono del cierre) no la pisa.
   */
  private async persistAsync(): Promise<void> {
    if (this.destroyed) return;
    if (this.writing) {
      this.dirtyWhileWriting = true;
      return;
    }
    this.writing = true;
    this.dirtySince = null;
    const gen = ++this.writeGen;
    const file = roomFile(this.code);
    // Su propio temporal (el síncrono usa `.bin.tmp`): nunca hay dos asíncronas
    // de la misma sala a la vez, y si el proceso cae a mitad, el barrido de
    // arranque lo recoge como cualquier `.bin.tmp`.
    const tmp = join(roomsDir, `${this.code}.async.bin.tmp`);
    try {
      mkdirSync(roomsDir, { recursive: true });
      await writeFile(tmp, Y.encodeStateAsUpdate(this.doc));
      if (gen > this.renamedGen) {
        renameSync(tmp, file);
        this.renamedGen = gen;
      } else {
        unlinkSync(tmp);
      }
    } catch (err) {
      console.error(`[room ${this.code}] no se pudo guardar:`, err);
      try {
        unlinkSync(tmp);
      } catch {
        // no llegó a crearse
      }
    } finally {
      this.writing = false;
    }
    if (this.dirtyWhileWriting && !this.destroyed) {
      this.dirtyWhileWriting = false;
      this.schedulePersist();
    }
  }

  destroy(): void {
    this.destroyed = true;
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    // El candado de invitaciones es global y sobrevive a la sala: sin esto, una
    // sala por código deja su entrada para siempre.
    inviteLocks.delete(this.code);
    this.awareness.destroy();
    this.doc.destroy();
  }

  /** Un mensaje de control a una conexión concreta. */
  private sendControl(conn: WsSocket, message: Parameters<typeof encodeControl>[0]): void {
    if (conn.readyState === WsSocket.OPEN) conn.send(encodeControl(message));
  }

  /** La tabla de roles por clientID de Yjs (lo que la UI sabe pintar). */
  private broadcastRoles(): void {
    const table: Record<string, CollabRole> = {};
    for (const [conn, key] of this.connKeys) {
      const role = this.roles.get(key);
      if (!role) continue;
      for (const client of this.conns.get(conn) ?? []) table[String(client)] = role;
    }
    this.broadcast(encodeControl({ type: 'roles', roles: table }));
  }

  /** Apunta qué entiende un socket y, si con él cambia la sala, se lo dice a todos. */
  private setVersion(conn: WsSocket, version: number): void {
    this.versions.set(conn, version);
    if (!this.updateVersion()) this.sendControl(conn, { type: 'roomVersion', commands: this.version });
  }

  /** Recalcula con qué versión se habla. true = ha cambiado, y ya lo sabe toda la sala. */
  private updateVersion(): boolean {
    const version = Math.min(COMMANDS_VERSION, ...this.versions.values());
    if (version === this.version) return false;
    const lower = version < this.version;
    this.version = version;
    this.broadcast(encodeControl({ type: 'roomVersion', commands: version }));
    // Quien acaba de llegar se saltaría lo del log que no conoce: recibe la base.
    if (lower && this.logShadow.some((entry) => !this.forAll(entryCommand(entry)))) this.absorbLog();
    return true;
  }

  /** ¿Entienden este comando todos los que están? Lo que ni siquiera es un comando no lo aplica nadie. */
  private forAll(cmd: Command | null): boolean {
    return cmd === null || understood(cmd, this.version);
  }

  /** El log, dentro de la base que carga quien entra (ver `compactForOlder`). */
  private absorbLog(): void {
    this.notForAll = false;
    if (compactForOlder(this.doc, ROLE_ENFORCER)) this.rebuildLogShadow();
  }

  /** Petición de control de un cliente: reparto de roles y puerta de la sala. */
  private handleControl(conn: WsSocket, json: string): void {
    const message = parseControl(json);
    if (!message) return;
    if (message.type === 'hello') {
      this.setVersion(conn, message.commands);
      return;
    }
    if (message.type === 'resume') {
      const claim = verifySession(message.token, this.code);
      if (!claim) {
        this.sendControl(conn, { type: 'sessionExpired' });
        return;
      }
      this.resumeSession(conn, claim, message.clientIds);
      return;
    }
    if (message.type === 'setPassword') {
      this.handleSetPassword(conn, message.auth);
      return;
    }
    if (message.type === 'createInvite') {
      void this.handleCreateInvite(conn, message.ttlMs, message.uses);
      return;
    }
    if (message.type === 'revokeInvite') {
      this.handleRevokeInvite(conn, message.id);
      return;
    }
    if (message.type !== 'setRole') return;
    const by = this.connKeys.get(conn);
    if (by === undefined) return;
    // El destino viaja como clientID de Yjs (es lo que la UI conoce).
    const target = this.clientOwner.get(message.client);
    const targetKey = target === undefined ? undefined : this.connKeys.get(target);
    if (targetKey === undefined) return;
    if (!this.roles.setRole(by, targetKey, message.role)) {
      this.sendControl(conn, denied(
        'No puedes cambiar ese rol (o dejarías la sala sin productor).',
        "You can't change that role (or the room would be left without a producer).",
      ));
      return;
    }
    if (target) {
      this.sendControl(target, { type: 'role', role: message.role });
      // Token nuevo con el rol nuevo: si esa persona reconecta, el token viejo
      // no le devuelve el permiso que acaba de perder.
      const targetSid = this.connSessions.get(target);
      if (targetSid !== undefined) this.issueSession(target, targetSid, message.role);
    }
    this.broadcastRoles();
    console.log(`[room ${this.code}] rol de ${message.client} → ${message.role}`);
  }

  /**
   * Poner o quitar la contraseña de la sala. Es cosa del PRODUCTOR y lo juzga
   * el servidor con el rol que él reparte, igual que el resto: un invitado que
   * mande este mensaje a mano no cambia la puerta de nadie.
   */
  private handleSetPassword(conn: WsSocket, record: RoomAuthRecord | null): void {
    const by = this.connKeys.get(conn);
    if (by === undefined || !this.roles.isProducer(by)) {
      this.sendControl(conn, denied(
        'Solo el productor cambia la contraseña de la sala.',
        'Only the producer can change the room password.',
      ));
      return;
    }
    this.hooks.setPassword(record);
    // Los que ya están dentro NO se echan: cambiar la cerradura vale para el
    // que llame a partir de ahora (echar a la sala entera por cambiar la
    // contraseña sería una forma rara de perder el trabajo de todos).
    this.broadcast(encodeControl({ type: 'roomAuth', protected: record !== null }));
    console.log(
      `[room ${this.code}] contraseña ${record === null ? 'quitada' : 'puesta'} por el productor`,
    );
  }

  /** Solo el productor toca las llaves de la sala. Devuelve si puede seguir. */
  private guardProducer(conn: WsSocket, what: string, whatEn: string): boolean {
    const by = this.connKeys.get(conn);
    if (by !== undefined && this.roles.isProducer(by)) return true;
    this.sendControl(conn, denied(`Solo el productor ${what}.`, `Only the producer ${whatEn}.`));
    return false;
  }

  /** Manda al que pregunta la lista de invitaciones vivas (sin nada con que entrar). */
  private sendInvites(conn: WsSocket): void {
    this.sendControl(conn, { type: 'invites', list: this.hooks.invites().map(publicInvite) });
  }

  /**
   * Crea una invitación y devuelve el token UNA vez.
   *
   * El servidor guarda el hash, así que este es el único momento en el que el
   * secreto existe fuera de quien lo va a usar: si se pierde, se revoca y se
   * hace otra. Va solo al que la pidió, no a la sala.
   */
  private async handleCreateInvite(conn: WsSocket, ttlMs: number, uses: number): Promise<void> {
    if (!this.guardProducer(conn, 'crea invitaciones', 'creates invitations')) return;
    if (!this.hooks.isProtected()) {
      this.sendControl(conn, denied(
        'Ponle contraseña a la sala primero: sin puerta, entra quien sepa el código.',
        'Set a room password first: without a lock, anyone with the code gets in.',
      ));
      return;
    }
    // Leer → await(hash) → escribir va DENTRO del candado de la sala: dos
    // «Invitar» en el mismo tick entregaban dos tokens y solo uno quedaba
    // guardado (el otro nacía muerto), y una escritura tardía podía devolver al
    // archivo una invitación ya consumida.
    await withInviteLock(this.code, async () => {
      const live = this.hooks.invites();
      if (live.length >= INVITE_MAX_PER_ROOM) {
        this.sendControl(conn, denied(
          `Ya hay ${live.length} invitaciones vivas: revoca alguna antes.`,
          `There are already ${live.length} live invitations: revoke one first.`,
        ));
        return;
      }
      try {
        const fresh = newInviteToken();
        const by = this.connKeys.get(conn);
        const record = await makeInviteRecord(
          fresh,
          ttlMs,
          uses,
          by === undefined ? 'productor' : String(by),
          Date.now(),
        );
        if (!this.hooks.setInvites([...live, record])) {
          this.sendControl(conn, denied('No se pudo guardar la invitación.', "The invitation couldn't be saved."));
          return;
        }
        this.sendControl(conn, {
          type: 'inviteCreated',
          token: fresh.token,
          expiresAt: record.expiresAt,
          uses: record.uses,
        });
        this.sendInvites(conn);
        console.log(
          `[room ${this.code}] invitación creada (${record.uses} uso(s), caduca en ` +
            `${Math.round((record.expiresAt - Date.now()) / 60000)} min)`,
        );
      } catch (err) {
        console.error(`[room ${this.code}] no se pudo crear la invitación:`, err);
        this.sendControl(conn, denied('No se pudo crear la invitación.', "The invitation couldn't be created."));
      }
    });
  }

  private handleRevokeInvite(conn: WsSocket, id: string): void {
    if (!this.guardProducer(conn, 'revoca invitaciones', 'revokes invitations')) return;
    // Bajo el MISMO candado que crear: leer → filtrar → escribir sin él dejaba
    // resucitar una invitación revocada si un alta concurrente terminaba
    // después con la lista vieja.
    void withInviteLock(this.code, async () => {
      const live = this.hooks.invites();
      this.hooks.setInvites(live.filter((r) => r.id !== id));
      this.sendInvites(conn);
      console.log(`[room ${this.code}] invitación ${id} revocada`);
    });
  }

  /** Relee el log entero a la copia autoritativa y a su índice de claves. */
  private rebuildLogShadow(): void {
    this.logShadow = this.doc.getArray<RawLogEntry>('commands').toArray();
    this.logKeys = new Set();
    for (const entry of this.logShadow) {
      const clave = claveDeEntrada(entry);
      if (clave !== null) this.logKeys.add(clave);
    }
  }

  /**
   * Juzga las entradas nuevas del log y RETIRA las que el rol de su emisor no
   * permite. Borrarlas es una operación normal del CRDT: converge en todos los
   * clientes, y el que las mandó re-deriva su estado y se queda como la sala.
   */
  private enforceRoles(event: Y.YArrayEvent<RawLogEntry>, from: WsSocket | undefined): void {
    const log = this.doc.getArray<RawLogEntry>('commands');
    const senderRole = this.roles.roleOf(from === undefined ? undefined : this.connKeys.get(from));
    // A quién se le atribuye lo que ENTRA por este socket (el creador real, para
    // el registro de dueños). Se usa el socket que inserta, no el `client` que
    // diga la entrada.
    const entrantKey = from === undefined ? undefined : this.connKeys.get(from);
    // QUIÉN es el autor de lo que entra por este socket, como conjunto de
    // credenciales: la sesión (estable entre reconexiones) y la invitación
    // (compatibilidad con clientes que aún no han guardado su token). Se usa el
    // socket que inserta, no el `client` que diga la entrada.
    const autorKeys =
      from === undefined ? [] : this.credencialesDe(from);
    const offenders: { index: number; reason: string; reasonEn: string; type: string }[] = [];

    // Borrar entradas del log solo lo hace legítimamente el compactador
    // (productor) al hacer snapshot. Un no-productor que borre entradas destruye
    // trabajo comprometido (y fuerza replays en cadena): se restaura el log
    // entero desde la copia autoritativa, que conserva el orden. Se hace ANTES de
    // juzgar inserciones porque deja el log como estaba.
    if (event.changes.deleted.size > 0 && senderRole !== 'productor' && from !== undefined) {
      console.warn(`[room ${this.code}] borrado de log de un no-productor: se restaura`);
      this.doc.transact(() => {
        log.delete(0, log.length);
        log.insert(0, this.logShadow.map((e) => ({ ...e })));
      }, ROLE_ENFORCER);
      this.sendControl(from, denied(
        'Solo el productor puede compactar el log.',
        'Only the producer can compact the log.',
        'delete',
      ));
      return;
    }

    // Solo se juzga lo que ENTRA en esta transacción, recorriendo el delta. Lo
    // que ya estaba no se vuelve a mirar, y esto sustituye a la lista de
    // "entradas ya vistas" que había antes: aquella se indexaba por
    // `client:seq`, dos campos que escribe el cliente, así que repetir una
    // clave ya usada saltaba la validación entera.
    let index = 0;
    const insertados = new Set<number>();
    const entrantes: RawLogEntry[] = [];
    for (const part of event.changes.delta) {
      if (part.retain !== undefined) {
        index += part.retain;
        continue;
      }
      // Un borrado no ocupa sitio en el estado nuevo: no mueve el índice.
      if (part.insert === undefined) continue;
      const inserted = Array.isArray(part.insert) ? (part.insert as RawLogEntry[]) : [];
      for (const entry of inserted) {
        insertados.add(index);
        entrantes.push(entry);
        const role = this.roleForEntry(entry, from, senderRole);
        const cmd = entryCommand(entry);
        // ownCreation lo decide el SERVIDOR: ¿los ids que borra los creó ESTE
        // autor? Nunca se lee entry.own (lo escribe el cliente).
        let ownCreation = false;
        if (cmd) {
          const dels = collectTrackDeletions(cmd);
          ownCreation =
            dels.length > 0 &&
            dels.every((id) => {
              const dueños = this.ownCreations.get(id);
              return dueños !== undefined && autorKeys.some((key) => dueños.has(key));
            });
        }
        const verdict = checkEntry(entry, role, ownCreation);
        if (!verdict.allowed) {
          const raw = entry.cmd as { type?: unknown } | undefined;
          // El motivo, en los dos idiomas: se vuelve a juzgar SOLO lo rechazado.
          const motivo = enLosDos(
            () =>
              checkEntry(entry, role, ownCreation).reason ??
              tr('Tu rol no permite ese cambio.', "Your role doesn't allow that change."),
          );
          offenders.push({
            index,
            reason: motivo.es,
            reasonEn: motivo.en,
            type: typeof raw?.type === 'string' ? raw.type : '?',
          });
        } else if (cmd) {
          if (!this.forAll(cmd)) this.notForAll = true;
          // Entrada ACEPTADA. Primero lo que borra, después lo que crea.
          //
          // Lo que borra es lo que suelta la autoría (S10, la parte que quedaba
          // abierta): la entidad ya no existe, así que su autoría no puede volver a
          // legitimar un `own: true` sobre ella, y el índice tiene que soltarla o
          // crece una entrada por entidad creada, para siempre.
          //
          // Y el orden importa: en un lote que quita y vuelve a poner el MISMO id,
          // gana lo que crea, porque al final la entidad existe y existe por este
          // comando.
          for (const id of collectTrackDeletions(cmd)) this.ownCreations.delete(id);
          if (entrantKey !== undefined) {
            // Se apunta lo que crea bajo su autor, para poder juzgar después si un
            // borrado suyo con `own` es legítimo.
            for (const id of collectCreations(cmd)) {
              let dueños = this.ownCreations.get(id);
              if (!dueños) {
                dueños = new Set();
                this.ownCreations.set(id, dueños);
              }
              for (const key of autorKeys) dueños.add(key);
            }
          }
        }
        index++;
      }
    }

    // La clave de idempotencia se juzga DESPUÉS del recorrido, sobre el log ya
    // insertado: hay que compararla con las entradas que ya estaban. Si todo entró
    // al final, esas son `logKeys`; si algo se coló en medio (ediciones cruzadas),
    // el orden cuenta y hace falta una pasada entera (ver `clavesQueNoEntran`).
    const previas = this.logShadow.length;
    const alFinal =
      event.changes.deleted.size === 0 &&
      previas + entrantes.length === log.length &&
      // La primera que entra (el conjunto va en orden) cae justo detrás de lo que había.
      (entrantes.length === 0 || insertados.values().next().value === previas);
    for (const mala of this.clavesQueNoEntran(insertados, from, alFinal ? entrantes : null)) {
      offenders.push({ index: mala.index, reason: mala.reason, reasonEn: mala.reasonEn, type: mala.type });
    }

    if (offenders.length > 0) {
      // De atrás hacia delante: borrar por índice mueve lo que viene después. Se
      // ordena por índice (y no solo se invierte) porque las claves se juzgan
      // después del recorrido y podrían venir en cualquier orden.
      const porIndice = [...new Set(offenders.map((o) => o.index))].sort((a, b) => b - a);
      this.doc.transact(() => {
        for (const indice of porIndice) log.delete(indice, 1);
      }, ROLE_ENFORCER);
      for (const offender of offenders) {
        console.warn(`[room ${this.code}] retirado del log: ${offender.type} (${offender.reason})`);
        if (from) {
          this.sendControl(from, denied(offender.reason, offender.reasonEn, offender.type));
        }
      }
    }
    // La copia autoritativa refleja el log ya depurado (con las inserciones
    // aceptadas y sin las retiradas). Desde aquí se restaura si alguien borra.
    if (alFinal && offenders.length === 0) this.logShadow.push(...entrantes);
    else this.rebuildLogShadow();
  }

  /**
   * Las entradas insertadas ahora que NO deben entrar en el log (BUG 015).
   *
   * Dos reglas, y las dos son sobre el `client:seq` de la entrada, que escribe el
   * cliente:
   *
   * - CLAVE REPETIDA. Con una clave repetida, quien ya estaba dentro había aplicado la
   *   primera y se saltaba la segunda, mientras que quien entraba tarde se las aplicaba
   *   las dos: la misma sala acababa con dos proyectos distintos según cuándo se
   *   entrara (medido: tempo 150 para uno, 160 para otro), y guardar o exportar
   *   dependía del cliente. Gana la PRIMERA, que es la regla que ya siguen los que van
   *   aplicando, y el log la deja escrita para todos.
   * - FIRMA DE OTRO. Si el `client` de la entrada es un clientID que tiene otro socket
   *   vivo, la entrada viene firmada con la identidad de otro: el mismo agujero que en
   *   la presencia (BUG 012), y por el mismo motivo se retira en vez de aceptarse.
   *
   * Solo se juzga lo que entra AHORA: lo que ya estaba en el log no se re-mira (una sala
   * que arrastra duplicados de antes se limpia sola al compactar, y reescribir historia
   * sería peor que dejarla).
   *
   * `alFinal` son las entradas nuevas cuando TODAS van detrás de lo que ya había:
   * se juzgan contra `logKeys` (que se queda con sus claves) sin recorrer el log.
   */
  private clavesQueNoEntran(
    insertados: ReadonlySet<number>,
    from: WsSocket | undefined,
    alFinal: readonly RawLogEntry[] | null,
  ): { index: number; reason: string; reasonEn: string; type: string }[] {
    const vistas = alFinal === null ? new Set<string>() : this.logKeys;
    const base = alFinal === null ? 0 : this.logShadow.length;
    const malas: { index: number; reason: string; reasonEn: string; type: string }[] = [];
    const marcar = (i: number, reason: string, reasonEn: string, entry: RawLogEntry): void => {
      const raw = entry.cmd as { type?: unknown } | undefined;
      malas.push({
        index: i,
        reason,
        reasonEn,
        type: typeof raw?.type === 'string' ? raw.type : '?',
      });
    };
    const mirar = alFinal ?? this.doc.getArray<RawLogEntry>('commands').toArray();
    mirar.forEach((entry, desde) => {
      const i = base + desde;
      const clave = claveDeEntrada(entry);
      const esNueva = insertados.has(i);
      if (clave === null) {
        // Sin clave no hay idempotencia que respetar: dos entradas así compartirían
        // clave y una taparía a la otra, así que la que entra se retira.
        if (esNueva) marcar(i, 'La entrada no tiene una clave válida.', "The entry doesn't have a valid key.", entry);
        return;
      }
      if (!esNueva) {
        vistas.add(clave);
        return;
      }
      if (vistas.has(clave)) {
        marcar(
          i,
          'Esa entrada del registro ya estaba: no se aplica dos veces.',
          'That log entry was already there: it is not applied twice.',
          entry,
        );
        return;
      }
      vistas.add(clave);
      if (from !== undefined) {
        const dueno = this.clientOwner.get(Number((entry as { client: number }).client));
        if (dueno !== undefined && dueno !== from) {
          marcar(
            i,
            'La entrada viene firmada con el clientID de otro.',
            "The entry is signed with someone else's clientID.",
            entry,
          );
        }
      }
    });
    return malas;
  }

  /**
   * Con qué rol se juzga una entrada concreta.
   *
   * Manda el socket por el que ENTRA. Si además dice venir de otro cliente que
   * está en la sala —Yjs reenvía lo que a uno le llegó, así que pasa de
   * verdad—, se aplica el más restringido de los dos: el reenvío legítimo
   * sigue funcionando y "firmo con el clientID del productor" deja de servir.
   */
  private roleForEntry(
    entry: RawLogEntry,
    from: WsSocket | undefined,
    senderRole: CollabRole,
  ): CollabRole {
    const client = typeof entry.client === 'number' ? entry.client : undefined;
    const owner = client === undefined ? undefined : this.clientOwner.get(client);
    if (owner === undefined || owner === from) return senderRole;
    return strictestRole(senderRole, this.roles.roleOf(this.connKeys.get(owner)));
  }

  /**
   * El snapshot de `meta` es el proyecto que carga todo el que entra: solo lo
   * toca un productor. Lo que escriba otro se REVIERTE al valor anterior (o se
   * borra, si la clave no existía), que es lo mismo que se hace con el log.
   *
   * Y aunque lo escriba un productor, un snapshot que no parsea se rechaza
   * igual: compactar desde el cliente es legítimo, pero `parseProject` es
   * estricto con la forma y una base rota deja la sala inentrable para todos.
   *
   * Quién compacta es cosa del cliente, pero desde aquí queda dicho: el que
   * escriba el snapshot sin ser productor, no lo escribe.
   */
  private enforceMeta(
    event: Y.YMapEvent<string | number>,
    from: WsSocket | undefined,
  ): void {
    const role = this.roles.roleOf(from === undefined ? undefined : this.connKeys.get(from));
    const meta = this.doc.getMap<string | number>('meta');
    const keys = [...event.changes.keys.entries()];
    if (keys.length === 0) return;

    const toRevert: { key: string; action: string; oldValue: unknown }[] = [];
    let invalidSnapshot = false;
    for (const [key, change] of keys) {
      if (role !== 'productor') {
        toRevert.push({ key, action: change.action, oldValue: change.oldValue });
        continue;
      }
      if (key === 'snapshot' && change.action !== 'delete' && !isProjectSnapshot(meta.get(key))) {
        toRevert.push({ key, action: change.action, oldValue: change.oldValue });
        invalidSnapshot = true;
      }
    }
    if (toRevert.length === 0) return;

    this.doc.transact(() => {
      for (const { key, action, oldValue } of toRevert) {
        if (action === 'add') meta.delete(key);
        else if (oldValue !== undefined) meta.set(key, oldValue as string | number);
      }
    }, ROLE_ENFORCER);
    console.warn(`[room ${this.code}] revertido en meta: ${toRevert.map(({ key }) => key).join(', ')}`);
    if (from) {
      this.sendControl(from, invalidSnapshot
        ? denied(
          'Ese snapshot no es un proyecto válido: se mantiene la base anterior.',
          "That snapshot isn't a valid project: the previous base is kept.",
          'snapshot',
        )
        : denied(
          'Solo el productor puede reescribir la base del proyecto.',
          'Only the producer can rewrite the project base.',
          'snapshot',
        ));
    }
  }

  /**
   * Hace cumplir los topes de samples server-side: cada asset ≤ MAX_ASSET_BYTES
   * y la suma de la sala ≤ MAX_ROOM_ASSET_BYTES. Lo que se pase se BORRA del map
   * (no se guarda ni se replica). Los topes por-emisor no bastan: un cliente
   * modificado los ignora.
   *
   * Desde v3.11 aquí también se mira la FORMA y el ROL:
   * - un valor sin `bytes` (o con hash/name que no son texto) es un asset
   *   malformado que tumbaba el scan de TODOS los peers; se borra igual que lo
   *   que se pasa de tamaño.
   * - publicar muestras es editar: el oyente no publica. El rol lo reparte este
   *   servidor, no lo declara el cliente.
   */
  private enforceAssets(event: Y.YMapEvent<SampleAsset>, from: WsSocket | undefined): void {
    const assets = this.doc.getMap<SampleAsset>('assets');
    const cambios = [...event.changes.keys.entries()];
    // Los borrados se juzgan TAMBIÉN. Antes se filtraban con
    // `action !== 'delete'` y llegaban ya aplicados al doc: un oyente podía
    // borrar el audio de toda la sala sin que nadie lo rechazara ni quedara copia
    // para devolverlo (BUG 013).
    const borrados = cambios.filter(([, c]) => c.action === 'delete').map(([key]) => key);
    const changed = cambios.filter(([, c]) => c.action !== 'delete');
    if (borrados.length === 0 && changed.length === 0) return;

    const senderRole = this.roles.roleOf(from === undefined ? undefined : this.connKeys.get(from));
    const esOyente = senderRole === 'oyente';
    const toDelete = new Set<string>();
    const toRestore = new Map<string, SampleAsset>();
    const malformed: string[] = [];

    // Un hash es la IDENTIDAD del contenido: los bytes que se publican tienen que
    // SER los que ese hash dice ser, y no se pueden cambiar después (BUG 055). Antes
    // esto solo se juzgaba para el oyente, de modo que un INVITADO podía sustituir
    // `assets[sha1(A)]` por otros bytes de la misma forma y tamaño: el cliente que
    // ya tenía el sample se quedaba con A (solo se avisa una vez por hash) y uno
    // que entraba tarde cargaba B con el MISMO SampleRef —mismo proyecto y mismo
    // hash, distinto audio—, con una diferencia real de 0.1759 entre ambos.
    //
    // Para TODOS los roles, y en dos tiempos:
    //  - si contradice la identidad, se devuelve el original si sigue en la sombra
    //    (`toRestore`); si ya no está —alguien lo borró antes—, no hay nada sano que
    //    devolver y la entrada impostora se retira (`toDelete`). Así tampoco vale
    //    borrar el sample y republicar otro audio bajo el mismo hash.
    //  - si la contradice y NO se puede corregir, tampoco se memoriza: la huella
    //    guardada es la del contenido bueno, no la del que entró manipulado.
    // Republicar el mismo archivo sí es idempotente (mismos bytes, misma
    // correspondencia) y un hash nuevo con sus bytes correspondientes entra normal.
    for (const [key] of changed) {
      const entrante = assets.get(key);
      if (entrante === undefined || !isSampleAsset(entrante)) continue;
      if (!contradiceIdentidad(key, entrante.bytes, this.assetDigests)) {
        this.assetDigests.set(key, huellaDe(entrante.bytes));
        continue;
      }
      const guardado = this.assetShadow.get(key);
      if (guardado !== undefined) toRestore.set(key, guardado);
      else toDelete.add(key);
      if (!this.assetRewrites.has(key)) {
        this.assetRewrites.add(key);
        console.warn(
          `[room ${this.code}] asset ${key.slice(0, 12)}: se rechazan bytes que no corresponden a su hash; ` +
            (guardado !== undefined
              ? 'se conservan los originales.'
              : 'el original ya no está, así que la entrada se retira.'),
        );
      }
    }

    if (esOyente) {
      // Un oyente tampoco puede borrar ni reemplazar audio compartido.
      // Se restaura desde la copia autoritativa:
      //  - un borrado, o un REEMPLAZO de algo que ya existía → se devuelve el
      //    valor bueno (borrar el asset entero excedería la restricción del rol y
      //    dejaría al resto de la sala sin ese audio);
      //  - un alta colada, que no tiene a qué volver → se borra.
      // Sin copia (un id que el servidor no conoce) no hay nada que devolver, y
      // tampoco se inventa.
      for (const key of borrados) {
        const guardado = this.assetShadow.get(key);
        if (guardado !== undefined) toRestore.set(key, guardado);
      }
      for (const [key] of changed) {
        const guardado = this.assetShadow.get(key);
        if (guardado !== undefined) toRestore.set(key, guardado);
        else toDelete.add(key);
      }
    } else {
      for (const key of borrados) {
        this.assetShadow.delete(key);
        // El digest y el aviso de reescritura son memoria POR CLAVE: si no se
        // sueltan al borrar el asset, publicar y borrar claves únicas (un
        // asset de 0 bytes pasaba la validación) crecía sin límite.
        this.assetDigests.delete(key);
        this.assetRewrites.delete(key);
      }
      for (const [key] of changed) {
        const asset = assets.get(key);
        if (asset !== undefined && !isSampleAsset(asset)) {
          toDelete.add(key);
          malformed.push(key);
          continue;
        }
        if (asset && asset.bytes.byteLength > MAX_ASSET_BYTES) toDelete.add(key);
      }
    }

    // 2) El tope de sala: si el total lo supera, se quitan los recién añadidos
    //    (los de ESTA transacción) hasta bajar de él, sin tocar lo que ya estaba.
    let total = 0;
    for (const [key, asset] of assets.entries()) {
      if (toDelete.has(key) || !isSampleAsset(asset)) continue;
      total += asset.bytes.byteLength;
    }
    if (total > MAX_ROOM_ASSET_BYTES) {
      for (const [key] of changed) {
        if (total <= MAX_ROOM_ASSET_BYTES) break;
        if (toDelete.has(key)) continue;
        const value = assets.get(key);
        if (!isSampleAsset(value)) continue;
        total -= value.bytes.byteLength;
        toDelete.add(key);
      }
    }
    if (toDelete.size === 0 && toRestore.size === 0) {
      // No hay nada que juzgar, pero lo que entró es legítimo y la copia
      // autoritativa tiene que reflejarlo (es lo que se restauraría).
      this.refreshAssetShadow();
      return;
    }

    this.doc.transact(() => {
      for (const key of toDelete) assets.delete(key);
      // El borrado se revierte en la MISMA transacción con el valor bueno: al
      // ser la MISMA referencia, los bytes no se copian.
      for (const [key, value] of toRestore) assets.set(key, value);
    }, ROLE_ENFORCER);
    if (toRestore.size > 0) {
      console.warn(
        `[room ${this.code}] samples alterados por un ${senderRole}: se restauran (${[
          ...toRestore.keys(),
        ].join(', ')})`,
      );
      if (from) {
        // Ojo con el motivo: la identidad del contenido NO la tiene ningún rol. Un
        // invitado puede publicar y el productor puede borrar, pero cambiar los
        // bytes de un sample ya publicado no lo puede hacer nadie: por eso aquí el
        // motivo no puede ser el del oyente.
        this.sendControl(from, senderRole === 'oyente'
          ? denied(
            'Estás como oyente: no puedes borrar ni cambiar los sonidos compartidos de la sala.',
            "You're a listener: you can't delete or change the room's shared sounds.",
            'asset.delete',
          )
          : denied(
            'Los bytes de un sample no se pueden cambiar: su hash es su identidad.',
            "A sample's bytes can't change: its hash is its identity.",
            'asset.delete',
          ));
      }
    }
    if (malformed.length > 0) {
      console.warn(
        `[room ${this.code}] samples con forma inválida (se borran): ${malformed.join(', ')}`,
      );
    }
    const rejected = [...toDelete].filter((key) => !malformed.includes(key));
    if (rejected.length > 0) {
      console.warn(`[room ${this.code}] samples rechazados por tope: ${rejected.join(', ')}`);
    }
    if (from && toDelete.size > 0) {
      this.sendControl(from, senderRole === 'oyente'
        ? denied(
          'Estás como oyente: no puedes publicar sonidos en la sala.',
          "You're a listener: you can't publish sounds to the room.",
          'asset',
        )
        : malformed.length > 0
          ? denied(
            'Ese sample llegó malformado (sin sus bytes) y se ha descartado.',
            'That sample arrived malformed (without its bytes) and was discarded.',
            'asset',
          )
          : denied('Ese sample supera el tope de la sala.', "That sample exceeds the room's limit.", 'asset'));
    }
    this.refreshAssetShadow();
  }

  /**
   * La copia autoritativa refleja el doc YA depurado (con lo aceptado y sin lo
   * retirado). Desde aquí se restaura lo que alguien borre sin permiso; se
   * re-deriva entera en vez de incrementally porque son pocas entradas y así no
   * puede desviarse de la verdad.
   */
  private refreshAssetShadow(): void {
    const assets = this.doc.getMap<SampleAsset>('assets');
    const siguiente = new Map<string, SampleAsset>();
    for (const [key, asset] of assets.entries()) {
      if (isSampleAsset(asset)) siguiente.set(key, asset);
    }
    this.assetShadow = siguiente;
  }

  /** A todos menos al que lo mandó (el audio propio ya suena en su máquina). */
  private broadcastExcept(from: WsSocket, message: Uint8Array): void {
    for (const conn of this.conns.keys()) {
      if (conn !== from && conn.readyState === WsSocket.OPEN) conn.send(message);
    }
  }

  private broadcast(message: Uint8Array): void {
    for (const conn of this.conns.keys()) {
      if (conn.readyState === WsSocket.OPEN) conn.send(message);
    }
  }
}

// ── Servidor ─────────────────────────────────────────────────────────────────

const rooms = new Map<string, Room>();

/** Las contraseñas viven en disco, junto a las salas, y NUNCA en el Y.Doc. */
const authStore = new RoomAuthStore(() => roomsDir);

/**
 * Serializa las mutaciones de invitaciones POR SALA. Consumir un token es
 * leer→await(SHA-256)→escribir; sin candado, dos joins con el mismo token de un
 * solo uso leían ambos `uses:1`, ambos pasaban y ambos entraban (doble gasto), y
 * dos consumos de tokens distintos se pisaban al escribir (lost update).
 */
const inviteLocks = new Map<string, Promise<unknown>>();
function withInviteLock<T>(code: string, fn: () => Promise<T>): Promise<T> {
  const prev = inviteLocks.get(code) ?? Promise.resolve();
  const next = prev.then(fn, fn); // corre pase lo que pase con el anterior
  inviteLocks.set(
    code,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
}

function getRoom(code: string): Room {
  let room = rooms.get(code);
  if (!room) {
    room = new Room(code, {
      isProtected: () => authStore.isProtected(code),
      setPassword: (record) => authStore.set(code, record),
      invites: () => authStore.getInvites(code),
      setInvites: (list) => authStore.setInvites(code, list),
    });
    rooms.set(code, room);
  }
  return room;
}

/**
 * Cuánto se espera a que el que llama a la puerta enseñe su prueba. Lo suyo
 * tarda lo que tarde el PBKDF2 en su máquina (~150 ms); 20 s es de sobra y
 * evita que dejar sockets a medias sea gratis.
 */
const AUTH_TIMEOUT_MS = 20_000;

/** Cierres del protocolo: 1008 "no entras", 1013 "ahora no". */
const CLOSE_POLICY = 1008;
const CLOSE_TRY_LATER = 1013;

/** Un mensaje de control suelto (o null si no lo es). */
function readControl(data: Uint8Array): ReturnType<typeof parseControl> {
  try {
    const decoder = decoding.createDecoder(data);
    if (decoding.readVarUint(decoder) !== MESSAGE_CONTROL) return null;
    return parseControl(decoding.readVarString(decoder));
  } catch {
    return null;
  }
}

/** Una conexión que ya recibió su desafío y todavía no ha entrado a la sala. */
interface PendingAuth {
  code: string;
  /** El mensaje que hay que firmar: sala + nonce de esta conexión. */
  message: string;
  timer: ReturnType<typeof setTimeout>;
  /** Ya se está comprobando una prueba: las demás se ignoran. */
  checking: boolean;
}

export interface ServerOptions {
  port?: number;
  host?: string;
  /**
   * Cuánta gente cabe por sala. Por defecto ORBIT_ROOM_CAPACITY o 16; el valor
   * se ajusta al rango admitido, así que un número absurdo no rompe el arranque.
   */
  roomCapacity?: number;
  /** Carpeta donde persistir las salas (.bin). Por defecto ./rooms. */
  roomsDir?: string;
  /** Calma tras la que se guarda una sala con cambios (ms). Por defecto 1500. */
  persistDebounceMs?: number;
  /** Espera máxima desde el primer cambio sin guardar (ms). Por defecto 10 000. */
  persistMaxWaitMs?: number;
}

export interface ServerHandle {
  readonly port: number;
  readonly host: string;
  /** Cuánta gente cabe en cada sala de esta instancia. */
  readonly roomCapacity: number;
  /** Guarda las salas, cierra sockets y libera el puerto. */
  close(): Promise<void>;
}

/**
 * Arranca una instancia del servidor de colaboración. Resuelve cuando está
 * escuchando; rechaza si el puerto está ocupado o no se puede enlazar.
 */
export function startServer(opts: ServerOptions = {}): Promise<ServerHandle> {
  const port = opts.port ?? DEFAULT_PORT;
  const host = opts.host ?? DEFAULT_HOST;
  // Una variable de entorno DEFINIDA Y VACÍA no es "no la han puesto": es ''.
  // Y `Number('')` es 0, que el clamp sube a 2 — justo el límite de dos
  // personas que la capacidad configurable vino a quitar.
  const rawCapacity = process.env.ORBIT_ROOM_CAPACITY;
  const roomCapacity = clampRoomCapacity(
    opts.roomCapacity ??
      (rawCapacity === undefined || rawCapacity.trim() === '' ? undefined : Number(rawCapacity)),
  );
  if (opts.roomsDir) roomsDir = resolve(opts.roomsDir);
  persistTiming.debounceMs = opts.persistDebounceMs ?? 1500;
  persistTiming.maxWaitMs = opts.persistMaxWaitMs ?? 10_000;
  // Las salas cerradas no se recogían nunca: al arrancar (sin ninguna abierta)
  // se borra lo que pasa del tope o de la edad. Best-effort: que no se pueda
  // limpiar no puede impedir arrancar.
  try {
    const removed = sweepRooms(roomsDir);
    if (removed.length > 0) {
      console.log(`[server] salas viejas recogidas: ${removed.length} archivo(s)`);
    }
  } catch (err) {
    console.error('[server] no se pudo limpiar salas viejas:', err);
  }
  // La caché de puertas es de una instancia: si el servidor se rearranca (otra
  // carpeta de salas, o el mismo proceso levantándolo de nuevo), lo que valga
  // es lo que haya AHORA en disco, no lo que se leyó la vez anterior.
  authStore.forget();

  const httpServer = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ rooms: rooms.size, conns: alive.size, roomCapacity }));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
  });

  const wss = new WebSocketServer({ server: httpServer, maxPayload: MAX_PAYLOAD_BYTES });

  // ws re-emite los errores de listen del http server por aquí; sin handler
  // tirarían el proceso con un stack crudo.
  wss.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code !== 'EACCES' && err.code !== 'EADDRINUSE') throw err;
  });

  /** Los que están en la puerta: conectados, con desafío, todavía fuera. */
  const pending = new Map<WsSocket, PendingAuth>();

  /** Keepalive: sockets que no responden al ping se terminan. */
  const alive = new Map<WsSocket, boolean>();
  const keepalive = setInterval(() => {
    for (const [conn, ok] of alive) {
      if (!ok) {
        conn.terminate();
        continue;
      }
      alive.set(conn, false);
      conn.ping();
    }
  }, PING_INTERVAL_MS);

  wss.on('connection', (conn, req) => {
    // PRIMERO el handler de errores, antes de cualquier validación. `close()`
    // solo INICIA el cierre: `ws` sigue parseando lo que llegue, y un frame mal
    // formado emite 'error' sobre un EventEmitter sin listener, lo que en Node
    // es una excepción no capturada — es decir, el proceso entero se cae por
    // una conexión que ni siquiera hemos aceptado.
    conn.on('error', (err) => console.error('[server] error de socket:', err.message));

    const rawPath = (req.url ?? '').split('?')[0] ?? '';
    const code = normalizeRoomCode(rawPath);
    if (!code) {
      console.warn(`[server] room inválido rechazado: "${rawPath}"`);
      conn.close(1008, 'Código de room inválido');
      return;
    }

    // Cotas antes de crear/entrar: sala nueva que superaría el máximo de salas,
    // conexiones totales, o sala ya llena → se rechaza sin reservar recursos.
    const existing = rooms.get(code);
    if (!existing && rooms.size >= MAX_ROOMS) {
      conn.close(1013, 'El servidor está lleno');
      return;
    }
    if (alive.size >= MAX_CONNS_TOTAL) {
      conn.close(1013, 'Demasiadas conexiones');
      return;
    }
    if (existing && existing.conns.size >= roomCapacity) {
      conn.close(1013, `La sala está llena (caben ${roomCapacity})`);
      return;
    }

    alive.set(conn, true);
    conn.on('pong', () => alive.set(conn, true));
    conn.on('message', (data: RawData) => onMessage(conn, code, toUint8(data)));
    conn.on('close', () => {
      alive.delete(conn);
      const waiting = pending.get(conn);
      if (waiting) {
        clearTimeout(waiting.timer);
        pending.delete(conn);
        return; // nunca llegó a entrar: no hay sala de la que sacarlo
      }
      const room = rooms.get(code);
      if (!room) return;
      room.removeConn(conn);
      console.log(`[room ${code}] peer desconectado (${room.conns.size} en el room)`);
      if (room.empty) {
        // Guardar puede fallar (disco lleno, carpeta de solo lectura, el .bin
        // bloqueado por un antivirus a mitad del rename). Si eso escapa de un
        // handler de evento, se lleva el proceso por delante Y deja la sala
        // vacía en el mapa para siempre: memoria que no vuelve y un hueco menos
        // en MAX_ROOMS. Perder el guardado es malo; perder el servidor, peor.
        try {
          room.persist();
          console.log(`[room ${code}] cerrado y guardado en ${roomFile(code)}`);
        } catch (err) {
          console.error(`[room ${code}] no se pudo guardar:`, err);
        } finally {
          room.destroy();
          rooms.delete(code);
        }
      }
    });

    // La puerta va ANTES de crear la sala: un desconocido no debería poder
    // hacer que el servidor abra un .bin de 60 MB solo por conectarse.
    const record = authStore.get(code);
    if (record) {
      const nonce = randomNonce();
      const timer = setTimeout(() => {
        if (!pending.delete(conn)) return;
        conn.close(CLOSE_POLICY, 'Se acabó el tiempo para la contraseña');
      }, AUTH_TIMEOUT_MS);
      pending.set(conn, { code, message: authMessage(code, nonce), timer, checking: false });
      conn.send(
        encodeControl({
          type: 'challenge',
          salt: record.salt,
          iterations: record.iterations,
          nonce,
        }),
      );
      console.log(`[room ${code}] alguien llama a la puerta (sala con contraseña)`);
      return;
    }

    admit(conn, code);
  });

  /**
   * Entra de verdad: crea o abre la sala y empieza el sync.
   *
   * `inviteId` es la invitación con la que se pasó la puerta: es una CREDENCIAL (la
   * verifica `consumeInvite`), así que el servidor puede reconocer al mismo autor
   * después de un corte de red, que es lo que hace falta para que su undo siga
   * pouvant deshacer lo suyo (BUG 011). Sin ella —una sala abierta, que no tiene
   * invitación— la autoría se ata al socket, como antes.
   */
  function admit(
    conn: WsSocket,
    code: string,
    inviteId?: string,
    claim?: SessionClaim,
    clientIds: readonly number[] = [],
  ): void {
    const room = getRoom(code);
    room.addConn(conn, inviteId, claim, clientIds);
    console.log(`[room ${code}] peer conectado (${room.conns.size} en el room)`);
  }

  /**
   * Todo lo que llega por el socket. Mientras la conexión está en la puerta
   * SOLO se mira su prueba: ni sync, ni presencia, ni audio. Sin esto, "pedir
   * contraseña" sería un cartel en la puerta con la casa abierta.
   */
  function onMessage(conn: WsSocket, code: string, data: Uint8Array): void {
    const waiting = pending.get(conn);
    if (!waiting) {
      // La pertenencia se comprueba EXPLÍCITAMENTE. No basta con "no está en la
      // puerta": al que se le acaba el tiempo, al que falla la contraseña y al
      // que se rechaza por sala llena se les saca de `pending` y se les cierra,
      // pero `close()` no corta la entrega — sus mensajes seguirían llegando y
      // caerían aquí como si fueran de alguien de dentro.
      const room = rooms.get(code);
      if (room?.conns.has(conn)) room.handleMessage(conn, data);
      return;
    }
    if (waiting.checking) return;
    // La puerta solo espera prueba o invitación: un control legítimo no llega a
    // 8 KB. Sin este tope, `readControl` parseaba los 192 MB del socket.
    if (data.byteLength > MAX_CONTROL_BYTES) {
      conn.close(CLOSE_POLICY, 'Mensaje de entrada demasiado grande');
      return;
    }
    const message = readControl(data);
    if (!message) return;

    /*
     * En la puerta valen DOS respuestas al mismo desafío: la prueba de la
     * contraseña o una invitación. La invitación es la forma de dejar entrar a
     * alguien sin darle la contraseña, así que se comprueba aquí mismo y con
     * las mismas reglas: una por conexión, y fallar cierra.
     */
    if (message.type === 'resume') {
      // La credencial de sesión responde al mismo challenge sin gastar otra
      // invitación ni pedir la contraseña otra vez. Si no vale (servidor
      // reiniciado), se dice y el cliente vuelve a la puerta normal.
      const claim = verifySession(message.token, code);
      if (!claim) {
        conn.send(encodeControl({ type: 'sessionExpired' }));
        clearTimeout(waiting.timer);
        pending.delete(conn);
        conn.close(CLOSE_POLICY, 'La sesión ya no vale');
        return;
      }
      const room = rooms.get(code);
      if (room && room.conns.size >= roomCapacity) {
        conn.close(CLOSE_TRY_LATER, `La sala está llena (caben ${roomCapacity})`);
        return;
      }
      clearTimeout(waiting.timer);
      pending.delete(conn);
      conn.send(encodeControl({ type: 'authOk' }));
      admit(conn, code, undefined, claim, message.clientIds);
      return;
    }

    if (message.type === 'joinInvite') {
      waiting.checking = true;
      // Leer→consumir→escribir DENTRO del candado por sala: así el segundo join
      // ve los usos ya descontados por el primero (no hay doble gasto ni pisadas).
      void withInviteLock(code, async () => {
        // El aforo se mira ANTES de gastar el uso: quien llega con la sala
        // llena recibía 1013 y su invitación de un uso ya no existía. La
        // comprobación va dentro del mismo candado para que dos joins no vean
        // los dos el último hueco.
        const roomNow = rooms.get(code);
        if (roomNow && roomNow.conns.size >= roomCapacity) return { full: true as const };
        const live = authStore.getInvites(code);
        const result = await consumeInvite(live, message.token, Date.now());
        // El id de la invitación es la credencial del autor (para la autoría).
        authStore.setInvites(code, result.next);
        const used = result.ok ? live.find((invite) => invite.id === result.inviteId) : undefined;
        return { full: false as const, result, used };
      })
        .then((outcome) => {
          if (!pending.has(conn)) return;
          if (outcome.full) {
            clearTimeout(waiting.timer);
            pending.delete(conn);
            conn.close(CLOSE_TRY_LATER, `La sala está llena (caben ${roomCapacity})`);
            return;
          }
          const result = outcome.result;
          clearTimeout(waiting.timer);
          pending.delete(conn);
          if (!result.ok) {
            // El motivo se distingue en el LOG pero no en lo que se le dice a
            // quien llama: un mensaje por caso sería un oráculo de qué
            // invitaciones existen.
            console.warn(`[room ${code}] invitación rechazada (${result.reason})`);
            conn.close(CLOSE_POLICY, 'Esa invitación ya no vale');
            return;
          }
          const room = rooms.get(code);
          if (room && room.conns.size >= roomCapacity) {
            // Carrera entre el candado y el alta: el uso ya se gastó, pero no
            // se pierde — se repone la invitación consumida.
            if (outcome.used) {
              const current = authStore
                .getInvites(code)
                .filter((invite) => invite.id !== outcome.used!.id);
              authStore.setInvites(code, [...current, outcome.used]);
            }
            conn.close(CLOSE_TRY_LATER, `La sala está llena (caben ${roomCapacity})`);
            return;
          }
          console.log(`[room ${code}] alguien entra con invitación`);
          conn.send(encodeControl({ type: 'authOk' }));
          admit(conn, code, result.inviteId);
        })
        .catch((err) => {
          console.error(`[room ${code}] fallo comprobando la invitación:`, err);
          clearTimeout(waiting.timer);
          pending.delete(conn);
          conn.close(CLOSE_POLICY, 'No se pudo comprobar la invitación');
        });
      return;
    }

    if (message.type !== 'auth') return;
    const record = authStore.get(code);
    if (!record) {
      // La contraseña se quitó mientras este llamaba a la puerta: pasa.
      clearTimeout(waiting.timer);
      pending.delete(conn);
      admit(conn, code);
      return;
    }
    waiting.checking = true;
    void verifyProof(record, waiting.message, message.proof)
      .then((ok) => {
        if (!pending.has(conn)) return; // se cerró mientras se comprobaba
        clearTimeout(waiting.timer);
        pending.delete(conn);
        if (!ok) {
          console.warn(`[room ${code}] contraseña incorrecta`);
          conn.close(CLOSE_POLICY, 'Contraseña incorrecta');
          return;
        }
        // La sala pudo llenarse mientras este derivaba su clave.
        const room = rooms.get(code);
        if (room && room.conns.size >= roomCapacity) {
          conn.close(CLOSE_TRY_LATER, `La sala está llena (caben ${roomCapacity})`);
          return;
        }
        conn.send(encodeControl({ type: 'authOk' }));
        admit(conn, code);
      })
      .catch((err) => {
        console.error(`[room ${code}] fallo comprobando la contraseña:`, err);
        clearTimeout(waiting.timer);
        pending.delete(conn);
        conn.close(CLOSE_POLICY, 'No se pudo comprobar la contraseña');
      });
  }

  return new Promise((resolveP, rejectP) => {
    const onListenError = (err: NodeJS.ErrnoException) => {
      clearInterval(keepalive);
      if (err.code === 'EACCES' || err.code === 'EADDRINUSE') {
        rejectP(
          new Error(
            `No se pudo escuchar en el puerto ${port} (${err.code}): puede estar ocupado o ` +
              'en un rango reservado de Windows. Prueba otro puerto.',
          ),
        );
      } else {
        rejectP(err);
      }
    };
    httpServer.once('error', onListenError);
    // `listen` con un puerto imposible (NaN, negativo, > 65535) lanza SÍNCRONO
    // y no pasa por 'error': sin esto, el keepalive y el servidor a medio
    // montar quedan vivos por cada intento fallido, y ese puerto sale de
    // `Number(process.env.PORT)` y del campo del panel.
    try {
      httpServer.listen(port, host, () => {
        httpServer.removeListener('error', onListenError);
        // Puerto REAL: con port 0 lo elige el sistema, y quien arranca el server
        // necesita saber cuál le tocó (la app lo enseña, los tests se conectan).
        const addr = httpServer.address();
        const boundPort = typeof addr === 'object' && addr !== null ? addr.port : port;
        const shown = host === '127.0.0.1' || host === '::1' ? 'localhost' : host;
        console.log(
          `Orbit Studio collab server en ws://${shown}:${boundPort}/<room> — hasta ${roomCapacity} por sala (health: http://${shown}:${boundPort}/health)`,
        );
        if (host !== '127.0.0.1' && host !== '::1') {
          console.warn(
            `[server] ATENCIÓN: escuchando en ${host} (accesible desde la red) y SIN autenticación.`,
          );
        }
        resolveP({
          port: boundPort,
          roomCapacity,
          host,
          close: () =>
            new Promise<void>((res) => {
              clearInterval(keepalive);
              for (const waiting of pending.values()) clearTimeout(waiting.timer);
              pending.clear();
              for (const room of rooms.values()) {
                try {
                  room.persist();
                } catch (err) {
                  console.error(`[room ${room.code}] no se pudo guardar al cerrar:`, err);
                }
                room.destroy();
              }
              rooms.clear();
              for (const conn of alive.keys()) {
                try {
                  conn.terminate();
                } catch {
                  // best-effort
                }
              }
              alive.clear();
              wss.close(() => httpServer.close(() => res()));
            }),
        });
      });
    } catch (err) {
      clearInterval(keepalive);
      httpServer.removeListener('error', onListenError);
      wss.close();
      httpServer.close();
      rejectP(err instanceof Error ? err : new Error(String(err)));
    }
  });
}
