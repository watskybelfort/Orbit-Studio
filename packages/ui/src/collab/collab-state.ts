/**
 * Estado de colaboración de la UI: UNA CollabSession singleton cableada al
 * ProjectStore central (state/app.ts) + un store zustand con lo que el panel
 * necesita pintar (fase, código de sala, conectados, error).
 *
 * Toda la réplica (snapshot + log de comandos, unirse/crear) vive en
 * @orbit/collab; aquí solo se orquesta el ciclo de vida de la sesión, la
 * rehidratación de samples (sample-sync.ts) y el congelado del motor.
 */

import { COMMANDS_VERSION, tr } from '@orbit/core';
import { create } from 'zustand';
import {
  CollabSession,
  DEFAULT_ROLE,
  ROLE_LABELS,
  colorForName,
  generateRoomCode,
  isCollabRole,
  isValidRoomCode,
  normalizeRoomCode,
  pickDistinctColor,
  type ChatMessage,
  type CollabRole,
  type RoomInvitePublic,
  type PeerInfo,
} from '@orbit/collab';
import { hasFrozenChanges, isEngineSyncFrozen, setEngineSyncFrozen, store } from '../state/app';
import {
  resetSampleSync,
  isSampleSyncReportCurrent,
  sampleSetChanged,
  syncSamplesAfterProjectReplaced,
  syncSamplesWithRoom,
  type SampleSyncReport,
} from './sample-sync';
import { lostNotice } from './lost-changes';
import { olderPeersNotice } from './older-peers';
import { toast } from '../state/toasts';
import { resetViewPublish } from './follow';
import { resetActivityThrottle } from './presence';
import { playIncomingChunk, resetMasterStream, setStreamSender } from './master-stream';

// ── Constantes ───────────────────────────────────────────────────────────────

/** URL por defecto del servidor de rooms (apps/server, `npm run server`). */
export const DEFAULT_SERVER_URL = 'ws://localhost:7900';

/** Nombre visible por defecto. */
export const DEFAULT_USER_NAME = tr('Productor', 'Producer');

/** Claves persistidas en settings.json (window.orbit.settings). */
const SETTINGS_KEY_NAME = 'collabUserName';
const SETTINGS_KEY_URL = 'collabServerUrl';
const SETTINGS_KEY_ROLE = 'collabRole';
const SETTINGS_KEY_CAPACITY = 'collabRoomCapacity';
const SETTINGS_KEY_SERVER_HOST = 'collabServerHost';
/** Casilla "Abrir a la red" de la 1.3.0; hoy solo se lee para migrar. */
const SETTINGS_KEY_SERVER_OPEN = 'collabServerOpen';

/**
 * Dónde puede escuchar el servidor que arranca la app. Los mismos valores que
 * entiende `resolveHost` en apps/server; se repiten aquí porque el renderer NO
 * puede importar @orbit/server (arrastraría node:http y ws al bundle).
 */
export const SERVER_HOST_LOCAL = '127.0.0.1';
export const SERVER_HOST_ALL = '0.0.0.0';

/**
 * Cuánta gente cabe en una sala del servidor que arranca la app. El que manda
 * de verdad es el servidor (apps/server recorta el valor a su rango); esta
 * copia solo sirve para que el campo del panel no ofrezca imposibles.
 */
export const DEFAULT_ROOM_CAPACITY = 16;
export const MIN_ROOM_CAPACITY = 2;
export const MAX_ROOM_CAPACITY = 64;

/** Cuánto se queda en pantalla el aviso de "tu rol no te deja hacer eso". */
const DENIED_NOTICE_MS = 6000;

/**
 * CollabSession.connect() reintenta solo con backoff y no rechaza si el
 * servidor no está: este timeout convierte ese silencio en un error legible.
 */
const CONNECT_TIMEOUT_MS = 10000;

/** Latido para reflejar caídas/reconexiones del socket en la fase. */
const STATUS_POLL_MS = 1500;

/**
 * Colores distintos aunque los nombres se repitan (todo el mundo entra como
 * "Productor" si no toca el suyo). La regla vive en @orbit/collab; aquí solo se
 * aplica cuando cambia la presencia: quien choque con alguien de clientId más
 * bajo se aparta, y como el de id más bajo nunca se mueve, converge sola.
 */
