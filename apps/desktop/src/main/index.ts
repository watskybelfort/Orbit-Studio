import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, screen, session, shell } from 'electron';
import type {
  MenuItemConstructorOptions,
  OpenDialogOptions,
  OpenDialogReturnValue,
  SaveDialogOptions,
  SaveDialogReturnValue,
  WebContents,
} from 'electron';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import {
  copyFile,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
} from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve as resolvePath } from 'node:path';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { homedir, networkInterfaces, release } from 'node:os';
import { randomUUID } from 'node:crypto';
import { isLocale, parseVersionFile, setLocale, tr, versionFileName, type Locale } from '@orbit/core';
import { firstLocale, localeArgs, localeFromInstall } from './first-locale';
import { startBridgeHost, type BridgeHost } from '@orbit/claude-bridge/node/ws-host';
import { generateBridgeToken } from '@orbit/claude-bridge/node/bridge-auth';
import { childWindowId, displayRefOf, restoreChildBounds, type Bounds, type DisplayInfo } from './window-bounds';
import {
  MAIN_WINDOW_KEY,
  captureWindowState,
  createSettledGate,
  parseMainWindowState,
  resolveInitialWindow,
  sameState,
  type MainWindowState,
  type SettledGate,
} from './main-window-state';
import { isBlockedIp, isRealPathWithin, isWriteAllowedBy, realpathOrNearest, type WriteKind } from './path-guard';
import {
  projectOpenDefaultPath,
  projectSaveDefaultPath,
  withRememberedProjectDir,
} from './project-dirs';
import { writeFileAtomic, writeFileAtomicSync } from './atomic-write';
import { createAutosaveExitGate } from './discard-on-exit';
import { CLAUDE_READY_WAIT_MS, CLAUDE_TOOL_TIMEOUT_MS, createClaudeDispatcher } from './claude-dispatch';
import { registerAiIpc } from './ai/ai-host';
import { appMenuTemplate, isDevToolsShortcut } from './app-menu';
import { showBootLogo } from './boot-logo';
import { WINDOW_BG } from './window-bg';
import { createDialogLock } from './dialog-lock';
import { orbitPathFromArgv } from './launch-args';
import { createMainLog } from './main-log';
import { isAllowedPermission } from './permissions';
import { qaInstance, silenceNativeUi } from './qa-instance';
import { createQuitOrder } from './quit-order';
import { REOPEN_KEY, createUpdateFlow } from './update-flow';
import { UPDATE_PUBLIC_KEY } from './update-key';
import { CRASH_BUTTONS, HANG_BUTTONS, createCrashLoopGuard, needsCrashPrompt } from './renderer-recovery';
import { createRecordingStore } from './recording-store';
import { bringProjectAudios, findMissingAudios, writeProjectFolder, type AudioRef } from './project-audios';
import { createRecordingJournal } from './recording-journal';
import { SETTINGS_LOCKED, isAllowedServerHost, requiresNetworkConfirmation } from './settings-guard';
import { UPDATE_REPO, fetchLatestRelease } from './update-check';
import { cleanServerUrl, isLanAddress, type Peer } from './discovery-protocol';
import { isValidRoomCode, normalizeRoomCode } from '@orbit/collab';
import {
  discoveryState,
  knownPeers,
  sendInvite,
  setAnnouncing,
  startDiscovery,
  stopDiscovery,
} from './discovery';
// Solo lo puro (direcciones de escucha, sin red ni Yjs) se importa al
// arrancar. El servidor en sí —yjs, y-protocols, lib0 y ws— se carga con
// `import()` la primera vez que alguien pulsa «Hospedar» (05-H6): antes iba
// entero en el bundle del main y se parseaba en cada arranque para nada.
import {
  HOST_ALL,
  HOST_LOCAL,
  describeAddress,
  hostWasHonored,
  isOpenToNetwork,
  resolveHost,
  sortAddresses,
  type HostAddress,
} from '../../../server/src/host';
import type { ServerHandle } from '@orbit/server';

type ThemeId = 'dark' | 'light' | 'acrylic' | 'auto';
type Settings = Record<string, unknown>;

// QA/depuración: ORBIT_DEBUG_PORT=9223 abre el protocolo CDP en localhost (solo
// si se pide explícitamente y NUNCA en la app empaquetada: en producción, el CDP
// abierto daría control total del renderer a cualquier proceso local).
const debugPort = !app.isPackaged ? process.env['ORBIT_DEBUG_PORT'] : undefined;
if (debugPort) {
  app.commandLine.appendSwitch('remote-debugging-port', debugPort);
}
// QA en paralelo: instancias sin ventana y con su propio puente (qa-instance.ts).
const qa = qaInstance(process.env, app.isPackaged);
if (qa.offscreen) {
  silenceNativeUi({ dialog, shell }, join(app.getPath('userData'), 'qa-archivos'), (line) => console.warn(line));
}

/*
 * El renderer NO baja de prioridad cuando la ventana se minimiza u oculta.
 *
 * Chromium, al ocultarse la página, pasa el proceso renderer de prioridad
 * Normal a Idle (medido en Windows 11: base 8 → 4). Un proceso Idle solo corre
 * cuando nada más quiere CPU, así que con la máquina ocupada (un render, un
 * build, otros programas al 35-65 %) el renderer pasaba SEGUNDOS seguidos sin
 * ejecutar nada: 0 % de CPU, CDP sin contestar, y el puente de Claude
 * esperando hasta «no respondió en 60 s». Volvía al restaurar la ventana.
 * Medido: minimizada sin este switch, se calló en 4 de 4 ciclos de 15 s; con
 * él, 0 silencios en 45 s y compose_beat en 155-369 ms con la ventana oculta.
 *
 * Un DAW tiene que seguir trabajando minimizado (grabar, recibir a la sala,
 * atender a Claude). Solo mantiene la prioridad: la página sigue «hidden» y
 * sin pintar (rAF parado), así que minimizada no gasta en dibujar.
 */
app.commandLine.appendSwitch('disable-renderer-backgrounding');

// ─── Registro persistente (05-H15) ───────────────────────────────────────────
// userData/logs/main.log, rotado y sin la carpeta del usuario (ver
// main-log.ts). Recoge los console.warn/error del main —que empaquetado no van
// a ningún sitio—, las excepciones y promesas sin capturar y los procesos que
// se caen. Con el manejador de `uncaughtException` puesto, Electron ya no saca
// su caja nativa en inglés con el stack: queda en el registro.
const mainLog = createMainLog({ dir: () => join(app.getPath('userData'), 'logs'), home: homedir() });
for (const level of ['warn', 'error'] as const) {
  const original = console[level].bind(console);
  console[level] = (...args: unknown[]) => {
    original(...args);
    mainLog.write(level, ...args);
  };
}
process.on('uncaughtException', (err) => mainLog.write('error', '[main] uncaughtException', err));
process.on('unhandledRejection', (reason) => mainLog.write('error', '[main] unhandledRejection', reason));
app.on('child-process-gone', (_event, details) => {
  if (details.reason !== 'clean-exit') {
    mainLog.write('error', '[main] child-process-gone', details.type, details.reason, details.exitCode);
  }
});
app.on('ready', () => mainLog.write('info', `[main] arranca Orbit ${app.getVersion()} (Electron ${process.versions.electron})`));

const TRANSPARENT_BG = '#00000000';

function isThemeId(v: unknown): v is ThemeId {
  return v === 'dark' || v === 'light' || v === 'acrylic' || v === 'auto';
}

// ─── Ajustes persistidos en userData/settings.json ───────────────────────────

function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json');
}

// Caché en memoria del objeto de ajustes. Cada handler IPC hacía su propio
// `readFileSync` síncrono (a veces dos o tres por operación) en el hilo del
// main; con la caché, el disco solo se toca la primera vez y en cada escritura.
// Todos los escritores pasan por `{ ...readSettings(), ... }`, así que el objeto
// cacheado nunca se muta en sitio: `writeSettings` lo REEMPLAZA por el nuevo.
let settingsCache: Settings | null = null;

function readSettings(): Settings {
  if (settingsCache) return settingsCache;
  try {
    const parsed: unknown = JSON.parse(readFileSync(settingsPath(), 'utf8'));
    settingsCache = typeof parsed === 'object' && parsed !== null ? (parsed as Settings) : {};
  } catch {
    settingsCache = {}; // primer arranque o JSON corrupto: partimos de cero
  }
  return settingsCache;
}

// Escritura ATÓMICA: temporal al lado y rename encima — el mismo patrón que el
// resto de persistencia de la app, en `./atomic-write.ts`, con su porqué (un
// `writeFileSync` directo deja el archivo a medias si el proceso muere durante
// la escritura, y el `readSettings` siguiente cae a `{}` — perdiendo de golpe
// userFolders, recentProjects, friends e installId). El temporal ya no lleva el
// pid a mano porque el módulo compone un nombre único por escritura.
function writeSettings(settings: Settings): void {
  settingsCache = settings;
  const path = settingsPath();
  try {
    writeFileAtomicSync(path, JSON.stringify(settings, null, 2));
  } catch (err) {
    // Sin escritura DIRECTA como último recurso: sería exactamente el bug que
    // esto arregla (truncar el archivo bueno con una escritura que falla a
    // medias). El destino sigue siendo el de antes, que es válido, y la caché
    // queda al día para esta sesión.
    console.warn('[settings] escritura atómica falló:', err);
  }
}

/**
 * Recuerda la carpeta del último `.orbit` abierto o guardado para que los
 * diálogos de abrir/guardar arranquen ahí. Sin cambio no hay escritura: se
 * llama tras cada guardado y no vale la pena tocar disco por lo mismo.
 */
function rememberProjectDir(filePath: string): void {
  const settings = readSettings();
  const next = withRememberedProjectDir(settings, filePath);
  if (next !== settings) writeSettings(next);
}

// ─── Tema de ventana (arquitectura A del skill acrylic-theming) ──────────────
// El blur del escritorio lo compone DWM sobre la ventana entera; el CSS del
// renderer solo tiñe con alfa. `backgroundMaterial` requiere Windows 11
// (build 22000+); fuera de ahí caemos a fondo opaco.

function acrylicSupported(): boolean {
  if (process.platform !== 'win32') return false;
  const build = Number(release().split('.')[2] ?? '0');
  return build >= 22000;
}

function savedTheme(): ThemeId {
  const theme = readSettings()['theme'];
  return isThemeId(theme) ? theme : 'dark';
}

/** El acrílico es un tema oscuro con vidrio. */
const schemeOf = (theme: ThemeId): 'dark' | 'light' | 'system' =>
  theme === 'auto' ? 'system' : theme === 'light' ? 'light' : 'dark';

/** El que se ve. Con «Según Windows», `nativeTheme` tiene que estar ya en `system`. */
const paintedScheme = (theme: ThemeId): 'dark' | 'light' => {
  const scheme = schemeOf(theme);
  return scheme === 'system' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : scheme;
};

/** El fondo de la app en ese tema y en el estilo guardado: lo que se ve de la ventana sin página. */
function opaqueBg(theme: ThemeId): string {
  return WINDOW_BG[readSettings()['uiStyle'] === 'classic' ? 'classic' : 'soft'][paintedScheme(theme)];
}

/** Quita el logo de arranque; null si ya no está. Lo hace el primer `theme:apply`: la página ya pinta. */
let hideBootLogo: (() => void) | null = null;
/** La gráfica ya está en marcha, y lo que se pinte sale en pantalla. */
const gpuReady = new Promise<void>((resolve) => app.once('gpu-info-update', () => resolve()));

/**
 * Conmuta el tema de la ventana EN CALIENTE.
 * Devuelve `true` si el acrílico quedó realmente activo (para que el renderer
 * sepa si el vidrio existe o debe asumir fondo opaco).
 */
function applyWindowTheme(win: BrowserWindow, theme: ThemeId): boolean {
  // Lo que pintan Chromium y Windows por su cuenta (la barra de una ventana suelta,
  // el tinte del acrílico, `prefers-color-scheme`) sigue al tema de Orbit, y al de Windows solo si se elige «Según Windows».
  nativeTheme.themeSource = schemeOf(theme);
  if (theme === 'acrylic' && acrylicSupported()) {
    try {
      win.setBackgroundMaterial('acrylic');
      win.setBackgroundColor(TRANSPARENT_BG);
      return true;
    } catch {
      // el material no está disponible pese al build: cae al teardown opaco
    }
  }
  // Apagar es un teardown real (regla del skill): quitar el material del
  // compositor Y volver a pintar opaco — nada de dejar el cristal a medias.
  try {
    win.setBackgroundMaterial('none');
  } catch {
    // fuera de Windows el material no existe; el fondo opaco basta
  }
  win.setBackgroundColor(opaqueBg(theme));
  return false;
}

// ─── Content-Security-Policy ─────────────────────────────────────────────────
// Red de seguridad contra inyección: aunque el renderer es código propio, una
// CSP corta la exfiltración por fetch/XHR a hosts externos si algo llegara a
// ejecutarse (p. ej. el código de un plugin en el export). Se aplica SOLO al
// renderer empaquetado (loadFile): en desarrollo, vite inyecta un preámbulo
// inline y usa HMR, y una CSP lo rompería.
//
// Notas de por qué cada relajación: 'unsafe-eval' porque el kernel compila los
// plugins JS y el encoder MP3 con new Function; 'unsafe-inline' en style por los
// estilos en línea de React; blob: para el AudioWorklet; y connect-src ws/wss
// porque el servidor de colaboración es una URL configurable (no puede ser solo
// 'self'). El grueso —bloquear fetch/XHR/img a http(s) externos— sigue en pie.
function installCsp(): void {
  if (process.env['ELECTRON_RENDERER_URL']) return; // dev: sin CSP (vite/HMR)
  const csp = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self' ws: wss:",
    "worker-src 'self' blob:",
    "child-src 'self' blob:",
  ].join('; ');
  session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
    cb({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [csp],
      },
    });
  });
}

// ─── Permisos del renderer ───────────────────────────────────────────────────
// Qué se permite y por qué, en `permissions.ts`. Sin este handler, las
// decisiones caen al comportamiento por defecto de Electron para file://.

function installPermissionHandlers(): void {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(isAllowedPermission(permission, qa.offscreen !== null));
  });
  ses.setPermissionCheckHandler((_wc, permission) => isAllowedPermission(permission, qa.offscreen !== null));
}