function ensureDistinctColor(s: CollabSession, peers: PeerInfo[]): void {
  const self = peers.find((p) => p.isSelf);
  if (!self) return;
  const next = pickDistinctColor(
    { clientId: self.clientId, color: self.user.color },
    peers.filter((p) => !p.isSelf).map((p) => ({ clientId: p.clientId, color: p.user.color })),
  );
  if (next !== self.user.color) s.setUserColor(next);
}

// ── Store zustand ────────────────────────────────────────────────────────────

export type CollabPhase = 'off' | 'connecting' | 'online' | 'error';

export interface CollabState {
  phase: CollabPhase;
  /** Código normalizado de la sala actual (o del último intento fallido). */
  roomCode: string | null;
  /** Conectados según awareness (incluye a uno mismo). */
  peers: PeerInfo[];
  /** Mensaje legible cuando phase === 'error'. */
  error: string | null;
  /** Rol con el que entramos a la sala (se publica por awareness). */
  role: CollabRole;
  /**
   * Rol que ha asignado el SERVIDOR en esta sala (null fuera de sala). Manda
   * sobre el elegido a mano: desde v1.8 el rol no es autodeclarado.
   */
  assignedRole: CollabRole | null;
  /** Rol de cada peer por clientID, tal y como lo reparte el servidor. */
  peerRoles: Record<string, CollabRole>;
  /** clientId del peer al que estamos siguiendo (modo seguidor), o null. */
  following: number | null;
  /**
   * Motor congelado: los cambios de la sala siguen entrando al proyecto, pero
   * TU audio se queda con el último snapshot (ver setAudioFrozen).
   */
  audioFrozen: boolean;
  /** Congelado Y con cambios esperando a que lo descongeles. */
  frozenPending: boolean;
  /** Nombres de los sonidos de la sala que aquí todavía no pueden sonar. */
  missingSamples: string[];
  /** Sample que no cupo en la sala (tope por sample o sala llena). */
  assetWarning: string | null;
  /** Chat de la sala (vive en el doc Yjs de la sesión). */
  chat: ChatMessage[];
  /** Con qué versión de comandos se habla en la sala: la más baja de los que están. */
  roomVersion: number;
  /** Último comando rechazado por permisos, para avisar en pantalla. */
  denied: string | null;
  /** La sala pide contraseña (lo dice el servidor). */
  roomProtected: boolean;
  /**
   * La puerta nos ha parado: 'missing' (no dimos ninguna) o 'wrong' (la que
   * dimos no era). El panel pide la contraseña en vez de dejar un error seco.
   */
  passwordPrompt: 'missing' | 'wrong' | null;
  /** Aviso corto tras poner o quitar la contraseña de la sala. */
  passwordNotice: string | null;
  /** Invitaciones vivas de la sala (solo las ve el productor). */
  invites: RoomInvitePublic[];
  /**
   * La recién creada, con su token. Se enseña UNA vez —el servidor guarda el
   * hash y no la puede repetir— y se limpia cuando el usuario la cierra.
   */
  freshInvite: { token: string; expiresAt: number; uses: number } | null;
}

export const useCollabStore = create<CollabState>(() => ({
  phase: 'off',
  roomCode: null,
  peers: [],
  error: null,
  role: DEFAULT_ROLE,
  assignedRole: null,
  peerRoles: {},
  following: null,
  audioFrozen: false,
  frozenPending: false,
  missingSamples: [],
  assetWarning: null,
  chat: [],
  roomVersion: COMMANDS_VERSION,
  denied: null,
  roomProtected: false,
  passwordPrompt: null,
  passwordNotice: null,
  invites: [],
  freshInvite: null,
}));

/** El peer al que seguimos ahora mismo, si sigue conectado. */
export function followedPeer(): PeerInfo | null {
  const { following, peers } = useCollabStore.getState();
  if (following === null) return null;
  return peers.find((p) => p.clientId === following) ?? null;
}

// ── Sesión singleton ─────────────────────────────────────────────────────────

let session: CollabSession | null = null;
let unsubscribePeers: (() => void) | null = null;
let unsubscribeChat: (() => void) | null = null;
let unsubscribeSamples: (() => void) | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let deniedTimer: ReturnType<typeof setTimeout> | null = null;
let passwordNoticeTimer: ReturnType<typeof setTimeout> | null = null;

/** La sesión activa (para setActivity() desde editores, etc.) o null. */
export function getCollabSession(): CollabSession | null {
  return session;
}

/** Suelta la sesión y sus suscripciones SIN tocar el store de UI. */
function teardownSession(): void {
  const s = session;
  session = null;
  unsubscribePeers?.();
  unsubscribePeers = null;
  unsubscribeChat?.();
  unsubscribeChat = null;
  unsubscribeSamples?.();
  unsubscribeSamples = null;
  // Salir de la sala con el motor congelado te dejaría sin oír TUS cambios sin
  // ninguna sala a la que culpar.
  setEngineSyncFrozen(false);
  resetSampleSync();
  // Los dedupes de presencia y de vista son POR CONTENIDO y no saben de salas:
  // sin olvidarlos, entrar en otra sala sin haber tocado nada dejaba tu vista
  // sin publicar y nadie podía seguirte.
  resetViewPublish();
  resetActivityThrottle();
  if (deniedTimer !== null) {
    clearTimeout(deniedTimer);
    deniedTimer = null;
  }
  if (passwordNoticeTimer !== null) {
    clearTimeout(passwordNoticeTimer);
    passwordNoticeTimer = null;
  }
  if (pollTimer !== null) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  toldOlder.clear();
  // Fuera de la sala no hay rol asignado: el que valga es otra vez el que uno
  // elija para presentarse.
  useCollabStore.setState({ assignedRole: null, peerRoles: {}, roomVersion: COMMANDS_VERSION });
  setStreamSender(null);
  resetMasterStream();
  // destroy() = disconnect (avisa a los demás, cierra socket, suelta el
  // binding del log) + destruye awareness y el Y.Doc. Teardown real.
  s?.destroy();
}

/** Refleja el socket en la fase: caída → 'connecting', resincronizado → 'online'. */
function refreshPhase(s: CollabSession): void {
  if (session !== s) return;
  const { phase } = useCollabStore.getState();
  if (phase !== 'online' && phase !== 'connecting') return;
  const next: CollabPhase = s.connected ? 'online' : 'connecting';
  if (next !== phase) useCollabStore.setState({ phase: next });
}

/**
 * "Congelado y con cosas esperando". Va con el latido de la fase y no con cada
 * comando: es un aviso, no un medidor, y no merece un re-render por tecla.
 */
function refreshFrozenPending(): void {
  const pending = hasFrozenChanges();
  if (useCollabStore.getState().frozenPending !== pending) {
    useCollabStore.setState({ frozenPending: pending });
  }
}

/**
 * Reconcilia los samples del proyecto con el kernel y con la sala, y deja en el
 * store cuántos sonidos siguen sin poder oírse aquí (el panel lo enseña).
 *
 * `sync` elige QUÉ reconciliación, y va por parámetro en vez de por bandera
 * dentro de `syncSamplesWithRoom` porque los llamantes no son el mismo caso:
 * un `registerSample` nuevo o un asset que llega solo AÑADEN, y crear una sala
 * reconcilia sin que nadie haya reemplazado nada —barrer ahí soltaría audio del
 * proyecto que el usuario tiene abierto delante—. La variante que barre es solo
 * para las vías que reemplazan el proyecto entero.
 */
function runSampleSync(
  s: CollabSession,
  sync: (session: CollabSession) => Promise<SampleSyncReport> = syncSamplesWithRoom,
): void {
  void sync(s).then((report) => {
    if (session !== s || !isSampleSyncReportCurrent(s, report)) return;
    const { missingSamples } = useCollabStore.getState();
    // Comparación por contenido: esto corre en cada comando con samples y no
    // debe re-renderizar el panel por gusto.
    if (
      missingSamples.length === report.missing.length &&
      missingSamples.every((name, i) => name === report.missing[i])
    ) {
      return;
    }
    useCollabStore.setState({ missingSamples: report.missing });
  });
}

/** De quién se ha avisado ya en esta sala (ver `older-peers.ts`). */
const toldOlder = new Set<string>();

/**
 * Va con el latido, y no con cada cambio de presencia: quien acaba de volver
 * dice quién es un instante antes que su versión.
 */
function warnOlderPeers(s: CollabSession): void {
  if (useCollabStore.getState().phase !== 'online') return;
  const text = olderPeersNotice(store.project, s.peers, s.roomVersion, toldOlder);
  if (text) toast({ text, kind: 'warning', sticky: true, dedupeKey: 'collab-older' });
}