// ─── Descarga de galerías de plugins (con guarda anti-SSRF) ──────────────────
// El renderer no puede salir a la red (la CSP se lo prohíbe), así que la
// descarga la hace el main. Eso convierte a `gallery:fetch` en el único sitio
// desde el que un renderer comprometido podría alcanzar la red — incluida la
// red INTERNA que el renderer no ve: 127.0.0.1, la config del router
// (192.168.x.1), paneles de intranet o el 169.254.169.254 de metadatos en la
// nube. Por eso cada host al que se va a conectar se resuelve por DNS y se
// rechaza si apunta a loopback, link-local o rango privado, los redirects se
// siguen a mano revalidando cada salto (un host "de galería" legítimo podría
// redirigir a 127.0.0.1 y colarse por la puerta de atrás), y la conexión se
// hace contra la IP YA VALIDADA, no contra la que resuelva el sistema en el
// último momento (TOCTOU de DNS: ver `resolvePublicTarget`).

const GALLERY_MAX_BYTES = 2 * 1024 * 1024;
const GALLERY_TIMEOUT_MS = 10_000;
const GALLERY_MAX_REDIRECTS = 4;

/** IP ya validada contra la que se conecta la descarga. */
interface PinnedTarget {
  address: string;
  family: number;
}

/**
 * Resuelve el host y lanza si CUALQUIERA de sus IPs es interna. Devuelve además
 * la IP concreta contra la que hay que conectar: validar y después dejar que el
 * cliente HTTP vuelva a resolver por su cuenta deja una ventana (TOCTOU de DNS)
 * en la que la respuesta puede cambiar de pública a interna entre la
 * comprobación y la conexión.
 */
async function resolvePublicTarget(hostname: string): Promise<PinnedTarget> {
  const bare = hostname.replace(/^\[|\]$/g, '');
  const literal = isIP(bare);
  if (literal) {
    if (isBlockedIp(bare)) throw new Error(tr(`Destino no permitido (red interna): ${hostname}`, `Destination not allowed (internal network): ${hostname}`));
    return { address: bare, family: literal };
  }
  let addrs;
  try {
    addrs = await lookup(bare, { all: true });
  } catch {
    throw new Error(tr(`No se pudo resolver el host de la galería: ${hostname}`, `Couldn't resolve the gallery host: ${hostname}`));
  }
  if (addrs.length === 0 || addrs.some((a) => isBlockedIp(a.address))) {
    throw new Error(tr(`Destino no permitido (red interna): ${hostname}`, `Destination not allowed (internal network): ${hostname}`));
  }
  const first = addrs[0]!;
  return { address: first.address, family: first.family };
}

/** Un salto ya resuelto: estado, Location (si es redirect) y cuerpo del tope. */
interface GalleryHop {
  status: number;
  location: string | null;
  body: string;
}

/**
 * Pide la URL conectándose a LA IP YA VALIDADA (`lookup` fijado), no volviendo a
 * resolver: un DNS que responda distinto en la segunda consulta no llega a
 * abrir el socket. El cuerpo se lee por trozos con corte, así que no se
 * bufferiza una respuesta gigante ni se confía en el `content-length`.
 */
function requestPinned(url: URL, target: PinnedTarget, signal: AbortSignal): Promise<GalleryHop> {
  return new Promise((resolve, reject) => {
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = send(
      url,
      {
        method: 'GET',
        headers: { accept: 'text/plain, application/json;q=0.9, */*;q=0.8' },
        lookup: (_host, _opts, callback) => callback(null, target.address, target.family),
        signal,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        let done = false;
        const fail = (err: Error) => {
          if (done) return;
          done = true;
          reject(err);
          res.destroy();
        };
        res.on('data', (chunk: Buffer) => {
          if (done) return;
          total += chunk.byteLength;
          if (total > GALLERY_MAX_BYTES) {
            fail(new Error(tr('La galería pasa del tope de 2 MB', 'The gallery exceeds the 2 MB limit')));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (done) return;
          done = true;
          resolve({
            status: res.statusCode ?? 0,
            location: res.headers.location ?? null,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
        res.on('error', fail);
      },
    );
    req.on('error', reject);
    req.end();
  });
}

/**
 * Descarga el TEXTO de una galería con las tres guardas: solo http(s), destino
 * público (resuelto por DNS en cada salto y con la IP FIJADA para conectarse) y
 * cuerpo leído por streaming con corte en cuanto pasa del tope.
 */
async function fetchGalleryText(url: string): Promise<string> {
  let current: URL;
  try {
    current = new URL(url);
  } catch {
    throw new Error(tr(`URL no válida: ${url}`, `Invalid URL: ${url}`));
  }
  const signal = AbortSignal.timeout(GALLERY_TIMEOUT_MS);
  for (let hop = 0; hop <= GALLERY_MAX_REDIRECTS; hop++) {
    if (current.protocol !== 'http:' && current.protocol !== 'https:') {
      throw new Error(tr('Solo se descargan galerías por http o https', 'Galleries can only be downloaded over http or https'));
    }
    const target = await resolvePublicTarget(current.hostname);
    const response = await requestPinned(current, target, signal);
    // Los 3xx se siguen a mano para poder revalidar el host de cada salto.
    if (response.status >= 300 && response.status < 400) {
      if (!response.location) throw new Error(tr(`Redirección sin destino (${response.status})`, `Redirect without a destination (${response.status})`));
      current = new URL(response.location, current); // resuelve relativas
      continue;
    }
    if (response.status < 200 || response.status >= 300) {
      throw new Error(tr(`La galería respondió ${response.status}`, `The gallery responded ${response.status}`));
    }
    return response.body;
  }
  throw new Error(tr(`Demasiadas redirecciones (>${GALLERY_MAX_REDIRECTS})`, `Too many redirects (>${GALLERY_MAX_REDIRECTS})`));
}

// ─── Guardas de ruta (contra symlinks/junctions) ─────────────────────────────
// Las guardas de "esta ruta está dentro de la carpeta permitida" comparaban
// prefijos de CADENA sobre la ruta resuelta, pero no seguían enlaces: un symlink
// (o junction, que en Windows no necesita admin) cuyo nombre cae dentro de la
// carpeta autorizada pasa el prefijo y la lectura/escritura sigue el enlace
// FUERA de ella — p. ej. leer `~/.orbit/bridge.json` a través de un enlace
// plantado en una carpeta de sonidos registrada. Resolver `realpath` antes de
// comparar lo cierra. `pathWithin`, `isRealPathWithin` e `isBlockedIp` viven en ./path-guard,
// con tests, sin Electron).

// ─── Ventanas desacopladas ───────────────────────────────────────────────────
// El renderer saca un editor a una ventana nativa con `window.open('',
// 'orbit-<id>')` y porta ahí su contenido (mismo contexto JS). Desde aquí se
// le da lo que tiene una ventana de verdad y un popup no: su sitio recordado
// entre sesiones —para que el mixer VIVA en el segundo monitor y no haya que
// arrastrarlo cada arranque— y la opción de dejarla siempre encima.

const DETACHED_BOUNDS = 'detachedBounds';
const DETACHED_ON_TOP = 'detachedAlwaysOnTop';
/** El arrastre llega en ráfaga: se apunta el sitio cuando para. */
const BOUNDS_SAVE_DELAY_MS = 400;

/** Ventana nativa de cada editor fuera, por id ('mixer', 'pianoRoll'…). */
const detachedWindows = new Map<string, BrowserWindow>();

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/** Monitores de AHORA: área útil (sin barra de tareas), id y escala. */
function displaysNow(): DisplayInfo[] {
  return screen.getAllDisplays().map((d) => ({ id: d.id, workArea: d.workArea, scaleFactor: d.scaleFactor }));
}

/** El monitor donde cae (la mayor parte de) una ventana. */
function displayOf(bounds: Bounds): DisplayInfo {
  const d = screen.getDisplayMatching(bounds);
  return { id: d.id, workArea: d.workArea, scaleFactor: d.scaleFactor };
}

/**
 * Sitio guardado de ese editor, ya comprobado contra las pantallas actuales.
 * Prefiere SU monitor (guardado por id y origen): si Windows reordena las
 * pantallas, el mixer sigue al monitor y no a unas coordenadas viejas.
 */
function savedDetachedBounds(id: string, settings: Settings): Bounds | null {
  return restoreChildBounds(recordOf(settings[DETACHED_BOUNDS])[id], displaysNow());
}

function detachedOnTop(id: string, settings: Settings): boolean {
  return recordOf(settings[DETACHED_ON_TOP])[id] === true;
}

/**
 * Lo que hay que guardar de esa hija: su sitio y su monitor. `null` si no hay
 * nada que apuntar (cerrada o minimizada: sus bounds no dicen dónde vive).
 */
function detachedEntry(win: BrowserWindow): Record<string, number> | null {
  if (win.isDestroyed() || win.isMinimized()) return null;
  const bounds = win.getBounds();
  return { ...bounds, ...displayRefOf(displayOf(bounds)) };
}

/** Apunta dónde ha quedado la ventana (merge sobre lo que ya hubiera). */
function rememberDetachedBounds(id: string, win: BrowserWindow): void {
  const entry = detachedEntry(win);
  if (!entry) return;
  const settings = readSettings();
  writeSettings({
    ...settings,
    [DETACHED_BOUNDS]: { ...recordOf(settings[DETACHED_BOUNDS]), [id]: entry },
  });
}

/**
 * Adopta la ventana hija recién creada. El sitio ya se le pasó al construirla
 * (en overrideBrowserWindowOptions, para que no aparezca en un lado y salte
 * al otro); aquí quedan el registro, el siempre-encima y el seguimiento.
 */
function adoptDetachedWindow(child: BrowserWindow, frameName: string): void {
  const id = childWindowId(frameName);
  if (!id) return;
  detachedWindows.set(id, child);
  if (detachedOnTop(id, readSettings())) child.setAlwaysOnTop(true);
  // Sin barra de menú: con frame nativo y `autoHideMenuBar`, Alt sacaba
  // «File Edit View…» en inglés, y en un DAW Alt se pulsa a todas horas (05-H1).
  child.removeMenu();
  child.webContents.on('before-input-event', (event, input) => {
    if (isDevToolsShortcut(input, !app.isPackaged)) {
      event.preventDefault();
      child.webContents.toggleDevTools();
    }
  });

  // Las mismas dos redes que la ventana principal. Las hijas heredan el preload
  // con la API `orbit` (en sandbox, pero con la API entera), así que una
  // navegación a una página ajena AQUÍ le daría a esa página `file.write`,
  // `settings` y compañía. Hoy no hay nada en el DOM de estas ventanas que navegue, pero la red no puede
  // estar puesta solo en una de las ventanas que comparten el mismo preload.
  child.webContents.setWindowOpenHandler((details) => {
    if (/^https?:\/\//i.test(details.url)) void shell.openExternal(details.url);
    return { action: 'deny' };
  });
  child.webContents.on('will-navigate', (e, url) => {
    if (url !== child.webContents.getURL()) {
      e.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    }
  });

  let timer: NodeJS.Timeout | null = null;
  const soon = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      rememberDetachedBounds(id, child);
    }, BOUNDS_SAVE_DELAY_MS);
  };
  child.on('move', soon);
  child.on('resize', soon);
  child.on('close', () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    rememberDetachedBounds(id, child);
  });
  child.on('closed', () => {
    if (detachedWindows.get(id) === child) detachedWindows.delete(id);
  });
}

/**
 * Cerrar la app se lleva las hijas por delante: hay que apuntarlas antes.
 * Devuelve el parche en vez de escribir: el cierre junta las hijas y la
 * principal en UNA escritura atómica, no en N seguidas.
 */
function allDetachedBoundsPatch(settings: Settings): Settings {
  const entries = { ...recordOf(settings[DETACHED_BOUNDS]) };
  let changed = false;
  for (const [id, child] of detachedWindows) {
    const entry = detachedEntry(child);
    if (!entry) continue;
    entries[id] = entry;
    changed = true;
  }
  return changed ? { [DETACHED_BOUNDS]: entries } : {};
}

// ─── Ventana principal ───────────────────────────────────────────────────────

/** Ventana viva más reciente: destino de las tool calls del puente Claude. */
let mainWindow: BrowserWindow | null = null;
/** El renderer dice si el proyecto tiene cambios sin guardar (canal `app:dirty`). */
let unsavedChanges = false;
/**
 * Hay un «Guardar y salir» esperando al renderer. Mientras esté puesto, un
 * segundo intento de cierre (X o Alt+F4 otra vez) se ignora en vez de reabrir
 * el aviso: el usuario ya decidió y está en el diálogo de guardar.
 */
let closeRequestInFlight = false;
/**
 * El aviso «¿Guardar?» está en pantalla. Con la caja asíncrona el cierre no
 * espera a la respuesta, así que una segunda X mientras sigue abierta tiene
 * que ignorarse en vez de apilar otro aviso.
 */
let closePromptOpen = false;
/** La app está saliendo: los renderers que se van no son caídas que avisar. */
let appQuitting = false;
const quitOrder = createQuitOrder({
  mainAlive: () => mainWindow !== null && !mainWindow.isDestroyed(),
  closeMain: () => mainWindow?.close(),
  quit: () => app.quit(),
});

/**
 * Actualizar desde la app (update-flow.ts). Sin clave pública, o sin instalar, está
 * apagado: el aviso lleva a la página de la versión, como siempre.
 */
const updateFlow = createUpdateFlow({
  enabled: UPDATE_PUBLIC_KEY !== '' && app.isPackaged && process.platform === 'win32' && !qa.offscreen,
  source: {
    baseUrl: (version) => `https://github.com/${UPDATE_REPO}/releases/download/v${version}/`,
    publicKey: UPDATE_PUBLIC_KEY,
    current: app.getVersion(),
    // La misma carpeta donde el instalador deja su copia (APP_INSTALLER_STORE_FILE).
    // Una de prueba usa la de su perfil: esa es de la app instalada.
    cacheDir: join((app.isPackaged && process.env['LOCALAPPDATA']) || app.getPath('userData'), '@orbitdesktop-updater'),
  },
  send: (channel, payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
  },
  closeMain: () => mainWindow?.close(),
  launch: (installer, args) => {
    spawn(installer, args, { detached: true, stdio: 'ignore' })
      .on('error', (e) => console.warn(`[update] Windows no deja abrir el instalador: ${e.name}`))
      .unref();
  },
  relaunch: () => app.relaunch(),
  recents: () => readRecents(),
  saveReopen: (value) => {
    const next: Settings = { ...readSettings() };
    if (value) next[REOPEN_KEY] = value;
    else delete next[REOPEN_KEY];
    writeSettings(next);
  },
  readReopen: () => readSettings()[REOPEN_KEY],
  log: (line) => console.warn(line),
});

/**
 * Compuerta «geometría asentada» de cada ventana principal, por su
 * webContents (que es lo que trae cada IPC). El renderer espera a que se abra
 * antes de medir su escritorio interno (ver `createSettledGate`).
 */
const settledGates = new WeakMap<WebContents, SettledGate>();

/** Mover o redimensionar llega en ráfaga: la geometría se apunta cuando para. */
const MAIN_BOUNDS_SAVE_DELAY_MS = 500;

/** Foto del estado de la ventana principal para `captureWindowState`. */
function snapshotOf(win: BrowserWindow): Parameters<typeof captureWindowState>[1] {
  const normalBounds = win.getNormalBounds();
  const isMaximized = win.isMaximized();
  const isFullScreen = win.isFullScreen();
  // Maximizada, el monitor es el que ocupa AHORA, no el de sus bounds normales:
  // tiene que volver a maximizarse donde estaba.
  const where = isMaximized || isFullScreen ? win.getBounds() : normalBounds;
  return {
    normalBounds,
    isMaximized,
    isMinimized: win.isMinimized(),
    isFullScreen,
    display: displayOf(where),
  };
}

/**
 * «Salir sin guardar» aparta el autosave pendiente para que no se ofrezca al
 * volver a abrir (ver discard-on-exit.ts). Una sola por proceso: hay una sola
 * ventana principal.
 */
const autosaveExitGate = createAutosaveExitGate(() => join(app.getPath('userData'), 'autosave'));

/** El idioma del primer arranque, o null si ya había ajustes (first-locale.ts). */
function startLocale(): Locale | null {
  // Una copia de prueba sale siempre en español, sea cual sea el Windows, salvo que pida otro.
  if (qa.offscreen) return localeFromInstall(`idioma=${process.env['ORBIT_QA_IDIOMA'] ?? ''}`);
  let ini: string | null = null;
  try {
    if (app.isPackaged) ini = readFileSync(join(process.resourcesPath, 'instalacion.ini'), 'utf8');
  } catch {
    // Instalado con una versión de antes, o sin instalador: manda Windows.
  }
  return firstLocale(existsSync(settingsPath()), ini, app.getPreferredSystemLanguages());
}

function createWindow(): BrowserWindow {
  // Una ventana nueva (macOS: la app sigue viva sin ventanas) vuelve a guardar.
  autosaveExitGate.reopen();
  const locale = startLocale();
  if (locale) setLocale(locale);
  const settings = readSettings();
  // Antes de crearla: hasta que hay algo pintado, Windows la enseña con su color para ese esquema.
  nativeTheme.themeSource = schemeOf(savedTheme());
  const scheme = paintedScheme(savedTheme());

  // Tamaño, sitio y monitor de la última sesión, comprobados contra las
  // pantallas de AHORA. Van en las opciones de construcción (como las hijas):
  // un setBounds después la haría aparecer en un sitio y saltar a otro.
  let lastState: MainWindowState | null = parseMainWindowState(settings[MAIN_WINDOW_KEY]);
  const initial = resolveInitialWindow(lastState, displaysNow(), screen.getPrimaryDisplay().id);

  const win = new BrowserWindow({
    title: 'Orbit Studio',
    icon: join(__dirname, '../../resources/icon.ico'),
    x: initial.bounds.x,
    y: initial.bounds.y,
    width: initial.bounds.width,
    height: initial.bounds.height,
    minWidth: 960,
    minHeight: 600,
    show: false,
    // Sin `frame: false`: con frame quitado del todo, DWM no compone el
    // backgroundMaterial (bug de Electron) y el acrílico sale sin blur.
    // titleBarStyle 'hidden' ya da la ventana sin barra nativa.
    titleBarStyle: 'hidden',
    backgroundColor: WINDOW_BG.soft[scheme],
    webPreferences: {
      // Preload en CJS y renderer en sandbox (05-H11): el preload solo habla
      // por contextBridge/ipcRenderer, así que no necesita Node. Las hijas
      // desacopladas heredan estas mismas preferencias.
      preload: join(__dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      additionalArguments: localeArgs(locale),
      ...(qa.offscreen ? { offscreen: true } : {}),
    },
    ...(qa.offscreen ? { x: 0, y: 0, ...qa.offscreen } : {}),
  });

  // Ventanas desacopladas: el renderer hace window.open('') y porta el editor
  // ahí (mismo contexto JS). Frame nativo normal — mover/cerrar es del OS.
  // SOLO se permite about:blank/'' : las ventanas hijas heredan el preload con
  // la API orbit, así que abrir una URL externa aquí sería darle
  // a esa página acceso a file.write, settings, etc. Los enlaces http(s) van al
  // navegador del sistema; el resto se deniega.
  win.webContents.setWindowOpenHandler((details) => {
    const url = details.url;
    if (url !== '' && url !== 'about:blank') {
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
      return { action: 'deny' };
    }
    // Sitio de la última vez, si ese monitor sigue estando: va en las OPCIONES
    // de construcción (y no con un setBounds después) para que la ventana no
    // aparezca en mitad de la pantalla principal y salte al segundo monitor.
    const id = childWindowId(details.frameName);
    // Una hija que no es una ventana desacoplada nuestra NO se abre: heredaría
    // el preload con `file`, `settings` y `plugins` y la ventana no pasaría por
    // las guardas de navegación (adoptDetachedWindow sale antes de ponerlas).
    if (!id) return { action: 'deny' };
    const saved = savedDetachedBounds(id, readSettings());
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        title: 'Orbit Studio',
        icon: join(__dirname, '../../resources/icon.ico'),
        minWidth: 320,
        minHeight: 220,
        autoHideMenuBar: true,
        backgroundColor: opaqueBg(savedTheme()),
        ...(saved ?? {}),
        ...(qa.offscreen ? { show: false } : {}),
      },
    };
  });

  win.webContents.on('did-create-window', (child, details) =>
    adoptDetachedWindow(child, details.frameName),
  );

  // La app es una SPA: nunca navega el documento de nivel superior. Cualquier
  // will-navigate a una URL distinta (un enlace, un location.href inyectado) se
  // bloquea; los http(s) se abren fuera. HMR recarga la MISMA URL, así que en
  // desarrollo no molesta.
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win.webContents.getURL()) {
      e.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    }
  });

  win.on('maximize', () => win.webContents.send('window:maximized-changed', true));
  win.on('unmaximize', () => win.webContents.send('window:maximized-changed', false));

  // F11 = pantalla completa. Se atiende aquí y no en el renderer: funciona
  // aunque el foco esté en un campo de texto y no depende de ningún atajo de
  // la UI. El estado se guarda con el resto de la geometría.
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11' && !input.alt && !input.control && !input.meta) {
      event.preventDefault();
      win.setFullScreen(!win.isFullScreen());
      return;
    }
    // DevTools solo en desarrollo: sin el menú por defecto de Electron ya no
    // hay Ctrl+Shift+I, y empaquetada no debe haberlo (05-H1).
    if (isDevToolsShortcut(input, !app.isPackaged)) {
      event.preventDefault();
      win.webContents.toggleDevTools();
    }
  });

  /*
   * Geometría de la principal entre sesiones. Cada cambio (mover, redimensionar,
   * maximizar, pantalla completa) programa un guardado con retardo; el cierre lo
   * fuerza en el acto. No se apunta nada hasta que la ventana se asentó: la
   * maximización del arranque no es una decisión del usuario.
   */
  const gate = createSettledGate();
  settledGates.set(win.webContents, gate);
  let boundsTimer: NodeJS.Timeout | null = null;
  const captureMain = (): Settings => {
    if (win.isDestroyed() || !gate.isSettled()) return {};
    const next = captureWindowState(lastState, snapshotOf(win));
    if (sameState(next, lastState)) return {};
    lastState = next;
    return { [MAIN_WINDOW_KEY]: next };
  };
  const saveMainSoon = () => {
    if (!gate.isSettled()) return;
    if (boundsTimer) clearTimeout(boundsTimer);
    boundsTimer = setTimeout(() => {
      boundsTimer = null;
      const patch = captureMain();
      if (Object.keys(patch).length > 0) writeSettings({ ...readSettings(), ...patch });
    }, MAIN_BOUNDS_SAVE_DELAY_MS);
  };
  win.on('move', saveMainSoon);
  win.on('resize', saveMainSoon);
  win.on('maximize', saveMainSoon);
  win.on('unmaximize', saveMainSoon);
  win.on('enter-full-screen', saveMainSoon);
  win.on('leave-full-screen', saveMainSoon);

  /*
   * Guardia de cierre.
   *
   * Va en el main y no en el botón de la barra de título porque el renderer no
   * se entera de un Alt+F4, de la X del sistema ni de un cierre de sesión: el
   * único sitio donde se puede parar el cierre es aquí. El renderer mantiene el
   * flag al día por `app:dirty`.
   *
   * "Guardar y salir" no guarda desde el main (el que sabe serializar es el
   * renderer): se le pide que guarde, y su `markClean` deja el flag a false, con
   * lo que el `close()` de después ya no encuentra nada que preguntar.
   */
  // Si el renderer muere, no hay quien guarde ni quien responda a
  // 'app:save-and-close': se deja cerrar (el último autosave sigue en disco y se
  // ofrece como recuperación al arrancar). Quedarse con la ventana clavada
  // contra un renderer muerto es peor que cerrarla.
  win.webContents.on('render-process-gone', () => {
    unsavedChanges = false;
    closeRequestInFlight = false;
  });

  /*
   * Renderer caído o colgado (05-H2). Los botones de la ventana los pinta el
   * DOM: sin renderer, la ventana queda vacía y sin forma de cerrarla salvo
   * Alt+F4. Aquí el main saca su propia caja (asíncrona, como todas: ver
   * 05-H3). Recargar vuelve a cargar la página, y el renderer ofrece al
   * arrancar el autoguardado como siempre. La regla anti-bucle y los textos
   * de los botones, en `renderer-recovery.ts`.
   */
  const crashGuard = createCrashLoopGuard();
  let recoveryPromptOpen = false;
  /** Caja de «no responde» abierta: si después se cae del todo, se cierra para dar paso a la de caída. */
  let hangPrompt: AbortController | null = null;
  /** La recarga de un renderer colgado lo mata a propósito: esa caída no se avisa. */
  let expectingKill = false;
  win.webContents.on('render-process-gone', (_event, details) => {
    mainLog.write('error', '[renderer] render-process-gone', details.reason, details.exitCode);
    if (expectingKill) {
      expectingKill = false;
      return;
    }
    if (hangPrompt) {
      hangPrompt.abort();
      hangPrompt = null;
      recoveryPromptOpen = false;
    }
    if (win.isDestroyed() || recoveryPromptOpen || !needsCrashPrompt(details.reason, appQuitting)) return;
    const offer = crashGuard.record();
    const buttons =
      offer === 'close-only'
        ? [tr('Cerrar', 'Close')]
        : [tr('Recargar', 'Reload'), tr('Cerrar', 'Close')];
    recoveryPromptOpen = true;
    void dialog
      .showMessageBox(win, {
        type: 'error',
        buttons,
        defaultId: 0,
        cancelId: buttons.length - 1,
        noLink: true,
        title: 'Orbit Studio',
        message: tr('Orbit Studio se ha cerrado inesperadamente.', 'Orbit Studio closed unexpectedly.'),
        detail:
          offer === 'close-only'
            ? tr(
                'Se ha caído varias veces seguidas. Ciérralo y vuelve a abrirlo: te ofrecerá recuperar el último autoguardado.',
                'It crashed several times in a row. Close it and open it again: it will offer to recover the last autosave.',
              )
            : tr(
                'Al recargar, Orbit te ofrecerá recuperar el último autoguardado.',
                'After reloading, Orbit will offer to recover the last autosave.',
              ),
      })
      .then(({ response }) => {
        recoveryPromptOpen = false;
        if (win.isDestroyed()) return;
        if (offer === 'reload-or-close' && response === CRASH_BUTTONS.reload) win.webContents.reload();
        else win.close();
      });
  });

  win.on('unresponsive', () => {
    mainLog.write('warn', '[renderer] unresponsive');
    if (win.isDestroyed() || recoveryPromptOpen || appQuitting) return;
    recoveryPromptOpen = true;
    // Si el renderer vuelve en sí con la caja abierta, la caja se va sola.
    const abort = new AbortController();
    hangPrompt = abort;
    const onResponsive = () => {
      if (hangPrompt === abort) {
        hangPrompt = null;
        recoveryPromptOpen = false;
      }
      abort.abort();
    };
    win.once('responsive', onResponsive);
    void dialog
      .showMessageBox(win, {
        type: 'warning',
        buttons: [tr('Esperar', 'Wait'), tr('Recargar', 'Reload'), tr('Cerrar', 'Close')],
        defaultId: HANG_BUTTONS.wait,
        cancelId: HANG_BUTTONS.wait,
        noLink: true,
        signal: abort.signal,
        title: 'Orbit Studio',
        message: tr('Orbit Studio no responde.', 'Orbit Studio is not responding.'),
        detail: tr(
          'Puedes esperar a que termine, o recargar: al recargar, Orbit te ofrecerá recuperar el último autoguardado.',
          'You can wait for it to finish, or reload: after reloading, Orbit will offer to recover the last autosave.',
        ),
      })
      .then(({ response }) => {
        win.removeListener('responsive', onResponsive);
        if (abort.signal.aborted) return; // volvió en sí, o la caja de caída la sustituyó
        hangPrompt = null;
        recoveryPromptOpen = false;
        if (win.isDestroyed()) return;
        if (response === HANG_BUTTONS.reload) {
          unsavedChanges = false;
          closeRequestInFlight = false;
          expectingKill = true;
          // Un renderer colgado no atiende un reload: primero se mata.
          win.webContents.forcefullyCrashRenderer();
          win.webContents.reload();
        } else if (response === HANG_BUTTONS.close) {
          // destroy y no close: el aviso de «¿Guardar?» necesitaría al renderer
          // colgado para guardar. El autoguardado sigue en disco.
          win.destroy();
        }
      });
  });

  win.on('close', (e) => {
    if (!unsavedChanges || win.isDestroyed()) return;
    // Renderer colgado/caído: no se puede guardar ni esperar respuesta.
    if (win.webContents.isCrashed()) return;
    e.preventDefault();
    appQuitting = false; // parar un cierre anula también el «Salir» que lo pidió
    // Ya se le pidió guardar y está en ello. Antes, a los 8 s, este mismo
    // handler volvía a llamar a close() y el aviso reaparecía ENCIMA del
    // diálogo de «Guardar como»; el usuario veía dos veces la misma pregunta y
    // podía encolar dos guardados. Ahora el cierre espera a que el renderer
    // termine o cancele (`app:save-and-close-cancelled`).
    if (closeRequestInFlight) return;
    // El aviso ya está abierto: una segunda X no apila otro.
    if (closePromptOpen) return;
    // Caja ASÍNCRONA (05-H3): la síncrona paraba el bucle de eventos del main
    // mientras el usuario decidía, y con él el servidor de colaboración y el
    // host del puente de Claude, que corren en este mismo proceso. Los
    // compañeros de la sala dejaban de recibir y las tool calls esperaban.
    closePromptOpen = true;
    void dialog.showMessageBox(win, {
      type: 'warning',
      buttons: [tr('Guardar y salir', 'Save and quit'), tr('Salir sin guardar', 'Quit without saving'), tr('Cancelar', 'Cancel')],
      defaultId: 0,
      cancelId: 2,
      title: 'Orbit Studio',
      message: tr('El proyecto tiene cambios sin guardar.', 'The project has unsaved changes.'),
      detail: tr(
        'Si sales ahora se perderá lo que hayas hecho desde el último guardado.',
        'If you quit now, everything since the last save will be lost.',
      ),
    }).then(({ response: choice }) => {
      closePromptOpen = false;
      if (win.isDestroyed()) return;
      if (choice === 2) {
        quitOrder.stayed();
        updateFlow.stayed();
      }
      if (choice === 1) {
        unsavedChanges = false;
        closeRequestInFlight = false;
        // Elegido a propósito: lo pendiente no se ofrece al volver a abrir, y el
        // renderer no puede recrearlo en lo que tarda la ventana en irse.
        autosaveExitGate.discard();
        win.close();
      } else if (choice === 0) {
        // Se le pide al renderer que guarde y vuelva a cerrar. El flag queda
        // puesto hasta que confirme limpio o cancele: no hay timeout que reabra
        // el aviso mientras el usuario elige dónde guardar.
        closeRequestInFlight = true;
        win.webContents.send('app:save-and-close');
      }
    });
  });
  win.on('closed', () => {
    closeRequestInFlight = false;
  });
  // Al cerrar la principal, las hijas se van con ella sin dar tiempo a su
  // propio 'close': su sitio se apunta desde aquí, junto con la geometría de la
  // principal y en UNA sola escritura. Si el cierre se cancela después (cambios
  // sin guardar → Cancelar) no pasa nada: solo se escribió geometría.
  win.on('close', () => {
    if (boundsTimer) {
      clearTimeout(boundsTimer);
      boundsTimer = null;
    }
    const base = readSettings();
    const patch: Settings = { ...allDetachedBoundsPatch(base), ...captureMain() };
    if (Object.keys(patch).length > 0) writeSettings({ ...base, ...patch });
  });
  win.on('closed', () => {
    if (boundsTimer) clearTimeout(boundsTimer);
    boundsTimer = null;
  });

  // Se enseña con el logo, sin esperar a la página (INS-09), en su sitio y con
  // su estado: `maximize()` sobre la ventana oculta la enseña directamente
  // maximizada, sin pasar por 1440×900 ni parpadear. Una copia de prueba sin
  // ventana no enseña nada.
  if (!qa.offscreen) hideBootLogo = showBootLogo(win, scheme);
  let shown = false;
  const show = (): void => {
    if (shown || win.isDestroyed()) return;
    shown = true;
    if (!qa.offscreen) {
      if (initial.fullScreen) win.setFullScreen(true);
      else if (initial.maximize) win.maximize();
      if (!win.isVisible()) win.show();
    }
    mainLog.write('info', '[main] ventana lista');
    // Este tamaño ya es el definitivo. El renderer lo espera para medir su
    // escritorio y para poner su logo justo encima de este.
    const [width = 0, height = 0] = win.getContentSize();
    gate.settle({ width, height });
  };
  // El logo lo pinta la gráfica, y antes de que arranque la ventana sale vacía y
  // negra, también en claro. Con el PC ocupado tarda: a los 700 ms sale igual.
  void gpuReady.then(show);
  setTimeout(show, 700);
  win.once('ready-to-show', show);

  mainWindow = win;
  // Puente de Claude: un documento nuevo (recarga, también la de Vite en
  // desarrollo) o un renderer caído pierden las llamadas que tenían en vuelo;
  // el despachador las falla al momento en vez de esperar 60 s.
  win.webContents.on('did-navigate', () => {
    if (mainWindow === win) claudeDispatch.markGone('reload');
  });
  win.webContents.on('render-process-gone', () => {
    if (mainWindow === win) claudeDispatch.markGone('crash');
  });
  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
      quitOrder.mainClosed();
      claudeDispatch.markGone('closed');
    }
  });
  return win;
}