/** Enseña en pantalla que un cambio se ha rechazado por permisos. */
function showDenied(message: string): void {
  useCollabStore.setState({ denied: message });
  if (deniedTimer !== null) clearTimeout(deniedTimer);
  deniedTimer = setTimeout(() => {
    deniedTimer = null;
    useCollabStore.setState({ denied: null });
  }, DENIED_NOTICE_MS);
}

/**
 * Arranca una sesión nueva contra `code` (cerrando antes la que hubiera).
 *
 * La contraseña llega por parámetro y se queda en memoria: NO se guarda en
 * settings.json. Un archivo de ajustes en claro con la contraseña de la sala
 * dentro sería justo lo que esto viene a evitar.
 */
async function startSession(
  code: string,
  url: string,
  userName: string,
  password = '',
  inviteToken = '',
): Promise<void> {
  // Solo UNA sesión a la vez.
  if (session) leaveRoom();

  const trimmedUrl = url.trim().replace(/\/+$/, '');
  if (!/^wss?:\/\//i.test(trimmedUrl)) {
    useCollabStore.setState({
      phase: 'error',
      roomCode: code,
      peers: [],
      error: tr(
        `La URL del servidor debe empezar por ws:// o wss:// (p. ej. ${DEFAULT_SERVER_URL}).`,
        `The server URL must start with ws:// or wss:// (e.g. ${DEFAULT_SERVER_URL}).`,
      ),
    });
    return;
  }

  const name = userName.trim() || DEFAULT_USER_NAME;
  const role = useCollabStore.getState().role;
  const s = new CollabSession(store, {
    user: { name, color: colorForName(name) },
    role,
    password,
    inviteToken,
    // La puerta nos ha parado: el panel pide la contraseña en su sitio en vez
    // de dejar un error seco del que no se sale.
    onPasswordRequired: (wrong) => {
      if (session !== s) return;
      useCollabStore.setState({
        roomProtected: true,
        passwordPrompt: wrong ? 'wrong' : 'missing',
      });
    },
    onInviteCreated: (token, expiresAt, uses) => {
      if (session !== s) return;
      // Si alguien la pidió para mandarla (el "Invitar" de la red), el token va
      // a él y NO al panel: enseñar en pantalla una llave que ya viaja sola
      // sería pedirle al usuario que la copie para nada.
      if (pendingInvite) {
        const resolve = pendingInvite;
        pendingInvite = null;
        resolve(token);
        return;
      }
      // El token se enseña UNA vez: el servidor guarda su hash y no lo puede
      // repetir. Se queda en el panel hasta que el usuario lo cierre.
      useCollabStore.setState({ freshInvite: { token, expiresAt, uses } });
    },
    onInvites: (list) => {
      if (session !== s) return;
      useCollabStore.setState({ invites: list });
    },
    onRoomProtected: (isProtected) => {
      if (session !== s) return;
      useCollabStore.setState({ roomProtected: isProtected });
    },
    // Rechazar no rompe la sesión: solo se avisa (propio o de un remoto).
    onDenied: (info) => {
      if (session !== s) return;
      showDenied(
        info.local
          ? info.reason
          : tr(`Cambio de ${info.user} descartado: ${info.reason}`, `Change from ${info.user} discarded: ${info.reason}`),
      );
    },
    // Lo mismo cuando el que retira el comando es el SERVIDOR: es un aviso
    // pasajero, no el fin de la sesión.
    onServerDenied: (reason) => {
      if (session !== s) return;
      showDenied(reason);
    },
    // El servidor cierra la puerta (sala llena, código inválido…): eso no se
    // arregla reintentando, así que la sesión se cae con el motivo delante en
    // vez de quedarse "Conectando…" hasta el timeout.
    onRejected: (reason) => {
      if (session !== s) return;
      teardownSession();
      useCollabStore.setState({ phase: 'error', peers: [], error: reason });
    },
    // El rol lo reparte la SALA (v1.8): el que uno elige aquí es solo con lo
    // que se presenta, y el servidor manda el definitivo al entrar.
    onRole: (assigned) => {
      if (session !== s) return;
      useCollabStore.setState({ role: assigned, assignedRole: assigned });
    },
    onRoles: (table) => {
      if (session !== s) return;
      useCollabStore.setState({ peerRoles: table });
    },
    onRoomVersion: (version) => {
      if (session !== s) return;
      useCollabStore.setState({ roomVersion: version });
    },
    // Master de otro: no toca el proyecto, se saca por el AudioContext.
    onAudio: (chunk) => {
      if (session !== s) return;
      playIncomingChunk(chunk);
    },
    // Unirse o re-derivar REEMPLAZA el proyecto entero, y eso son dos mitades,
    // no una:
    //
    // - LLENAR: el modelo queda lleno de referencias y el kernel vacío, así que
    //   hay que subirle lo que el proyecto nuevo necesita (de disco o de la
    //   sala) para que no suene mudo.
    // - VACIAR: el audio del proyecto ANTERIOR se queda colgado en el worklet y
    //   en las tres cachés decodificadas del renderer sin que nadie lo nombre
    //   ya, y ahí se queda hasta cerrar la app.
    //
    // Hasta la v3.9 aquí solo se hacía la primera —el comentario que había
    // decía «aquí es donde hay que volver a llenarlo» y era literalmente cierto,
    // ese era el error—, mientras las otras cinco puertas que reemplazan el
    // proyecto sí barrían. El orden entre las dos mitades, y por qué esto no le
    // quita a otro colaborador nada que todavía necesite, en
    // `syncSamplesAfterProjectReplaced`.
    onProjectReplaced: () => {
      if (session !== s) return;
      runSampleSync(s, syncSamplesAfterProjectReplaced);
    },
    // Lo que hicimos y la sala descartó: ya no está, y hay que saberlo.
    onLost: (commands) => {
      if (session !== s) return;
      toast({ text: lostNotice(commands), kind: 'warning', sticky: true, dedupeKey: 'collab-lost' });
    },
    // Llegó el contenido de un sonido que aún no teníamos: cárgalo ya.
    onAsset: () => {
      if (session !== s) return;
      runSampleSync(s);
    },
    onAssetRejected: (info) => {
      if (session !== s) return;
      useCollabStore.setState({ assetWarning: info.message });
    },
  });
  session = s;
  useCollabStore.setState({
    phase: 'connecting',
    roomVersion: s.roomVersion,
    roomCode: code,
    peers: [],
    error: null,
    following: null,
    audioFrozen: false,
    frozenPending: false,
    missingSamples: [],
    assetWarning: null,
    chat: [],
    denied: null,
    roomProtected: false,
    passwordPrompt: null,
    passwordNotice: null,
  });

  unsubscribePeers = s.onPeersChanged((peers) => {
    if (session !== s) return;
    ensureDistinctColor(s, peers);
    useCollabStore.setState({ peers });
    // Si el peer al que seguíamos se va, se deja de seguir solo.
    const { following } = useCollabStore.getState();
    if (following !== null && !peers.some((p) => p.clientId === following)) {
      useCollabStore.setState({ following: null });
    }
    refreshPhase(s);
  });
  unsubscribeChat = s.onChatChanged((chat) => {
    if (session !== s) return;
    useCollabStore.setState({ chat });
  });
  // Un `registerSample` (nuestro o remoto) mete una referencia nueva: hay que
  // resolver sus bytes antes de que a alguien le suene un canal mudo.
  unsubscribeSamples = store.subscribe(() => {
    if (session !== s) return;
    if (!sampleSetChanged()) return;
    runSampleSync(s);
  });
  pollTimer = setInterval(() => {
    refreshPhase(s);
    refreshFrozenPending();
    warnOlderPeers(s);
    // Red de seguridad: mientras quede algo por sonar se reintenta con el
    // latido. Cuesta un `Map.get` por sonido ausente (lo que no se puede leer
    // de disco no se vuelve a pedir al disco) y cierra los casos raros — que el
    // blob llegara mientras el AudioContext dormía, o un aviso perdido.
    if (useCollabStore.getState().missingSamples.length > 0) runSampleSync(s);
  }, STATUS_POLL_MS);

  let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
  try {
    await Promise.race([
      s.connect(trimmedUrl, code),
      new Promise<never>((_, reject) => {
        timeoutTimer = setTimeout(() => {
          reject(
            new Error(
              tr(
                `No se pudo conectar a ${trimmedUrl} en ${CONNECT_TIMEOUT_MS / 1000} s. ` +
                  'Comprueba que el servidor esté arrancado (npm run server) y que la URL sea correcta.',
                `Could not connect to ${trimmedUrl} within ${CONNECT_TIMEOUT_MS / 1000} s. ` +
                  'Check that the server is running (npm run server) and that the URL is correct.',
              ),
            ),
          );
        }, CONNECT_TIMEOUT_MS);
      }),
    ]);
    if (session !== s) return; // leaveRoom() durante la conexión
    useCollabStore.setState({
      phase: 'online',
      peers: s.peers,
      chat: s.chat,
      error: null,
      passwordPrompt: null,
    });
    // Ya hay sala: el master propio puede salir por aquí si se pide emitir.
    setStreamSender((samples, sampleRate) => s.sendAudio(samples, sampleRate));
    // Al CREAR la sala no hay replaceProject que dispare nada, pero nuestros
    // samples tienen que subir igual para que el que entre después los oiga.
    sampleSetChanged();
    runSampleSync(s);
  } catch (err) {
    if (session !== s) return; // teardown externo: leaveRoom() ya dejó el estado
    teardownSession();
    // roomCode se conserva para que el reintento manual sea directo.
    useCollabStore.setState({
      phase: 'error',
      peers: [],
      error: err instanceof Error ? err.message : String(err),
    });
  } finally {
    if (timeoutTimer !== null) clearTimeout(timeoutTimer);
  }
}

// ── API pública ──────────────────────────────────────────────────────────────

/**
 * Crea una sala nueva: genera el código, conecta y publica el proyecto local
 * como base del room. Devuelve el código generado.
 */
export async function createRoom(
  url: string,
  userName: string,
  password = '',
): Promise<string> {
  const code = generateRoomCode();
  await startSession(code, url, userName);
  // La sala nace abierta y se cierra desde dentro: ponerla al crear evitaría
  // que nadie entrase por el hueco, pero la sala no existe hasta que alguien
  // está en ella (el servidor no la crea sin conexión).
  if (password.trim() !== '' && session) {
    try {
      await setRoomPassword(password);
    } catch {
      // el aviso lo pone setRoomPassword; la sala ya está creada igualmente
    }
  }
  return code;
}

/**
 * Se une a una sala por código ("K3P-9QF" o "k3p9qf"). Si la sala ya tiene
 * proyecto, la sesión de collab sustituye el local por snapshot + log.
 */
export async function joinRoom(
  codeInput: string,
  url: string,
  userName: string,
  password = '',
): Promise<void> {
  const code = normalizeRoomCode(codeInput);
  if (!isValidRoomCode(code)) {
    if (session) return; // no tumbar una sesión viva por un typo
    useCollabStore.setState({
      phase: 'error',
      roomCode: null,
      peers: [],
      error:
        tr(
          'Código de sala inválido: son 6 caracteres (letras y números, sin O/0 ni I/1), p. ej. K3P-9QF.',
          'Invalid room code: it is 6 characters (letters and numbers, no O/0 or I/1), e.g. K3P-9QF.',
        ),
    });
    return;
  }
  await startSession(code, url, userName, password);
}