/**
 * La página, cuando ya hay quien conteste a lo que pida. Si cerraron la ventana
 * mientras se veía el logo, no hay nada que cargar.
 */
function loadPage(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  const dev = process.env['ELECTRON_RENDERER_URL'];
  if (dev) void win.loadURL(dev);
  else void win.loadFile(join(__dirname, '../renderer/index.html'));
}

// ─── Puente Claude (MCP) ─────────────────────────────────────────────────────
// El host WS (packages/claude-bridge) escucha en localhost:7855; cada tool
// call se reenvía al renderer por IPC, donde el ToolExecutor la ejecuta contra
// el ProjectStore vivo, y la respuesta vuelve por la pasarela genérica
// 'claude:tool-result'.

// Cola, entrega y errores de las llamadas: ver `claude-dispatch.ts` (por qué
// una recarga de la página o un renderer caído ya no se comen 60 s en silencio).
const claudeDispatch = createClaudeDispatcher({
  send: (msg) => {
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
    if (!win || win.webContents.isDestroyed()) throw new Error(tr('Orbit Studio no tiene ninguna ventana abierta', 'Orbit Studio has no open window'));
    win.webContents.send('claude:tool-call', msg);
  },
  newId: randomUUID,
  timeoutMs: CLAUDE_TOOL_TIMEOUT_MS,
  readyWaitMs: CLAUDE_READY_WAIT_MS,
});

let bridgeHost: BridgeHost | null = null;

// ─── Servidor de colaboración en proceso ─────────────────────────────────────
// El panel de colaboración puede arrancar el servidor (apps/server) DENTRO del
// proceso main, para no tener que abrir una terminal aparte. Escucha en
// localhost por defecto (sin auth, ver el hardening del server). Las salas se
// guardan en userData/collab-rooms (./rooms sería de solo lectura empaquetado).

let collabServer: ServerHandle | null = null;
/** Dirección que se pidió en el panel al arrancar (para saber si se cumplió). */
let collabServerWanted: string | undefined;

/**
 * IPv4 de esta máquina con las que otro puede entrar a la sala, etiquetadas y
 * ordenadas para el desplegable del panel: la del VPN primero (es la que se
 * comparte para tocar con alguien de fuera), lo virtual y el 169.254 al final.
 */
function localAddresses(): { address: string; label: string }[] {
  const found: HostAddress[] = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const net of list ?? []) {
      if (net.family === 'IPv4' && !net.internal) found.push({ name, address: net.address });
    }
  }
  return sortAddresses(found).map((entry) => ({
    address: entry.address,
    label: describeAddress(entry),
  }));
}

function collabServerStatus(): {
  running: boolean;
  port?: number;
  host?: string;
  roomCapacity?: number;
  /** El servidor acepta conexiones de fuera de esta máquina. */
  openToNetwork?: boolean;
  /** Dirección que hay que dar a los demás (la elegida, o la mejor si escucha en todas). */
  shareAddress?: string;
  /** false si se pidió una IP que ya no existe y hubo que quedarse en local. */
  hostHonored?: boolean;
} {
  if (!collabServer) return { running: false };
  const host = collabServer.host;
  const openToNetwork = isOpenToNetwork(host);
  const share = host === HOST_ALL ? localAddresses()[0]?.address : host;
  return {
    running: true,
    port: collabServer.port,
    host,
    roomCapacity: collabServer.roomCapacity,
    openToNetwork,
    hostHonored: hostWasHonored(collabServerWanted, host),
    ...(openToNetwork && share !== undefined ? { shareAddress: share } : null),
  };
}

function dispatchClaudeTool(req: {
  tool: string;
  args: unknown;
}): Promise<{ text: string } | { error: string }> {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return Promise.resolve({ error: tr('Orbit Studio no tiene ninguna ventana abierta', 'Orbit Studio has no open window') });
  }
  return claudeDispatch.dispatch(req);
}

function startClaudeBridge(): void {
  bridgeHost = startBridgeHost({
    ...(qa.bridgePort ? { port: qa.bridgePort } : {}),
    // Token por sesión: solo el relay MCP que lee ~/.orbit/bridge.json puede
    // hablar con el host. Corta que cualquier proceso local ejecute las tools.
    token: generateBridgeToken(),
    dispatch: dispatchClaudeTool,
    onStatus: (s) => {
      // Indicador de conexión para la UI (panel de Claude).
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.send('claude:bridge-status', s);
      }
    },
  });
}

// ─── Archivos (guardar WAV renderizado por Claude o por la UI) ───────────────
// Rutas permitidas para 'file:write': lo elegido en un diálogo de guardado más
// las carpetas de usuario habituales (descargas, música, documentos, escritorio,
// datos de la app y temporales). Nada de escrituras arbitrarias en disco.

const grantedWritePaths = new Set<string>();

async function isWriteAllowed(target: string, kind: WriteKind): Promise<boolean> {
  if (grantedWritePaths.has(target)) return true;
  // 'userData' NO está: autosave, grabaciones y settings tienen sus propios
  // canales, y dejar file:write llegar ahí permitiría reescribir settings.json
  // o plantar plugins. Las carpetas de usuario son para exports. La regla
  // (extensión por canal, hermanos de una ruta elegida), en `path-guard.ts`.
  const names = ['downloads', 'music', 'documents', 'desktop', 'temp'] as const;
  const roots: string[] = [];
  for (const name of names) {
    try {
      const dir = app.getPath(name);
      roots.push(await realpath(dir).catch(() => resolvePath(dir)));
    } catch {
      // ese path especial no existe en esta plataforma: se salta
    }
  }
  return isWriteAllowedBy({
    target,
    realTarget: await realpathOrNearest(target),
    kind,
    granted: grantedWritePaths,
    roots,
  });
}

/** Cuántos proyectos recientes se recuerdan. */
const RECENT_KEEP = 10;

function readRecents(): string[] {
  const raw = readSettings()['recentProjects'];
  return Array.isArray(raw) ? raw.filter((p): p is string => typeof p === 'string') : [];
}

/**
 * Sube una ruta al principio de los recientes.
 *
 * Solo se llama tras un diálogo aceptado (abrir o guardar como) o tras
 * sobrescribir una ruta ya autorizada: la lista es, por construcción, un
 * subconjunto de lo que el usuario ha elegido con sus propias manos.
 *
 * La comparación es sin distinguir mayúsculas porque en Windows
 * `C:\Beats\x.orbit` y `c:\beats\X.ORBIT` son el MISMO archivo, y sin esto la
 * lista se llenaba de duplicados del mismo proyecto.
 */
function rememberRecent(path: string): void {
  const key = path.toLowerCase();
  const next = [path, ...readRecents().filter((p) => p.toLowerCase() !== key)].slice(
    0,
    RECENT_KEEP,
  );
  writeSettings({ ...readSettings(), recentProjects: next });
  updateFlow.saved(path);
}


// ─── Abrir un .orbit desde el Explorador (05-H13) ────────────────────────────
// Doble clic en un `.orbit` (asociación del instalador) lanza la app con la
// ruta en argv; si Orbit ya estaba abierto, llega por `second-instance`. El
// main comprueba que sea un archivo `.orbit` que existe, lo autoriza como si
// se hubiera elegido en «Abrir» (grantedWritePaths) y lo sube a recientes. El
// renderer lo abre con `project:open-recent`, el mismo camino —con la misma
// guardia de cambios sin guardar— que un reciente cualquiera.

/** Ruta pendiente de abrir hasta que el renderer la recoja al arrancar. */
let pendingLaunchPath: string | null = null;
/** El renderer ya la recogió: a partir de ahí escucha, y lo que llegue se le manda. */
let launchPathTaken = false;

async function acceptLaunchPath(candidate: string | null): Promise<string | null> {
  if (!candidate) return null;
  const path = resolvePath(candidate);
  const ok = await stat(path).then(
    (s) => s.isFile(),
    () => false,
  );
  if (!ok) {
    console.warn('[launch] el .orbit del argumento no existe o no es un archivo');
    return null;
  }
  grantedWritePaths.add(path);
  rememberRecent(path);
  rememberProjectDir(path);
  return path;
}

// ─── Diálogos de archivo: uno a la vez (C-25) ────────────────────────────────
// El porqué y la regla, en `dialog-lock.ts`. Todos los diálogos de archivo del
// main pasan por aquí; el segundo que llega con otro abierto se resuelve como
// cancelado, con el pitido y el foco que da Windows al tocar una ventana
// bloqueada por un modal.

const fileDialogLock = createDialogLock();

function warnDialogBusy(win: BrowserWindow | null): void {
  shell.beep();
  if (win && !win.isDestroyed()) win.focus();
}

function showSaveDialogOnce(win: BrowserWindow | null, options: SaveDialogOptions): Promise<SaveDialogReturnValue> {
  return fileDialogLock.run(
    () => (win ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options)),
    { canceled: true, filePath: '' },
    () => warnDialogBusy(win),
  );
}

function showOpenDialogOnce(win: BrowserWindow | null, options: OpenDialogOptions): Promise<OpenDialogReturnValue> {
  return fileDialogLock.run(
    () => (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options)),
    { canceled: true, filePaths: [] },
    () => warnDialogBusy(win),
  );
}

// ─── IPC ─────────────────────────────────────────────────────────────────────

function windowOf(sender: WebContents): BrowserWindow | null {
  return BrowserWindow.fromWebContents(sender);
}

/**
 * Merge superficial de un parche del renderer sobre settings.json, saltando
 * las claves con canal propio (SETTINGS_LOCKED). Lo comparten `settings:set` y
 * su variante síncrona del cierre.
 */
function applySettingsPatch(patch: unknown): Settings {
  const base = readSettings();
  if (typeof patch !== 'object' || patch === null) return base;
  const clean: Settings = {};
  for (const [key, value] of Object.entries(patch as Settings)) {
    if (SETTINGS_LOCKED.has(key)) {
      console.warn(`[settings] "${key}" no se escribe por settings:set: tiene canal propio`);
      continue;
    }
    clean[key] = value;
  }
  const merged: Settings = { ...base, ...clean };
  writeSettings(merged);
  return merged;
}