/** Quién está esperando un token (el "Invitar" de la red local). */
let pendingInvite: ((token: string | null) => void) | null = null;

/**
 * Pide una invitación y ESPERA su token, para poder mandarlo en el acto.
 *
 * Si el servidor la deniega (no eres el productor, la sala no tiene
 * contraseña, hay demasiadas) no llega ningún `inviteCreated` y esto resuelve
 * a null por tiempo: quien llama lo cuenta y sigue — invitar sin token todavía
 * vale, solo que al otro le pedirán la contraseña.
 */
export function requestInvite(ttlMs: number, uses: number): Promise<string | null> {
  if (!session) return Promise.resolve(null);
  // Si ya había una petición en vuelo, se resuelve a null antes de pisarla: el
  // token que llegue será para la nueva. Sin esto, el primer `requestInvite`
  // quedaba colgado para siempre (su timeout veía pendingInvite !== resolve y
  // salía sin resolver) y quien lo esperaba no mandaba nada ni recibía aviso.
  if (pendingInvite) pendingInvite(null);
  return new Promise((resolve) => {
    pendingInvite = resolve;
    session?.createInvite(ttlMs, uses);
    setTimeout(() => {
      if (pendingInvite !== resolve) return;
      pendingInvite = null;
      resolve(null);
    }, 5000);
  });
}

/**
 * Pide una invitación caducable. El token llega por el hook y se enseña una
 * vez: nadie —ni el servidor— lo puede volver a mostrar.
 */
export function createRoomInvite(ttlMs: number, uses: number): void {
  session?.createInvite(ttlMs, uses);
}

export function revokeRoomInvite(id: string): void {
  session?.revokeInvite(id);
}