function registerIpc(): void {
  ipcMain.handle('window:minimize', (event) => {
    windowOf(event.sender)?.minimize();
  });

  ipcMain.handle('window:maximize', (event) => {
    const win = windowOf(event.sender);
    if (!win) return false;
    if (win.isMaximized()) {
      win.unmaximize();
    } else {
      win.maximize();
    }
    return win.isMaximized();
  });

  ipcMain.handle('window:close', (event) => {
    windowOf(event.sender)?.close();
  });

  ipcMain.handle('window:isMaximized', (event) => {
    return windowOf(event.sender)?.isMaximized() ?? false;
  });

  // El renderer de la principal espera aquí antes de medir su escritorio. Una
  // ventana sin compuerta (una hija) no tiene nada que esperar.
  ipcMain.handle('window:when-settled', (event) => settledGates.get(event.sender)?.wait() ?? null);

  ipcMain.handle('window:toggle-full-screen', (event) => {
    const win = windowOf(event.sender);
    if (!win || !settledGates.has(event.sender)) return false;
    win.setFullScreen(!win.isFullScreen());
    return win.isFullScreen();
  });

  // Ajustes → «Restablecer posición y tamaño»: la del primer arranque (80 %
  // centrada) en el monitor donde está ahora. Solo la principal.
  ipcMain.handle('window:reset-bounds', (event) => {
    const win = windowOf(event.sender);
    if (!win || !settledGates.has(event.sender)) return false;
    const display = displayOf(win.getBounds());
    const fresh = resolveInitialWindow(null, [display], display.id);
    const rest = { ...readSettings() };
    delete rest[MAIN_WINDOW_KEY];
    writeSettings(rest);
    if (win.isFullScreen()) win.setFullScreen(false);
    if (win.isMaximized()) win.unmaximize();
    win.setBounds(fresh.bounds);
    return true;
  });

  /**
   * Ficha de la app para el "Acerca de".
   *
   * La versión sale de `app.getVersion()`, que lee el package.json de verdad:
   * así no hay un número escrito a mano que se quede viejo en cuanto se saca
   * una release — que es justo lo que le pasaba al `version: '0.1.0'` del
   * preload, dos años de versiones por detrás.
   */
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    dev: !app.isPackaged,
    userData: app.getPath('userData'),
  }));

  /**
   * El renderer avisa de si el proyecto tiene cambios sin guardar. Es lo único
   * que el main necesita para poder frenar el cierre de la ventana; lo que hay
   * dentro del proyecto sigue sin salir de allí.
   */
  ipcMain.handle('app:dirty', (_event, flag: unknown) => {
    unsavedChanges = flag === true;
    return unsavedChanges;
  });

  /**
   * El renderer no pudo dejar el proyecto limpio —canceló «Guardar como» o la
   * escritura falló—. Se baja la guardia para que el próximo intento de cierre
   * vuelva a preguntar, en vez de ignorarse para siempre.
   */
  ipcMain.handle('app:save-and-close-cancelled', () => {
    closeRequestInFlight = false;
    quitOrder.stayed();
    updateFlow.stayed();
  });

  /**
   * El idioma de la interfaz, para los diálogos nativos y los errores que el
   * main devuelve. El main no tiene `localStorage`: se lo dice el renderer al
   * arrancar. Lo que no sea 'es' o 'en' se ignora (todo lo que entra por IPC se
   * valida) y el main sigue en el que tenía.
   */
  /** Ajustes → Acerca de → «Abrir carpeta de registros» (05-H15). */
  ipcMain.handle('app:open-logs', async () => {
    await mkdir(mainLog.dir, { recursive: true });
    return shell.openPath(mainLog.dir);
  });

  ipcMain.handle('app:set-locale', (_event, locale: unknown) => {
    if (isLocale(locale)) setLocale(locale);
  });

  // ── Gente en la red local y amigos ─────────────────────────────────────────

  /** Amigo guardado: lo justo para poder invitarle otra vez. */
  interface Friend {
    id: string;
    name: string;
    address: string;
  }

  function readFriends(): Friend[] {
    const raw = readSettings()['friends'];
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (f): f is Friend =>
        typeof f === 'object' &&
        f !== null &&
        typeof (f as Friend).id === 'string' &&
        typeof (f as Friend).name === 'string' &&
        typeof (f as Friend).address === 'string',
    );
  }

  function writeFriends(list: Friend[]): Friend[] {
    writeSettings({ ...readSettings(), friends: list.slice(0, 50) });
    return list;
  }

  /**
   * Identidad de ESTA instalación. No dice quién eres —el nombre lo pones tú—,
   * solo sirve para no contarse a uno mismo entre los vecinos y para que un
   * amigo siga siendo el mismo cuando le cambie la IP.
   */
  function installId(): string {
    const settings = readSettings();
    const saved = settings['installId'];
    if (typeof saved === 'string' && saved.length >= 4) return saved;
    const fresh = randomUUID().replace(/-/g, '').slice(0, 16);
    writeSettings({ ...settings, installId: fresh });
    return fresh;
  }

  function broadcastToRenderer(channel: string, payload: unknown): void {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(channel, payload);
    }
  }

  function currentName(): string {
    const raw = readSettings()['collabUserName'];
    return typeof raw === 'string' && raw.trim() !== '' ? raw : 'Orbit';
  }

  /*
   * El socket de descubrimiento (UDP 47900, en todas las interfaces) ya no se
   * abre en el primer arranque (05-H20). En Windows, el primer `bind` de
   * escucha de un ejecutable nuevo saca el diálogo del Firewall antes de que
   * el usuario sepa qué es la colaboración, y si lo rechaza las invitaciones
   * no llegan sin que nada lo explique. Se abre la primera vez que el panel
   * de colaboración pregunta por la red (`net:state`, al montarse el panel),
   * y desde ahí queda apuntado en `discoveryEnabled`: en los arranques
   * siguientes escucha desde el principio, como antes, para que las
   * invitaciones lleguen con el panel cerrado.
   */
  let discoveryStarted = false;
  function ensureDiscovery(): void {
    if (discoveryStarted) return;
    discoveryStarted = true;
    startDiscovery(installId(), currentName(), {
      onPeers: (list: Peer[]) => broadcastToRenderer('net:peers', list),
      onInvite: (invite) => broadcastToRenderer('net:invite', invite),
    });
    if (readSettings()['discoveryEnabled'] !== true) writeSettings({ ...readSettings(), discoveryEnabled: true });
  }
  if (readSettings()['discoveryEnabled'] === true) ensureDiscovery();

  ipcMain.handle('net:state', () => {
    ensureDiscovery();
    return { ...discoveryState(), peers: knownPeers() };
  });

  ipcMain.handle('net:announce', (_event, on: unknown, name: unknown) => {
    ensureDiscovery();
    return setAnnouncing(on === true, typeof name === 'string' ? name : currentName());
  });

  /**
   * Manda una invitación. La dirección se comprueba contra los vecinos vistos y
   * los amigos guardados, y además tiene que ser de la red local: el renderer
   * no puede convertir el proceso principal en un lanzador de paquetes UDP a
   * donde le apetezca.
   */
  ipcMain.handle(
    'net:invite',
    (_event, address: unknown, room: unknown, url: unknown, token: unknown) => {
      if (typeof address !== 'string' || typeof room !== 'string' || typeof url !== 'string') {
        return { ok: false, error: tr('Invitación incompleta.', 'Incomplete invitation.') };
      }
      const known =
        knownPeers().some((p) => p.address === address) ||
        readFriends().some((f) => f.address === address);
      if (!known) return { ok: false, error: tr('Esa dirección no es de nadie que hayas visto.', "That address doesn't belong to anyone you've seen.") };
      // El código de sala y la URL van dentro del paquete UDP que sale de esta
      // máquina: se validan aquí con las mismas reglas que el receptor aplica al
      // parsearlos (código con forma de sala, URL ws/wss con host), en vez de
      // reenviar lo que diga el renderer.
      const cleanRoom = normalizeRoomCode(room);
      if (!isValidRoomCode(cleanRoom)) return { ok: false, error: tr('Código de sala no válido.', 'Invalid room code.') };
      const safeUrl = cleanServerUrl(url);
      if (safeUrl === '') return { ok: false, error: tr('La URL del servidor debe ser ws:// o wss://.', 'The server URL must be ws:// or wss://.') };
      return sendInvite(address, cleanRoom, safeUrl, typeof token === 'string' ? token : undefined);
    },
  );

  ipcMain.handle('friend:list', () => readFriends());

  ipcMain.handle('friend:add', (_event, friend: unknown) => {
    const f = friend as Partial<Friend> | null;
    if (!f || typeof f.id !== 'string' || typeof f.address !== 'string') return readFriends();
    // Una IP de internet no es un amigo de la red local: el que se escriba a
    // mano tiene que ser alcanzable por aquí, o la invitación nunca saldría.
    if (!isLanAddress(f.address)) return readFriends();
    const name = typeof f.name === 'string' && f.name.trim() !== '' ? f.name.trim() : tr('Sin nombre', 'Unnamed');
    const rest = readFriends().filter((x) => x.id !== f.id);
    return writeFriends([...rest, { id: f.id, name, address: f.address }]);
  });

  ipcMain.handle('friend:forget', (_event, id: unknown) => {
    if (typeof id !== 'string') return readFriends();
    return writeFriends(readFriends().filter((f) => f.id !== id));
  });

  // Solo QA (con ORBIT_DEBUG_PORT): la ventana se pone siempre-encima a sí
  // misma para capturas de pantalla — sin SetForegroundWindow, que Windows
  // bloquea desde procesos en segundo plano y dejaría la captura sobre otra app.
  if (debugPort) {
    ipcMain.handle('debug:always-on-top', (event, on: unknown) => {
      const win = windowOf(event.sender);
      if (!win) return;
      win.setAlwaysOnTop(on === true);
      if (on === true) win.moveTop();
    });
  }

  ipcMain.handle('theme:apply', (event, theme: unknown) => {
    const win = windowOf(event.sender);
    const id: ThemeId = isThemeId(theme) ? theme : 'dark';
    // Tapados por la página, que ya enseña el mismo logo y el mismo fondo, ni esto
    // ni el vidrio se ven cambiar.
    hideBootLogo?.();
    hideBootLogo = null;
    const acrylicAvailable = win !== null && applyWindowTheme(win, id);
    return { acrylicAvailable };
  });

  // ── Ventanas desacopladas ─────────────────────────────────────────────────
  // El id viaja pelado ('mixer'); se valida con el mismo filtro que el
  // frameName porque acaba siendo una clave de settings.json.

  ipcMain.handle('detached:state', (_event, id: unknown) => {
    const key = typeof id === 'string' ? childWindowId(`orbit-${id}`) : null;
    return { alwaysOnTop: key !== null && detachedOnTop(key, readSettings()) };
  });

  ipcMain.handle('detached:always-on-top', (_event, id: unknown, on: unknown) => {
    const key = typeof id === 'string' ? childWindowId(`orbit-${id}`) : null;
    if (!key) return false;
    const flag = on === true;
    const win = detachedWindows.get(key);
    if (win && !win.isDestroyed()) win.setAlwaysOnTop(flag);
    const settings = readSettings();
    writeSettings({
      ...settings,
      [DETACHED_ON_TOP]: { ...recordOf(settings[DETACHED_ON_TOP]), [key]: flag },
    });
    return flag;
  });

  ipcMain.handle('settings:get', () => readSettings());

  ipcMain.handle('settings:set', (_event, patch: unknown) => applySettingsPatch(patch));

  // Variante SÍNCRONA, solo para vaciar guardados pendientes al cerrar la
  // ventana (`pagehide`): un invoke asíncrono puede no llegar a escribirse si
  // el renderer se va antes. Misma lista de claves bloqueadas.
  ipcMain.on('settings:set-sync', (event, patch: unknown) => {
    try {
      applySettingsPatch(patch);
      event.returnValue = true;
    } catch {
      event.returnValue = false;
    }
  });

  // Canal propio de "dónde escucha el servidor de colaboración": el panel lo
  // pide por aquí y el main comprueba que sea loopback, todas las redes o una
  // interfaz REAL de esta máquina antes de escribirlo. Es la contrapartida de
  // tener la clave en SETTINGS_LOCKED: el renderer conserva la preferencia sin
  // poder colar una dirección inventada.
  ipcMain.handle('settings:set-server-host', (_event, host: unknown) => {
    if (typeof host !== 'string') return readSettings();
    const value = host.trim();
    if (!isAllowedServerHost(value, localAddresses().map((a) => a.address))) {
      console.warn(`[settings] "${value}" no es una dirección de escucha de esta máquina`);
      return readSettings();
    }
    const merged: Settings = {
      ...readSettings(),
      collabServerHost: value,
      // La casilla vieja (1.3.0) se deja coherente por si se abre una versión anterior.
      collabServerOpen: value !== HOST_LOCAL,
    };
    writeSettings(merged);
    return merged;
  });

  // ── Servidor de colaboración (arrancarlo desde el panel) ───────────────────
  ipcMain.handle('server:status', () => collabServerStatus());

  /** Direcciones de esta máquina para el desplegable de "dónde escuchar". */
  ipcMain.handle('server:interfaces', () => localAddresses());

  ipcMain.handle('server:start', async (event) => {
    if (collabServer) return collabServerStatus();
    const settings = readSettings();
    const capacity = settings['collabRoomCapacity'];
    // Dónde escucha lo elige el usuario en el panel (`collabServerHost`): solo
    // esta máquina, una IP concreta (la del VPN, la de la LAN…) o todas. Es una
    // decisión EXPLÍCITA porque el servidor no tiene más autenticación que el
    // código de sala; sin elección se queda en localhost. `collabServerOpen` es
    // la casilla de la 1.3.0: si estaba encendida, equivale a "todas". Esas dos
    // claves están en SETTINGS_LOCKED (el renderer no las escribe), y aun así
    // abrir la sala a la red SIEMPRE pasa por este diálogo: un settings.json
    // tocado a mano no convierte `server:start` en una exposición silenciosa.
    const wanted = settings['collabServerHost'];
    collabServerWanted =
      typeof wanted === 'string' && wanted.trim() !== ''
        ? wanted.trim()
        : settings['collabServerOpen'] === true
          ? HOST_ALL
          : HOST_LOCAL;
    const resolvedHost = resolveHost(collabServerWanted, localAddresses().map((a) => a.address));
    if (requiresNetworkConfirmation(resolvedHost)) {
      const win = windowOf(event.sender);
      const options = {
        type: 'warning' as const,
        buttons: [tr('Abrir a la red', 'Open to the network'), tr('Cancelar', 'Cancel')],
        defaultId: 1,
        cancelId: 1,
        title: 'Orbit Studio',
        message: tr(
          `Vas a hospedar la sala en ${resolvedHost}, visible desde la red.`,
          `You're about to host the room on ${resolvedHost}, visible from the network.`,
        ),
        detail: tr(
          'El servidor de colaboración no tiene más cerradura que el código de sala: ' +
            'entra quien llegue al puerto y sepa el código. Si no lo necesitas, quédate en localhost.',
          'The collaboration server has no lock other than the room code: ' +
            "anyone who reaches the port and knows the code gets in. If you don't need it, stay on localhost.",
        ),
      };
      // Asíncrona (05-H3): con la síncrona, mientras el usuario lee el aviso
      // el main entero —puente de Claude incluido— se quedaba parado.
      const { response: choice } = win
        ? await dialog.showMessageBox(win, options)
        : await dialog.showMessageBox(options);
      if (choice !== 0) {
        return {
          running: false,
          error: tr(
            'Arranque cancelado: abrir el servidor a la red necesita confirmación.',
            'Start cancelled: opening the server to the network needs confirmation.',
          ),
        };
      }
    }
    try {
      const { startServer } = await import('@orbit/server');
      collabServer = await startServer({
        host: resolvedHost,
        roomsDir: join(app.getPath('userData'), 'collab-rooms'),
        // Cuánta gente cabe en cada sala: lo elige el usuario en el panel de
        // colaboración y se guarda en settings.json (el server lo recorta a su
        // rango, así que un valor raro no impide arrancar).
        ...(typeof capacity === 'number' ? { roomCapacity: capacity } : null),
      });
      return collabServerStatus();
    } catch (err) {
      return { running: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('server:stop', async () => {
    if (collabServer) {
      await collabServer.close();
      collabServer = null;
    }
    return collabServerStatus();
  });

  // Pasarela del renderer para responder tool calls de Claude: el preload
  // manda (id, result) y el despachador resuelve la llamada que espera.
  ipcMain.on('claude:tool-result', (_event, id: unknown, result: unknown) => {
    if (typeof id !== 'string') return;
    claudeDispatch.deliver(id, result);
  });
  // El preload avisa al registrar (o quitar) el listener de tool calls: hasta
  // entonces las llamadas esperan en cola en vez de perderse. Solo cuenta la
  // ventana principal (las desacopladas heredan el preload pero no escuchan).
  ipcMain.on('claude:ready', (event) => {
    if (mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents) claudeDispatch.markReady();
  });
  ipcMain.on('claude:unready', (event) => {
    if (mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents) claudeDispatch.markUnready();
  });

  // Diálogo de guardado (filtro WAV). Devuelve la ruta elegida o null.
  ipcMain.handle('file:save-dialog', async (event, defaultName: unknown) => {
    const win = windowOf(event.sender);
    const name =
      typeof defaultName === 'string' && defaultName.length > 0 ? defaultName : 'export.wav';
    const defaultPath = isAbsolute(name) ? name : join(app.getPath('music'), name);
    const options = {
      title: tr('Guardar audio', 'Save audio'),
      defaultPath,
      filters: [
        { name: tr('Audio WAV', 'WAV audio'), extensions: ['wav'] },
        { name: tr('Todos los archivos', 'All files'), extensions: ['*'] },
      ],
    };
    const result = await showSaveDialogOnce(win, options);
    if (result.canceled || !result.filePath) return null;
    const chosen = resolvePath(result.filePath);
    grantedWritePaths.add(chosen); // el usuario la eligió: queda autorizada
    return chosen;
  });

  // Escritura de bytes en disco (Uint8Array o ArrayBuffer) en ruta permitida.
  /** «Abrir carpeta» de un export: solo donde la app puede escribir uno. */
  ipcMain.handle('file:reveal', async (_event, path: unknown) => {
    if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('file:reveal requiere una ruta absoluta');
    const target = resolvePath(path);
    if (await isWriteAllowed(target, 'export')) shell.showItemInFolder(target);
  });

  ipcMain.handle('file:write', async (_event, path: unknown, data: unknown) => {
    if (typeof path !== 'string' || path.length === 0 || !isAbsolute(path)) {
      throw new Error('file:write requiere una ruta absoluta');
    }
    let bytes: Uint8Array;
    if (data instanceof Uint8Array) bytes = data;
    else if (data instanceof ArrayBuffer) bytes = new Uint8Array(data);
    else throw new Error('file:write requiere datos Uint8Array o ArrayBuffer');
    const target = resolvePath(path);
    if (!(await isWriteAllowed(target, 'export'))) {
      // Sin la ruta en el mensaje: sale en el aviso de un export fallido, y
      // en una captura enseñaría la carpeta del usuario.
      throw new Error(
        tr(
          'No se puede escribir ahí. Elige la carpeta con «Exportar» o guarda en Música, Documentos o Descargas (formatos de audio y MIDI).',
          "Can't write there. Pick the folder with “Export” or save to Music, Documents or Downloads (audio and MIDI formats).",
        ),
      );
    }
    await mkdir(dirname(target), { recursive: true });
    await writeFileAtomic(target, bytes);
  });

  // ── Proyectos .orbit (diálogos + fs SOLO en el main) ───────────────────────

  /**
   * El `.orbit` con el que se lanzó la app, una sola vez: el renderer lo pide
   * al arrancar y lo abre por `project:open-recent` (ya está en recientes).
   */
  ipcMain.handle('project:take-launch-path', () => {
    launchPathTaken = true;
    const path = pendingLaunchPath;
    pendingLaunchPath = null;
    return path;
  });

  /** Los recientes con su nombre y si el archivo sigue estando. */
  ipcMain.handle('project:recent', async () => {
    const list = readRecents();
    return Promise.all(
      list.map(async (path) => ({
        path,
        name: path.split(/[\\/]/).pop() ?? path,
        exists: await stat(path).then(
          (s) => s.isFile(),
          () => false,
        ),
      })),
    );
  });

  /** Quita una ruta de los recientes; sin ruta, vacía la lista entera. */
  ipcMain.handle('project:forget-recent', (_event, path: unknown) => {
    if (typeof path !== 'string') {
      writeSettings({ ...readSettings(), recentProjects: [] });
      return [];
    }
    const key = resolvePath(path).toLowerCase();
    const next = readRecents().filter((p) => resolvePath(p).toLowerCase() !== key);
    writeSettings({ ...readSettings(), recentProjects: next });
    return next;
  });

  /**
   * Abre un reciente SIN diálogo. La ruta que manda el renderer se comprueba
   * contra la lista guardada: si no está, no se lee nada. Un archivo que ya no
   * existe se olvida en el sitio, para que la lista no se llene de fantasmas.
   */
  ipcMain.handle('project:open-recent', async (_event, path: unknown) => {
    if (typeof path !== 'string' || path.length === 0) return null;
    const target = resolvePath(path);
    const known = readRecents().find((p) => resolvePath(p).toLowerCase() === target.toLowerCase());
    if (known === undefined) throw new Error(tr('Ese proyecto no está en los recientes.', "That project isn't in the recent list."));
    let json: string;
    try {
      json = await readFile(known, 'utf8');
    } catch {
      const next = readRecents().filter((p) => p !== known);
      writeSettings({ ...readSettings(), recentProjects: next });
      throw new Error(tr(`Ya no está: ${known}`, `It's no longer there: ${known}`));
    }
    await bringAudios(known, json);
    const chosen = resolvePath(known);
    grantedWritePaths.add(chosen);
    rememberRecent(chosen);
    rememberProjectDir(chosen);
    return { path: chosen, json };
  });

  ipcMain.handle('project:open', async (event) => {
    const win = windowOf(event.sender);
    const options = {
      title: tr('Abrir proyecto', 'Open project'),
      // El diálogo arranca donde el usuario abrió/guardó por última vez; sin
      // memoria todavía, en Documentos (predecible, no el cwd del proceso).
      defaultPath: projectOpenDefaultPath(readSettings(), app.getPath('documents')),
      filters: [
        { name: tr('Proyecto Orbit', 'Orbit project'), extensions: ['orbit'] },
        { name: tr('Todos los archivos', 'All files'), extensions: ['*'] },
      ],
      properties: ['openFile' as const],
    };
    const result = await showOpenDialogOnce(win, options);
    const path = result.filePaths[0];
    if (result.canceled || !path) return null;
    const chosen = resolvePath(path);
    // El usuario abrió este .orbit por diálogo: puede guardarlo de vuelta sin
    // pedir ruta otra vez, aunque esté fuera de las carpetas de usuario.
    grantedWritePaths.add(chosen);
    const json = await readFile(path, 'utf8');
    await bringAudios(chosen, json);
    rememberRecent(chosen);
    rememberProjectDir(chosen);
    return { path: chosen, json };
  });

  // path null = "guardar como" (diálogo); si no, sobrescribe la ruta dada.
  ipcMain.handle(
    'project:save',
    async (event, path: unknown, json: unknown, suggestedName: unknown) => {
      if (typeof json !== 'string' || json.length === 0) {
        throw new Error('project:save requiere el JSON del proyecto');
      }
      let target = typeof path === 'string' && path.length > 0 ? resolvePath(path) : null;
      if (target) {
        // Una ruta suministrada por el renderer debe estar autorizada: elegida
        // antes por diálogo (project:save/open) o en una carpeta de usuario. Si
        // no, se rechaza para que no se pueda escribir a rutas arbitrarias.
        if (!(await isWriteAllowed(target, 'project'))) {
          throw new Error(tr(`Ruta no permitida: ${target}. Usa "Guardar como".`, `Path not allowed: ${target}. Use "Save as".`));
        }
      } else {
        const win = windowOf(event.sender);
        const name =
          typeof suggestedName === 'string' && suggestedName.length > 0
            ? suggestedName
            : 'proyecto.orbit';
        const options = {
          title: tr('Guardar proyecto', 'Save project'),
          // Guardar como hereda la carpeta del proyecto que tienes abierto.
          defaultPath: projectSaveDefaultPath(readSettings(), app.getPath('documents'), name),
          filters: [{ name: tr('Proyecto Orbit', 'Orbit project'), extensions: ['orbit'] }],
        };
        const result = await showSaveDialogOnce(win, options);
        if (result.canceled || !result.filePath) return null;
        target = resolvePath(result.filePath);
        grantedWritePaths.add(target); // el usuario la eligió: queda autorizada
      }
      await mkdir(dirname(target), { recursive: true });
      await writeFileAtomic(target, json, 'utf8');
      // Guardar también cuenta como "estuve aquí": el proyecto que acabas de
      // guardar es justo el que querrás reabrir mañana.
      rememberRecent(target);
      rememberProjectDir(target);
      return target;
    },
  );

  // ── Autosave: pending.orbit + anillo de backups en userData/autosave ───────
  // pending.orbit existe = hubo cambios sin guardar (la sesión murió o se cerró
  // sin guardar); el renderer lo ofrece como recuperación al arrancar y lo
  // limpia en cada guardado manual. El anillo conserva los últimos 5 estados.
  const AUTOSAVE_KEEP = 5;
  const autosaveDir = () => join(app.getPath('userData'), 'autosave');
  const pendingPath = () => join(autosaveDir(), 'pending.orbit');

  ipcMain.handle('autosave:write', async (_event, json: unknown) => {
    if (typeof json !== 'string' || json.length === 0) return;
    // Tras «Salir sin guardar» ya no se escribe: el usuario descartó esto.
    if (autosaveExitGate.discarded) return;
    const dir = autosaveDir();
    await mkdir(dir, { recursive: true });
    for (let i = AUTOSAVE_KEEP - 1; i >= 1; i--) {
      try {
        await rename(join(dir, `backup-${i}.orbit`), join(dir, `backup-${i + 1}.orbit`));
      } catch {
        // ese hueco del anillo aún no existe
      }
    }
    try {
      await copyFile(pendingPath(), join(dir, 'backup-1.orbit'));
    } catch {
      // primer autosave de la sesión
    }
    await writeFileAtomic(pendingPath(), json, 'utf8');
    // Si «Salir sin guardar» llegó mientras se escribía, lo escrito se aparta.
    autosaveExitGate.afterWrite();
  });

  ipcMain.handle('autosave:clear', async () => {
    try {
      await rm(pendingPath());
    } catch {
      // no había pendiente
    }
  });

  ipcMain.handle('autosave:check', async () => {
    try {
      const json = await readFile(pendingPath(), 'utf8');
      const info = await stat(pendingPath());
      return { json, mtimeMs: info.mtimeMs };
    } catch {
      return null;
    }
  });

  // ── Carpetas del usuario (packs propios en el browser) ─────────────────────
  // El renderer solo puede leer archivos DENTRO de carpetas que el usuario
  // eligió con el diálogo (persistidas en settings.json → userFolders).

  const AUDIO_EXT = new Set(['.wav', '.mp3', '.ogg', '.flac']);

  function userFolders(): string[] {
    const raw = readSettings()['userFolders'];
    return Array.isArray(raw) ? raw.filter((f): f is string => typeof f === 'string') : [];
  }

  /**
   * Carpetas que el usuario ha elegido con el diálogo EN ESTA SESIÓN. Es lo
   * único que `folder:register` acepta: así la lista blanca solo crece con
   * carpetas que una persona ha señalado de verdad, no con lo que diga el
   * renderer.
   */
  const pickedFolders = new Set<string>();

  ipcMain.handle('folder:pick', async (event) => {
    const win = windowOf(event.sender);
    const options = {
      title: tr('Añadir carpeta de sonidos', 'Add sounds folder'),
      properties: ['openDirectory' as const],
    };
    const result = await showOpenDialogOnce(win, options);
    const dir = result.filePaths[0];
    if (result.canceled || !dir) return null;
    const full = resolvePath(dir);
    pickedFolders.add(full);
    return full;
  });

  /** Añade a la lista blanca una carpeta recién elegida en el diálogo. */
  ipcMain.handle('folder:register', (_event, dir: unknown) => {
    if (typeof dir !== 'string') throw new Error('folder:register requiere la ruta');
    const full = resolvePath(dir);
    if (!pickedFolders.has(full)) {
      throw new Error(tr('Esa carpeta no se ha elegido en el diálogo de esta sesión', "That folder wasn't picked in this session's dialog"));
    }
    const list = userFolders();
    if (!list.some((f) => resolvePath(f) === full)) {
      writeSettings({ ...readSettings(), userFolders: [...list, full] });
    }
    return userFolders();
  });

  /** Quita una carpeta de la lista blanca (quitar permisos no necesita permiso). */
  ipcMain.handle('folder:forget', (_event, dir: unknown) => {
    if (typeof dir !== 'string') throw new Error('folder:forget requiere la ruta');
    const full = resolvePath(dir);
    writeSettings({
      ...readSettings(),
      userFolders: userFolders().filter((f) => resolvePath(f) !== full),
    });
    return userFolders();
  });

  ipcMain.handle('folder:scan', async (_event, dir: unknown) => {
    if (typeof dir !== 'string') throw new Error('folder:scan requiere la ruta de la carpeta');
    const base = resolvePath(dir);
    if (!userFolders().some((f) => resolvePath(f) === base)) {
      throw new Error(tr('Esa carpeta no está entre tus carpetas de sonidos.', "That folder isn't one of your sound folders."));
    }
    const found: { file: string; name: string }[] = [];
    const walk = async (d: string, depth: number): Promise<void> => {
      if (depth > 4 || found.length >= 500) return;
      let items;
      try {
        items = await readdir(d, { withFileTypes: true });
      } catch {
        return;
      }
      for (const item of items) {
        if (found.length >= 500) return;
        // Los enlaces no se siguen: un symlink/junction dentro de la carpeta
        // registrada podría listar (y luego servir) archivos de fuera de ella.
        if (item.isSymbolicLink()) continue;
        const full = join(d, item.name);
        if (item.isDirectory()) await walk(full, depth + 1);
        else if (AUDIO_EXT.has(item.name.slice(item.name.lastIndexOf('.')).toLowerCase())) {
          found.push({ file: full, name: item.name.replace(/\.[^.]+$/, '') });
        }
      }
    };
    await walk(base, 0);
    return found;
  });

  ipcMain.handle('folder:read', async (_event, file: unknown) => {
    if (typeof file !== 'string') throw new Error('folder:read requiere la ruta del archivo');
    const target = resolvePath(file);
    // realpath del destino Y de cada carpeta registrada: un enlace dentro de una
    // carpeta registrada que apunte fuera no debe pasar la guarda.
    let allowed = false;
    for (const f of userFolders()) {
      if (await isRealPathWithin(target, f)) {
        allowed = true;
        break;
      }
    }
    if (!allowed) throw new Error(tr('Ese archivo no está en tus carpetas de sonidos.', "That file isn't in your sound folders."));
    const buf = await readFile(target);
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  });

  // ── Import MIDI (diálogo + bytes) ──────────────────────────────────────────

  ipcMain.handle('midi:open', async (event) => {
    const win = windowOf(event.sender);
    const options = {
      title: tr('Importar MIDI', 'Import MIDI'),
      filters: [
        { name: tr('Archivos MIDI', 'MIDI files'), extensions: ['mid', 'midi'] },
        { name: tr('Todos los archivos', 'All files'), extensions: ['*'] },
      ],
      properties: ['openFile' as const],
    };
    const result = await showOpenDialogOnce(win, options);
    const path = result.filePaths[0];
    if (result.canceled || !path) return null;
    const buf = await readFile(path);
    return {
      name: path.split(/[\\/]/).pop() ?? 'midi',
      data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    };
  });

  // ── Grabaciones (tomas de micro) ───────────────────────────────────────────
  // Viven en userData/recordings; el renderer las referencia con el esquema
  // `recording:<archivo>` en SampleRef.path. recording:read solo sirve
  // archivos DENTRO de esa carpeta (mismo criterio que library:read).

  const recordingsDir = () => join(app.getPath('userData'), 'recordings');
  // La lógica de disco (guarda de ruta, papelera reversible, purga) vive en
  // `recording-store.ts`, testeable contra una carpeta temporal sin Electron.
  const recordings = createRecordingStore(recordingsDir);
  const journal = createRecordingJournal(recordingsDir);

  ipcMain.handle('recording:save', async (_event, name: unknown, data: unknown) => {
    if (typeof name !== 'string' || name.length === 0) {
      throw new Error('recording:save requiere un nombre de archivo');
    }
    let bytes: Uint8Array;
    if (data instanceof Uint8Array) bytes = data;
    else if (data instanceof ArrayBuffer) bytes = new Uint8Array(data);
    else throw new Error('recording:save requiere datos Uint8Array o ArrayBuffer');
    return recordings.save(name, bytes);
  });

  ipcMain.handle('recording:read', async (_event, file: unknown) => {
    if (typeof file !== 'string' || file.length === 0) {
      throw new Error('recording:read requiere el nombre del archivo');
    }
    // Resuelve también lo que está en la papelera: `discard` es una baja
    // REVERSIBLE y sin esta lectura «reversible» sería una palabra.
    return recordings.read(file);
  });

  ipcMain.handle('recording:discard', async (_event, files: unknown) => {
    if (
      !Array.isArray(files) ||
      files.length === 0 ||
      files.some((f) => typeof f !== 'string' || (f as string).length === 0)
    ) {
      throw new Error('recording:discard requiere una lista de nombres de archivo');
    }
    // NO es borrar: mueve a `recordings/.papelera/` con la misma guarda de
    // ruta que `recording:read`. El contrato y su porqué en `recording-store.ts`
    // (y la decisión completa en `state/sample-gc.ts`).
    return recordings.discard(files as string[]);
  });

  // Purga de la papelera al arrancar: sin ella, la papelera sería la fuga con
  // otro nombre (umbrales medidos en `recording-store.ts`). Mejor esfuerzo:
  // un fallo aquí no debe frenar el arranque.
  void recordings.purgeTrash().catch(() => {});
  // Diarios de tomas que la app no llegó a cerrar: se ofrecen al arrancar (la
  // UI llama a `recording:journal-list`) y los viejos se tiran.
  void journal.purge().catch(() => {});

  ipcMain.handle('recording:journal-start', async (_event, meta: unknown) => {
    if (typeof meta !== 'object' || meta === null) {
      throw new Error('recording:journal-start requiere metadatos');
    }
    await journal.start(meta as Parameters<typeof journal.start>[0]);
  });

  ipcMain.handle(
    'recording:journal-append',
    async (_event, id: unknown, routeIndex: unknown, left: unknown, right: unknown) => {
      if (typeof id !== 'string' || id.length === 0) throw new Error('journal: id requerido');
      if (typeof routeIndex !== 'number' || !Number.isInteger(routeIndex)) {
        throw new Error('journal: ruta requerida');
      }
      const toBytes = (value: unknown): Uint8Array => {
        if (value instanceof Uint8Array) return value;
        if (value instanceof ArrayBuffer) return new Uint8Array(value);
        throw new Error('journal: se esperaba Uint8Array o ArrayBuffer');
      };
      await journal.append(id, routeIndex, toBytes(left), toBytes(right));
    },
  );

  ipcMain.handle('recording:journal-finish', async (_event, id: unknown) => {
    if (typeof id !== 'string' || id.length === 0) throw new Error('journal: id requerido');
    await journal.finish(id);
  });
  ipcMain.handle('recording:journal-list', async () => journal.list());
  ipcMain.handle('recording:journal-read', async (_event, id: unknown) => {
    if (typeof id !== 'string' || id.length === 0) throw new Error('journal: id requerido');
    return journal.read(id);
  });
  ipcMain.handle('recording:journal-discard', async (_event, id: unknown) => {
    if (typeof id !== 'string' || id.length === 0) throw new Error('journal: id requerido');
    await journal.discard(id);
  });

  // ── Plugins JS de usuario (SDK de efectos) ─────────────────────────────────
  // Los .js viven en userData/plugins (no recursivo). El main solo lista y
  // sirve el código fuente; el renderer lo parsea (name/params del contrato)
  // y lo registra en el kernel, que lo corre con bypass automático si lanza.

  const pluginsDir = () => join(app.getPath('userData'), 'plugins');
  const PLUGINS_MAX = 100;

  ipcMain.handle('plugins:scan', async () => {
    const dir = pluginsDir();
    await mkdir(dir, { recursive: true });
    let items;
    try {
      items = await readdir(dir, { withFileTypes: true });
    } catch {
      return [];
    }
    const found: { id: string; name: string; source: string }[] = [];
    for (const item of items) {
      if (found.length >= PLUGINS_MAX) break;
      if (!item.isFile() || !item.name.toLowerCase().endsWith('.js')) continue;
      try {
        const source = await readFile(join(dir, item.name), 'utf8');
        // id = nombre de archivo sin extensión (slug estable que viaja en el
        // proyecto); el nombre "bonito" lo saca el renderer del propio código.
        found.push({ id: item.name.replace(/\.js$/i, ''), name: item.name, source });
      } catch {
        // archivo ilegible: se salta sin romper el scan
      }
    }
    return found;
  });

  // ── Galería de plugins ─────────────────────────────────────────────────────
  // El renderer no puede salir a la red (la CSP se lo prohíbe a propósito), así
  // que la descarga la hace el main: trae TEXTO de una URL http(s) y punto —
  // ni ejecuta nada ni lo escribe en ningún sitio. Quien decide si eso es un
  // plugin es el renderer, con el mismo parseo estático de siempre; y quien lo
  // escribe, `plugins:write`, que solo admite un nombre de archivo sano.

  const PLUGIN_FILE_RE = /^[a-z0-9][a-z0-9-]{0,47}\.js$/;

  ipcMain.handle('gallery:fetch', async (_event, url: unknown) => {
    if (typeof url !== 'string') throw new Error('gallery:fetch requiere una URL');
    return fetchGalleryText(url);
  });

  ipcMain.handle('plugins:write', async (_event, file: unknown, source: unknown) => {
    if (typeof file !== 'string' || !PLUGIN_FILE_RE.test(file)) {
      throw new Error(tr(`Nombre de plugin no válido: ${String(file)}`, `Invalid plugin name: ${String(file)}`));
    }
    if (typeof source !== 'string' || source.length === 0) {
      throw new Error('plugins:write requiere el código del plugin');
    }
    if (source.length > 512 * 1024) throw new Error(tr('El plugin pasa del tope de 512 KB', 'The plugin exceeds the 512 KB limit'));
    const dir = pluginsDir();
    await mkdir(dir, { recursive: true });
    await writeFileAtomic(join(dir, file), source, 'utf8');
    return file;
  });

  ipcMain.handle('plugins:remove', async (_event, file: unknown) => {
    if (typeof file !== 'string' || !PLUGIN_FILE_RE.test(file)) {
      throw new Error(tr(`Nombre de plugin no válido: ${String(file)}`, `Invalid plugin name: ${String(file)}`));
    }
    await rm(join(pluginsDir(), file), { force: true });
    return true;
  });

  ipcMain.handle('plugins:open-folder', async () => {
    const dir = pluginsDir();
    await mkdir(dir, { recursive: true });
    await shell.openPath(dir);
  });

  // ── Versión nueva: mirar, avisar y, si hay clave, bajarla e instalarla ─────
  // El renderer no tiene red (CSP), así que la consulta a la API de GitHub la
  // hace el main; el resultado baja por este canal. Sin caché ni throttle
  // aquí: cuándo tocaba volver a mirar ya lo decidió el renderer antes de
  // llamar (guarda `updateLastCheckedAt` en settings.json), y fetchLatestRelease
  // ya falla en silencio (null) ante cualquier problema de red.
  ipcMain.handle('update:check', () => fetchLatestRelease());
  ipcMain.handle('update:mode', () => updateFlow.mode());
  ipcMain.handle('update:download', (_event, version: unknown) => updateFlow.download(version));
  ipcMain.handle('update:cancel', () => updateFlow.cancel());
  ipcMain.handle('update:install', (_event, project: unknown) => updateFlow.install(project));
  ipcMain.handle('update:just-updated', () => updateFlow.justUpdated());

  // ── Versiones del proyecto ─────────────────────────────────────────────────
  // Instantáneas con nombre en userData/versions/<id del proyecto>/. No son el
  // autosave (que es una red contra el crash y se pisa a sí mismo): esto es
  // para mirar atrás — el proyecto entero tal y como estaba, comparable con el
  // de ahora por el diff musical de core.

  const versionsDir = (projectId: string): string =>
    join(app.getPath('userData'), 'versions', projectId);
  /** Cuántas se conservan por proyecto (las más viejas se caen solas). */
  const VERSIONS_KEEP = 40;
  const VERSION_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

  function versionProjectDir(projectId: unknown): string {
    if (typeof projectId !== 'string' || !VERSION_ID_RE.test(projectId)) {
      throw new Error(tr(`Id de proyecto no válido: ${String(projectId)}`, `Invalid project id: ${String(projectId)}`));
    }
    return versionsDir(projectId);
  }

  ipcMain.handle('version:save', async (_event, projectId: unknown, label: unknown, json: unknown) => {
    if (typeof json !== 'string' || json.length === 0) {
      throw new Error('version:save requiere el proyecto serializado');
    }
    const dir = versionProjectDir(projectId);
    await mkdir(dir, { recursive: true });
    const file = versionFileName(Date.now(), label, randomUUID());
    await writeFileAtomic(join(dir, file), json, 'utf8');

    // Poda: se quedan las más recientes.
    const files = (await readdir(dir)).filter((name) => parseVersionFile(name) !== null).sort();
    for (const old of files.slice(0, Math.max(0, files.length - VERSIONS_KEEP))) {
      await rm(join(dir, old), { force: true });
    }
    return file;
  });

  ipcMain.handle('version:list', async (_event, projectId: unknown) => {
    const dir = versionProjectDir(projectId);
    let files: string[];
    try {
      files = await readdir(dir);
    } catch {
      return []; // este proyecto aún no tiene ninguna
    }
    const out: { file: string; at: number; bytes: number }[] = [];
    for (const file of files) {
      const version = parseVersionFile(file);
      if (!version) continue;
      try {
        const info = await stat(join(dir, file));
        out.push({ file, at: version.at, bytes: info.size });
      } catch {
        // se borró entre medias
      }
    }
    // De la más reciente a la más vieja: es el orden en el que se mira atrás.
    return out.sort((a, b) => b.at - a.at);
  });

  ipcMain.handle('version:read', async (_event, projectId: unknown, file: unknown) => {
    if (typeof file !== 'string' || !parseVersionFile(file)) {
      throw new Error(tr(`Versión no válida: ${String(file)}`, `Invalid version: ${String(file)}`));
    }
    return readFile(join(versionProjectDir(projectId), file), 'utf8');
  });

  ipcMain.handle('version:remove', async (_event, projectId: unknown, file: unknown) => {
    if (typeof file !== 'string' || !parseVersionFile(file)) {
      throw new Error(tr(`Versión no válida: ${String(file)}`, `Invalid version: ${String(file)}`));
    }
    await rm(join(versionProjectDir(projectId), file), { force: true });
    return true;
  });

  // ── Librería de sonidos (pack de fábrica) ──────────────────────────────────
  // En desarrollo el pack vive en packages/sound-library/factory; empaquetado,
  // en resources/sound-library. library:read solo sirve archivos DENTRO del pack.

  const factoryDir = (): string =>
    app.isPackaged
      ? join(process.resourcesPath, 'sound-library')
      : join(app.getAppPath(), '..', '..', 'packages', 'sound-library', 'factory');

  ipcMain.handle('library:manifest', async () => {
    try {
      return await readFile(join(factoryDir(), 'manifest.json'), 'utf8');
    } catch {
      return null; // pack aún no generado
    }
  });

  ipcMain.handle('library:read', async (_event, file: unknown) => {
    if (typeof file !== 'string' || file.length === 0) {
      throw new Error('library:read requiere la ruta relativa del manifest');
    }
    const base = factoryDir();
    const target = resolvePath(base, file);
    if (!(await isRealPathWithin(target, base))) {
      throw new Error(tr(`Ruta fuera del pack: ${file}`, `Path outside the pack: ${file}`));
    }
    const bytes = await readFile(target);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  });

  // ── Packs generados (los que pide Claude) ──────────────────────────────────
  // Viven en userData/packs/<slug>/ con el MISMO formato que el de fábrica
  // (WAVs + manifest.json), así el browser no tiene que aprender nada nuevo.
  // Los renderiza el renderer con el motor y los escribe aquí: el nombre del
  // pack y el de cada archivo los propone quien los genera, así que ambos se
  // validan a mano — un `..` en la ruta escribiría fuera de userData.

  const packsDir = () => join(app.getPath('userData'), 'packs');
  /** Carpeta de pack: minúsculas, números y guiones, y no vacía. */
  const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
  /** Archivo dentro del pack: subcarpetas simples y solo .wav o .json. */
  const PACK_FILE_RE = /^[a-z0-9][a-z0-9/-]*\.(wav|json)$/;
  const PACK_MAX_FILES = 64;
  const PACK_MAX_BYTES = 64 * 1024 * 1024;

  function packDirOf(slug: unknown): string {
    if (typeof slug !== 'string' || !SLUG_RE.test(slug)) {
      throw new Error(tr(`Nombre de pack no válido: ${String(slug)}`, `Invalid pack name: ${String(slug)}`));
    }
    return join(packsDir(), slug);
  }

  ipcMain.handle('pack:save', async (_event, slug: unknown, files: unknown) => {
    const dir = packDirOf(slug);
    if (!Array.isArray(files) || files.length === 0) {
      throw new Error('pack:save requiere al menos un archivo');
    }
    if (files.length > PACK_MAX_FILES) {
      throw new Error(tr(`Un pack no puede traer más de ${PACK_MAX_FILES} archivos`, `A pack can't contain more than ${PACK_MAX_FILES} files`));
    }
    let total = 0;
    const written: { path: string; bytes: Uint8Array }[] = [];
    for (const raw of files as { path?: unknown; data?: unknown }[]) {
      const path = raw?.path;
      if (typeof path !== 'string' || !PACK_FILE_RE.test(path) || path.includes('..')) {
        throw new Error(tr(`Ruta de pack no válida: ${String(path)}`, `Invalid pack path: ${String(path)}`));
      }
      const data = raw?.data;
      const bytes =
        data instanceof Uint8Array
          ? data
          : data instanceof ArrayBuffer
            ? new Uint8Array(data)
            : null;
      if (!bytes) throw new Error(tr(`El archivo ${path} no trae bytes`, `The file ${path} has no bytes`));
      total += bytes.byteLength;
      if (total > PACK_MAX_BYTES) throw new Error(tr('El pack pasa del tope de 64 MB', 'The pack exceeds the 64 MB limit'));
      written.push({ path, bytes });
    }
    for (const file of written) {
      const target = join(dir, file.path);
      await mkdir(dirname(target), { recursive: true });
      await writeFileAtomic(target, file.bytes);
    }
    return { slug, dir, files: written.length };
  });

  /** Todos los packs generados: su carpeta y su manifest en crudo. */
  ipcMain.handle('pack:list', async () => {
    const dir = packsDir();
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return []; // aún no se ha generado ninguno
    }
    const out: { slug: string; manifest: string }[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !SLUG_RE.test(entry.name)) continue;
      try {
        out.push({
          slug: entry.name,
          manifest: await readFile(join(dir, entry.name, 'manifest.json'), 'utf8'),
        });
      } catch {
        // carpeta a medias (se cortó la generación): se ignora
      }
    }
    return out;
  });

  ipcMain.handle('pack:read', async (_event, file: unknown) => {
    if (typeof file !== 'string' || file.length === 0) {
      throw new Error('pack:read requiere <pack>/<archivo>');
    }
    const base = packsDir();
    const target = resolvePath(base, file);
    if (!(await isRealPathWithin(target, base))) {
      throw new Error(tr(`Ruta fuera de los packs: ${file}`, `Path outside the packs: ${file}`));
    }
    const bytes = await readFile(target);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  });

  // ── Los audios que viajan con el proyecto (`project-audios.ts`) ────────────

  /**
   * Un `.orbit` de «Guardar con sus audios» trae los suyos al lado: lo que
   * falte aquí se copia al almacén antes de abrirlo. Si no se puede (disco
   * lleno, sin permiso), el proyecto se abre igual y dirá qué audios faltan.
   */
  async function bringAudios(orbitPath: string, json: string): Promise<void> {
    try {
      await bringProjectAudios({
        orbitPath,
        json,
        recordingsDir: recordingsDir(),
        has: async (file) => (await recordings.locate(file)) !== null,
      });
    } catch (err) {
      console.warn('[orbit] no se pudieron traer los audios del proyecto:', err);
    }
  }

  /** La ruta real de un audio del proyecto, con la misma guarda que su lectura. */
  async function audioFileOf(path: string): Promise<string | null> {
    const rest = path.slice(path.indexOf(':') + 1);
    if (path.startsWith('recording:')) return recordings.locate(rest);
    if (path.startsWith('pack:')) {
      const target = resolvePath(packsDir(), rest);
      return (await isRealPathWithin(target, packsDir())) ? target : null;
    }
    if (!path.startsWith('user:')) return null;
    const target = resolvePath(rest);
    for (const folder of userFolders()) if (await isRealPathWithin(target, folder)) return target;
    return null;
  }

  ipcMain.handle('project:save-with-audios', async (event, json: unknown, title: unknown) => {
    if (typeof json !== 'string' || json.length === 0) throw new Error('project:save-with-audios requiere el JSON del proyecto');
    const result = await showOpenDialogOnce(windowOf(event.sender), {
      title: tr('Guardar con sus audios: elige dónde crear la carpeta', 'Save with its audio: pick where to create the folder'),
      buttonLabel: tr('Guardar aquí', 'Save here'),
      defaultPath: projectOpenDefaultPath(readSettings(), app.getPath('documents')),
      properties: ['openDirectory', 'createDirectory'],
    });
    const parent = result.filePaths[0];
    if (result.canceled || !parent) return null;
    const saved = await writeProjectFolder({
      parent: resolvePath(parent),
      title: typeof title === 'string' ? title : '',
      json,
      resolveAudio: audioFileOf,
    });
    grantedWritePaths.add(saved.path); // «Abrir carpeta» la enseña
    return saved;
  });

  ipcMain.handle('project:find-audios', async (event, refs: unknown) => {
    const wanted = (Array.isArray(refs) ? refs : []).filter(
      (r): r is AudioRef => typeof r?.id === 'string' && typeof r.path === 'string' && typeof r.hash === 'string',
    );
    if (wanted.length === 0) throw new Error('project:find-audios requiere los audios que faltan');
    const result = await showOpenDialogOnce(windowOf(event.sender), {
      title: tr('Elige la carpeta donde están los audios', 'Pick the folder with the audio files'),
      buttonLabel: tr('Buscar aquí', 'Search here'),
      defaultPath: projectOpenDefaultPath(readSettings(), app.getPath('documents')),
      properties: ['openDirectory'],
    });
    const dir = result.filePaths[0];
    if (result.canceled || !dir) return null;
    return findMissingAudios({ dir: resolvePath(dir), refs: wanted, recordingsDir: recordingsDir() });
  });

  ipcMain.handle('pack:remove', async (_event, slug: unknown) => {
    await rm(packDirOf(slug), { recursive: true, force: true });
    return true;
  });

  ipcMain.handle('pack:reveal', async (_event, slug: unknown) => {
    const dir = packDirOf(slug);
    await mkdir(dir, { recursive: true });
    await shell.openPath(dir);
  });
}

// ─── Ciclo de vida ───────────────────────────────────────────────────────────

// Una sola instancia. Una segunda arrancaría su propio host del puente y
// escribiría ~/.orbit/bridge.json con OTRO token antes de morir por EADDRINUSE
// en el 7855; el relay MCP presentaría ese token a la instancia viva (que tiene
// el puerto con el token viejo) y el puente Claude dejaría de funcionar. Peor:
// al cerrar la segunda, su `will-quit` borraría bridge.json aunque la primera
// siga viva. Además el server collab y el socket de descubrimiento pelearían por
// sus puertos. Con el lock, la segunda invocación solo enfoca a la primera.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv, workingDirectory) => {
    const win = mainWindow ?? BrowserWindow.getAllWindows()[0];
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
    // Doble clic en un .orbit con Orbit ya abierto: la ruta viene en el argv
    // de la segunda instancia, relativa a SU carpeta de trabajo.
    void acceptLaunchPath(orbitPathFromArgv(argv, workingDirectory)).then((path) => {
      if (!path) return;
      const target = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
      if (target && launchPathTaken && !target.webContents.isLoading()) target.webContents.send('project:open-request', path);
      else pendingLaunchPath = path; // aún arrancando: lo recogerá con take-launch-path
    });
  });

  app.whenReady().then(async () => {
    // Antes de crear ninguna ventana: sin esto Electron pone su menú por
    // defecto, con Ctrl+R (recargar y perder lo no guardado) y Ctrl+Shift+I
    // (DevTools) vivos también en la app instalada. Ver `app-menu.ts`.
    const menu = appMenuTemplate(process.platform);
    Menu.setApplicationMenu(menu ? Menu.buildFromTemplate(menu as MenuItemConstructorOptions[]) : null);
    // Lo primero que se ve. Todo lo demás puede esperar a que esté en pantalla;
    // la página, además, a que haya quien conteste a sus avisos.
    const win = createWindow();
    const launched = acceptLaunchPath(orbitPathFromArgv(process.argv, process.cwd()));
    installCsp();
    installPermissionHandlers();
    registerIpc();
    registerAiIpc({ userData: app.getPath('userData'), workerPath: join(__dirname, 'ai-worker.js') });
    startClaudeBridge();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) loadPage(createWindow());
    });
    // El renderer pide esta ruta al arrancar: tiene que saberse antes de cargarlo.
    // Si mientras tanto se abrió otro `.orbit`, manda el último.
    const path = await launched;
    pendingLaunchPath ??= path;
    // Recién actualizado: se vuelve al proyecto que estaba abierto.
    const before = await updateFlow.started();
    if (before) pendingLaunchPath ??= await acceptLaunchPath(before);
    loadPage(win);
  });
}

app.on('will-quit', () => {
  // El socket de descubrimiento, aquí y no en `before-quit`: ahí el cierre todavía se
  // puede cancelar, y quien siguiera trabajando dejaría de ver a los demás en la red.
  stopDiscovery();
  bridgeHost?.close();
  bridgeHost = null;
  void collabServer?.close();
  collabServer = null;
  // Lo último: ya no hay ventanas, y el instalador espera a que esto se acabe.
  updateFlow.quitting();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', (event) => {
  appQuitting = true;
  quitOrder.asked(event);
});