export function clearFreshInvite(): void {
  useCollabStore.setState({ freshInvite: null });
}

/**
 * Entra en una sala con una invitación en vez de con la contraseña.
 *
 * Es lo que hace que invitar sea de verdad de un clic: el que recibe no tiene
 * que saber la contraseña ni que le dicten el código.
 */
export async function joinRoomWithInvite(
  codeInput: string,
  url: string,
  userName: string,
  token: string,
): Promise<void> {
  const code = normalizeRoomCode(codeInput);
  if (!isValidRoomCode(code)) return;
  await startSession(code, url, userName, '', token);
}

/**
 * Pone (o quita, con cadena vacía) la contraseña de la sala. Solo la atiende el
 * servidor si quien la manda es el productor; aquí solo se avisa de lo que pasó.
 */
export async function setRoomPassword(password: string): Promise<void> {
  if (!session) return;
  const clean = password.trim();
  await session.setRoomPassword(clean === '' ? null : clean);
  useCollabStore.setState({
    passwordNotice:
      clean === ''
        ? tr('La sala se queda sin contraseña: entra quien tenga el código.', 'The room no longer has a password: anyone with the code can join.')
        : tr('Contraseña puesta. Los que ya están dentro siguen dentro.', 'Password set. People already inside stay inside.'),
  });
  if (passwordNoticeTimer !== null) clearTimeout(passwordNoticeTimer);
  passwordNoticeTimer = setTimeout(() => {
    passwordNoticeTimer = null;
    useCollabStore.setState({ passwordNotice: null });
  }, DENIED_NOTICE_MS);
}

/** Reintento con la contraseña que acaban de escribir en el aviso. */
export async function retryWithPassword(
  url: string,
  userName: string,
  password: string,
): Promise<void> {
  const code = useCollabStore.getState().roomCode;
  if (!code) return;
  useCollabStore.setState({ passwordPrompt: null });
  await startSession(code, url, userName, password);
}

/** Sale de la sala: teardown real de la sesión y estado a 'off'. */
export function leaveRoom(): void {
  teardownSession();
  useCollabStore.setState({
    phase: 'off',
    roomCode: null,
    peers: [],
    error: null,
    following: null,
    audioFrozen: false,
    frozenPending: false,
    missingSamples: [],
    assetWarning: null,
    chat: [],
    denied: null,
    roomProtected: false,
    passwordPrompt: null,
    passwordNotice: null,
    // Sin esto, el token y la lista de invitaciones de la sala que dejas se
    // quedaban en pantalla al entrar en la siguiente.
    invites: [],
    freshInvite: null,
  });
}

// ── Congelar el audio ────────────────────────────────────────────────────────

/**
 * "Silenciar lo que toca el otro": congela TU motor.
 *
 * No silencia al colaborador — él no reproduce nada en tu máquina, lo que oyes
 * es tu propio motor tocando el proyecto compartido. Lo que hace es dejar de
 * llevarle al kernel los cambios que van entrando: sus comandos se siguen
 * aplicando (la UI converge, el chat sigue, todo llega) pero el audio se queda
 * con el último snapshot. Al desactivarlo se resincroniza al instante con todo
 * lo acumulado.
 */
export function setAudioFrozen(frozen: boolean): void {
  setEngineSyncFrozen(frozen);
  // Del motor, no del argumento: el estado real lo lleva app.ts.
  useCollabStore.setState({
    audioFrozen: isEngineSyncFrozen(),
    frozenPending: hasFrozenChanges(),
  });
}

/** Alterna el congelado del motor (botón del panel). */
export function toggleAudioFrozen(): void {
  setAudioFrozen(!useCollabStore.getState().audioFrozen);
}

// ── Rol ──────────────────────────────────────────────────────────────────────

/**
 * Cambia el rol propio (fuera o dentro de la sala) y lo persiste. Dentro de
 * la sala se publica al momento: el log de comandos filtra desde ya.
 */
/**
 * Rol con el que uno se presenta. Dentro de una sala NO manda: el servidor ya
 * ha repartido y lo suyo es lo que vale (por eso el panel deshabilita el
 * selector en cuanto hay sala).
 */
export function setCollabRole(role: CollabRole): void {
  useCollabStore.setState({ role });
  session?.setRole(role);
  void window.orbit?.settings.set({ [SETTINGS_KEY_ROLE]: role });
}

/** Pide al servidor el rol de otro (solo lo atiende si somos productores). */
export function requestPeerRole(clientId: number, role: CollabRole): void {
  session?.requestPeerRole(clientId, role);
}

// ── Chat de sala ─────────────────────────────────────────────────────────────

/**
 * Manda un mensaje a la sala. Con `beat` queda anclado a esa posición del
 * timeline ("aquí falta un break en el compás 33"). Devuelve false si no hay
 * sesión o el texto está vacío.
 */
export function sendChat(text: string, beat?: number): boolean {
  if (!session) return false;
  return session.sendChat(text, beat !== undefined ? { beat } : {}) !== null;
}

/** Borra un mensaje o nota anclada de la sala. */
export function removeChat(id: string): void {
  session?.removeChat(id);
}

// ── Ajustes persistidos (nombre, URL del servidor y capacidad de sala) ──────

export interface CollabSettings {
  userName: string;
  serverUrl: string;
  role: CollabRole;
  /** Cuánta gente dejará entrar en cada sala el servidor que arranca la app. */
  roomCapacity: number;
  /**
   * Dónde escucha el servidor que arranca la app: `SERVER_HOST_LOCAL` (solo
   * esta máquina), `SERVER_HOST_ALL` (todas las redes) o una IPv4 concreta de
   * la máquina — la del VPN, la de la LAN… Es el desplegable del panel; sin
   * elegir nada, hospedar desde el botón solo vale para pruebas en local.
   */
  serverHost: string;
}

/** Capacidad de sala válida a partir de lo que haya guardado (o de nada). */
export function clampRoomCapacity(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_ROOM_CAPACITY;
  return Math.min(MAX_ROOM_CAPACITY, Math.max(MIN_ROOM_CAPACITY, Math.round(value)));
}

/** Lee nombre/URL/rol/capacidad de settings.json (con defaults si faltan o fuera de Electron). */
export async function loadCollabSettings(): Promise<CollabSettings> {
  const settings = (await window.orbit?.settings.get()) ?? {};
  const name = settings[SETTINGS_KEY_NAME];
  const url = settings[SETTINGS_KEY_URL];
  const role = settings[SETTINGS_KEY_ROLE];
  const capacity = settings[SETTINGS_KEY_CAPACITY];
  const host = settings[SETTINGS_KEY_SERVER_HOST];
  const loaded: CollabSettings = {
    userName: typeof name === 'string' && name.trim() !== '' ? name : DEFAULT_USER_NAME,
    serverUrl: typeof url === 'string' && url.trim() !== '' ? url : DEFAULT_SERVER_URL,
    role: isCollabRole(role) ? role : DEFAULT_ROLE,
    roomCapacity: clampRoomCapacity(capacity),
    // Migración desde la casilla "Abrir a la red" de la 1.3.0: encendida
    // equivalía a escuchar en todas las redes.
    serverHost:
      typeof host === 'string' && host.trim() !== ''
        ? host.trim()
        : settings[SETTINGS_KEY_SERVER_OPEN] === true
          ? SERVER_HOST_ALL
          : SERVER_HOST_LOCAL,
  };
  // El rol vive en el store (lo lee startSession al crear la sesión).
  useCollabStore.setState({ role: loaded.role });
  return loaded;
}

/** Etiqueta visible de un rol ("Productor"…). */
export function roleLabel(role: CollabRole): string {
  return ROLE_LABELS[role];
}

/** Persiste nombre, URL y/o capacidad de sala en settings.json (merge superficial). */
export function saveCollabSettings(patch: Partial<CollabSettings>): void {
  const p: Record<string, unknown> = {};
  if (patch.userName !== undefined) p[SETTINGS_KEY_NAME] = patch.userName;
  if (patch.serverUrl !== undefined) p[SETTINGS_KEY_URL] = patch.serverUrl;
  if (patch.roomCapacity !== undefined) p[SETTINGS_KEY_CAPACITY] = clampRoomCapacity(patch.roomCapacity);
  if (patch.serverHost !== undefined) {
    // El host va por su CANAL PROPIO (la clave está en SETTINGS_LOCKED): el main
    // valida que sea loopback, todas las redes o una interfaz real de esta
    // máquina antes de escribirla, y de paso deja coherente la casilla vieja.
    void window.orbit?.settings.setServerHost?.(patch.serverHost);
  }
  if (Object.keys(p).length > 0) void window.orbit?.settings.set(p);
}
