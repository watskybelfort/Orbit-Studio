// Tipos globales del puente preload (window.orbit).
// Copia autocontenida de la forma expuesta en apps/desktop/src/preload/index.ts
// — la UI no puede importar del preload (rompería la separación de paquetes),
// así que el tipo se duplica aquí; mantener ambos en sincronía.

type OrbitThemeId = 'dark' | 'light' | 'acrylic' | 'auto';

/** Estado del servidor de colaboración que arranca la app en su propio proceso. */
interface OrbitServerStatus {
  running: boolean;
  port?: number;
  /** Dirección en la que escucha de verdad (127.0.0.1, 0.0.0.0 o una IP concreta). */
  host?: string;
  /** Cuánta gente cabe en cada sala (lo decide settings.json). */
  roomCapacity?: number;
  /** Acepta conexiones de fuera de esta máquina. */
  openToNetwork?: boolean;
  /** La dirección que hay que darle a los demás. */
  shareAddress?: string;
  /** false si la IP elegida ya no existe y hubo que quedarse en local. */
  hostHonored?: boolean;
}

interface OrbitAppInfo {
  /** Version de la app (app.getVersion() -> package.json de verdad). */
  version: string;
  electron: string;
  chrome: string;
  node: string;
  platform: string;
  arch: string;
  /** true si corre sin empaquetar (npm run dev). */
  dev: boolean;
  /** Carpeta de datos del usuario (ajustes, versiones, grabaciones). */
  userData: string;
}

interface OrbitPeer {
  id: string;
  name: string;
  address: string;
  seenAt: number;
}

interface OrbitFriend {
  id: string;
  name: string;
  address: string;
}

interface OrbitInvite {
  id: string;
  name: string;
  /** Código de sala ya normalizado y validado. */
  room: string;
  /** URL ws:// o wss:// del servidor de esa sala. */
  url: string;
  address: string;
  /** Invitación caducable: con ella se entra sin saber la contraseña. */
  token?: string;
}

interface OrbitNetState {
  listening: boolean;
  announcing: boolean;
  name: string;
  error: string | null;
  peers: OrbitPeer[];
}

interface JournalMeta {
  id: string;
  title: string;
  projectId: string;
  arrangementId: string;
  tempo: number;
  sampleRate: number;
  start: number;
  latency: number;
  loop: { start: number; end: number } | null;
  /** `chain`: efectos de entrada que imprimía la ruta (EffectSlot[]), si los había. */
  routes: { index: number; name: string; chain?: unknown[] }[];
  startedAt: number;
}

interface JournalInfo extends JournalMeta {
  frames: number;
  bytes: number;
  modifiedAt: number;
}

interface JournalRead {
  meta: JournalMeta;
  frames: number;
  routes: {
    index: number;
    name: string;
    left: ArrayBuffer;
    right: ArrayBuffer;
    /** La toma impresa, ya alineada (ruta `index + 32` del append), si la hubo. */
    printedLeft?: ArrayBuffer;
    printedRight?: ArrayBuffer;
    chain?: unknown[];
  }[];
}

type OrbitAiModelId = 'whisper-small' | 'whisper-base' | 'htdemucs';

interface OrbitAiModelStatus {
  id: OrbitAiModelId;
  installed: boolean;
  bytesPresent: number;
  bytesTotal: number;
}

interface OrbitAiModel extends OrbitAiModelStatus {
  label: string;
  purpose: string;
  license: string;
  repo: string;
  downloading: boolean;
}

interface OrbitApi {
  /** Ficha de la app (version real, Electron/Chrome/Node) para el "Acerca de". */
  readonly app: {
    info(): Promise<OrbitAppInfo>;
    /**
     * Avisa de si el proyecto tiene cambios sin guardar. Con el flag puesto, el
     * main frena el cierre de la ventana y pregunta: el renderer no se entera
     * de un Alt+F4 ni de la X del sistema.
     */
    setDirty(dirty: boolean): Promise<boolean>;
    /**
     * El main pide "guardar y salir" desde ese diálogo. Devuelve el unsubscribe.
     */
    onSaveAndClose(cb: () => void): () => void;
    /**
     * «Guardar y salir» no dejó el proyecto limpio (se canceló el diálogo o
     * falló la escritura). El main baja la guardia para que el próximo cierre
     * vuelva a preguntar en vez de ignorarse.
     */
    cancelSaveAndClose(): Promise<void>;
    /**
     * Dice al main el idioma de la interfaz (diálogos nativos y errores). El
     * main no tiene `localStorage`; sin esta llamada se queda en español.
     * Opcional: un preload antiguo no lo trae.
     */
    setLocale?(locale: 'es' | 'en'): Promise<void>;
    /**
     * Abre la carpeta de registros del main (`userData/logs`, 05-H15) en el
     * explorador. Devuelve '' si fue bien o el error del sistema.
     */
    openLogs?(): Promise<string>;
  };
  readonly window: {
    minimize(): Promise<void>;
    /** Alterna maximizar/restaurar; devuelve el estado resultante. */
    maximize(): Promise<boolean>;
    close(): Promise<void>;
    isMaximized(): Promise<boolean>;
    /** Suscribe a cambios de maximizado; devuelve la función para desuscribir. */
    onMaximizedChanged(cb: (isMaximized: boolean) => void): () => void;
    /**
     * Resuelve cuando la ventana ya tiene su geometría de arranque (maximizada,
     * pantalla completa o a su tamaño), con el tamaño de contenido que tendrá.
     * El escritorio interno no se mide antes. `null` en una ventana sin
     * compuerta (una hija).
     */
    whenSettled(): Promise<{ width: number; height: number } | null>;
    /** Pantalla completa sí/no (F11 hace lo mismo); devuelve el estado nuevo. */
    toggleFullScreen(): Promise<boolean>;
    /** Vuelve la ventana principal al tamaño y sitio de fábrica, y lo olvida. */
    resetBounds(): Promise<boolean>;
  };
  /** Ventanas desacopladas (un editor fuera, en su ventana nativa). */
  readonly detached: {
    /** Estado guardado de esa ventana (para pintar su barra al abrirla). */
    state(id: string): Promise<{ alwaysOnTop: boolean }>;
    /** Deja (o quita) esa ventana siempre encima; devuelve el estado real. */
    alwaysOnTop(id: string, on: boolean): Promise<boolean>;
  };
  readonly theme: {
    /** Conmuta el material de la ventana; informa si el acrílico quedó activo. */
    apply(theme: OrbitThemeId): Promise<{ acrylicAvailable: boolean }>;
  };
  readonly settings: {
    get(): Promise<Record<string, unknown>>;
    /** Merge superficial sobre settings.json; devuelve el resultado. */
    set(patch: Record<string, unknown>): Promise<Record<string, unknown>>;
    /**
     * Igual que `set`, pero SÍNCRONO: solo para vaciar guardados pendientes al
     * cerrar (`pagehide`), cuando un IPC asíncrono podría no llegar a escribirse.
     */
    setSync(patch: Record<string, unknown>): boolean;
    /**
     * Persiste dónde escucha el servidor de colaboración. Canal propio: el main
     * solo acepta loopback, todas las redes o una interfaz real de la máquina.
     */
    setServerHost(host: string): Promise<Record<string, unknown>>;
  };
  readonly claude: {
    /** Tool calls entrantes del puente MCP (main); devuelve desuscripción. */
    onToolCall(cb: (req: { id: string; tool: string; args: unknown }) => void): () => void;
    /** Responde una tool call por id (el main la re-emite al canal por-id). */
    sendToolResult(id: string, result: { text: string } | { error: string }): void;
    /** Conexión del cliente MCP (para el indicador del panel de Claude). */
    onBridgeStatus(cb: (s: { connected: boolean }) => void): () => void;
  };
  readonly file: {
    /** Diálogo de guardado (filtro WAV); null si el usuario cancela. */
    saveDialog(defaultName: string): Promise<string | null>;
    /** Escribe bytes en una ruta permitida (elegida en diálogo o carpeta de usuario). */
    write(path: string, data: Uint8Array): Promise<void>;
    /** Enseña ese archivo en su carpeta, si es de los que la app puede escribir. */
    reveal(path: string): Promise<void>;
  };
  readonly library: {
    /** JSON del manifest del pack de fábrica; null si aún no está generado. */
    manifest(): Promise<string | null>;
    /** Bytes de un archivo del pack (ruta relativa tal como viene en el manifest). */
    read(file: string): Promise<ArrayBuffer>;
  };
  /** Packs generados en la propia app (los que pide Claude). */
  readonly pack: {
    /** Escribe un pack en userData/packs/<slug>/ (WAVs + manifest.json). */
    save(
      slug: string,
      files: { path: string; data: Uint8Array }[],
    ): Promise<{ slug: string; dir: string; files: number }>;
    /** Todos los packs generados, con su manifest en crudo. */
    list(): Promise<{ slug: string; manifest: string }[]>;
    /** Bytes de un archivo, con la ruta `<pack>/<archivo>` del manifest. */
    read(file: string): Promise<ArrayBuffer>;
    /** Borra un pack entero del disco. */
    remove(slug: string): Promise<boolean>;
    /** Abre su carpeta en el explorador. */
    reveal(slug: string): Promise<void>;
  };
  /** Versiones del proyecto (instantáneas con nombre, para mirar atrás). */
  readonly versions: {
    /** Guarda el proyecto serializado como versión; devuelve su archivo. */
    save(projectId: string, label: string, json: string): Promise<string>;
    /** Versiones de ese proyecto, de la más reciente a la más vieja. */
    list(projectId: string): Promise<{ file: string; at: number; bytes: number }[]>;
    read(projectId: string, file: string): Promise<string>;
    remove(projectId: string, file: string): Promise<boolean>;
  };
  readonly project: {
    /** Diálogo de apertura .orbit; null si el usuario cancela. */
    open(): Promise<{ path: string; json: string } | null>;
    /** Guarda el JSON; con path null abre "guardar como". Devuelve la ruta o null. */
    save(path: string | null, json: string, suggestedName?: string): Promise<string | null>;
    /** «Guardar con sus audios»: carpeta nueva con el `.orbit` y sus audios; null si se cancela. */
    saveWithAudios(json: string, title: string): Promise<{ path: string; audios: number; missing: string[] } | null>;
    /** «Buscar carpeta…»: copia al almacén los audios que encuentre; null si se cancela. */
    findAudios(
      refs: readonly { id: string; path: string; hash: string }[],
    ): Promise<{ found: { id: string; path: string }[]; different: string[] } | null>;
    /** Últimos proyectos abiertos o guardados, del más reciente al más viejo. */
    recent(): Promise<{ path: string; name: string; exists: boolean }[]>;
    /** Abre un reciente sin diálogo (la ruta la valida el main contra su lista). */
    openRecent(path: string): Promise<{ path: string; json: string } | null>;
    /** Olvida un reciente; sin ruta, vacía la lista. Devuelve la lista nueva. */
    forgetRecent(path?: string): Promise<string[]>;
    /**
     * El `.orbit` con el que se lanzó la app (doble clic en el Explorador), una
     * sola vez; null si se abrió sin archivo. Ya está autorizado y en
     * recientes: se abre con `openRecent(path)`.
     */
    takeLaunchPath(): Promise<string | null>;
    /**
     * Doble clic en un `.orbit` con Orbit ya abierto. La ruta ya está en
     * recientes: se abre con `openRecent(path)`, pasando por la guardia de
     * cambios sin guardar. Devuelve la función para dejar de escuchar.
     */
    onOpenRequest(cb: (path: string) => void): () => void;
  };
  /**
   * Gente con Orbit abierto en la misma red local, y los amigos guardados.
   *
   * Escuchar es siempre (es lo que hace que lleguen las invitaciones);
   * anunciarse es opcional y manda tu nombre a la red. Una invitación que llega
   * NO entra en ninguna sala: es un aviso, y decide el usuario.
   */
  readonly net: {
    state(): Promise<OrbitNetState>;
    /** Enciende o apaga la baliza. */
    announce(on: boolean, name?: string): Promise<OrbitNetState>;
    /**
     * Invita a una dirección de la red local a una sala. Con `token`, el otro
     * entra sin saber la contraseña (invitación caducable y de un solo uso).
     */
    invite(
      address: string,
      room: string,
      url: string,
      token?: string,
    ): Promise<{ ok: boolean; error?: string }>;
    /** Cambios en la lista de vecinos. Devuelve la desuscripción. */
    onPeers(cb: (peers: OrbitPeer[]) => void): () => void;
    /** Invitación entrante, ya validada por el main. */
    onInvite(cb: (invite: OrbitInvite) => void): () => void;
  };
  readonly friends: {
    list(): Promise<OrbitFriend[]>;
    add(friend: OrbitFriend): Promise<OrbitFriend[]>;
    forget(id: string): Promise<OrbitFriend[]>;
  };
  readonly midi: {
    /** Diálogo de apertura .mid; null si el usuario cancela. */
    open(): Promise<{ name: string; data: ArrayBuffer } | null>;
  };
  readonly folder: {
    /** Diálogo de carpeta; null si el usuario cancela. */
    pick(): Promise<string | null>;
    /** Archivos de audio de una carpeta registrada (recursivo, con límite). */
    scan(dir: string): Promise<{ file: string; name: string }[]>;
    /** Bytes de un archivo dentro de una carpeta registrada. */
    read(file: string): Promise<ArrayBuffer>;
    /**
     * Mete en la lista blanca una carpeta recién elegida con `pick()`. No va por
     * `settings.set` a propósito: esa lista es la guarda de `scan`/`read`, y no
     * la puede escribir quien tiene que cumplirla. Devuelve la lista resultante.
     */
    register(dir: string): Promise<string[]>;
    /** La saca de la lista blanca. Devuelve la lista resultante. */
    forget(dir: string): Promise<string[]>;
  };
  readonly recording: {
    /** Guarda una toma en userData/recordings; devuelve el nombre de archivo. */
    save(name: string, data: Uint8Array): Promise<string>;
    /** Bytes de una toma guardada (solo dentro de la carpeta de grabaciones). */
    read(file: string): Promise<ArrayBuffer>;
    /**
     * Baja REVERSIBLE: mueve a `recordings/.papelera/` (no borra) y devuelve
     * los archivos que de verdad movió. `read` sigue sirviéndolos desde ahí.
     */
    discard(files: readonly string[]): Promise<string[]>;
    /**
     * Diario de la toma EN CURSO: PCM float32 en crudo, para que un crash no se
     * lleve lo cantado. Al guardar la toma se borra; si queda uno al arrancar,
     * `list` lo ofrece.
     */
    journal: {
      start(meta: JournalMeta): Promise<void>;
      append(id: string, routeIndex: number, left: Uint8Array, right: Uint8Array): Promise<void>;
      finish(id: string): Promise<void>;
      list(): Promise<JournalInfo[]>;
      read(id: string): Promise<JournalRead>;
      discard(id: string): Promise<void>;
    };
  };
  readonly plugins: {
    /** Lista los .js de userData/plugins (crea la carpeta si no existe). */
    scan(): Promise<{ id: string; name: string; source: string }[]>;
    /** Escribe un plugin en la carpeta de usuario (nombre saneado). */
    write(file: string, source: string): Promise<string>;
    /** Borra un plugin de la carpeta de usuario. */
    remove(file: string): Promise<boolean>;
    /** Abre la carpeta de plugins en el explorador del sistema. */
    openFolder(): Promise<void>;
  };
  /** Galería de plugins: el main baja el texto (el renderer no sale a la red). */
  readonly gallery: {
    fetch(url: string): Promise<string>;
  };
  /**
   * Versión nueva. El renderer no sale a la red; el main consulta la API de
   * releases de GitHub y devuelve la última publicada, o null si no se pudo saber
   * (falla en silencio). Bajarla e instalarla, solo si la persona lo pide.
   */
  readonly update: {
    check(): Promise<{ version: string; url: string } | null>;
    /** 'app': se puede actualizar desde aquí. 'link': solo se enlaza (sin clave, sin instalar). */
    mode(): Promise<'app' | 'link'>;
    download(version: string): Promise<{ ok: boolean; reason?: string }>;
    cancel(): Promise<void>;
    /** Cierra Orbit como siempre y abre el instalador. false: hay que volver a bajarlo. */
    install(projectPath: string | null): Promise<boolean>;
    /** true una sola vez, en el primer arranque tras actualizar. */
    justUpdated(): Promise<boolean>;
    onProgress(cb: (p: { done: number; total: number }) => void): () => void;
    /** Se canceló el cierre: no se instala. */
    onStayed(cb: () => void): () => void;
  };
  readonly autosave: {
    /** Guarda el estado como pendiente y rota el anillo de backups. */
    write(json: string): Promise<void>;
    /** Borra el pendiente de esta sesión (tras un guardado manual). No toca lo ofrecido. */
    clear(): Promise<void>;
    /**
     * Aparta lo que dejó la sesión anterior y devuelve todo lo que está sin
     * contestar, lo más nuevo primero. `fresh`: es de la sesión que acaba de
     * terminar; lo demás ya se había ofrecido.
     */
    check(): Promise<{ id: string; json: string; mtimeMs: number; fresh: boolean }[]>;
    /** Lo ofrecido pasa a ser el pendiente de esta sesión (Recuperar). */
    adopt(id: string): Promise<void>;
    /** Borra eso que se ofrecía (Descartar). */
    discard(id: string): Promise<void>;
  };
  /**
   * IA local (Whisper + HT-Demucs). Todo corre en esta máquina: el main baja
   * los modelos fijados por hash a userData/models y los ejecuta en un worker.
   */
  readonly ai: {
    /** Catálogo con lo que hay instalado y lo que ocupa. */
    models(): Promise<OrbitAiModel[]>;
    /** Descarga (o termina de descargar) un modelo; resuelve con su estado. */
    download(id: OrbitAiModelId): Promise<OrbitAiModelStatus>;
    cancelDownload(id: OrbitAiModelId): Promise<boolean>;
    remove(id: OrbitAiModelId): Promise<OrbitAiModelStatus>;
    onDownloadProgress(cb: (p: { id: OrbitAiModelId; bytesDone: number; bytesTotal: number; file: string }) => void): () => void;
    /** Transcribe PCM mono a 16 kHz; palabras con tiempos en segundos. */
    transcribe(req: {
      jobId: string;
      model: 'whisper-small' | 'whisper-base';
      language: string | null;
      pcm: Float32Array;
    }): Promise<{ language: string | null; model: OrbitAiModelId; words: { text: string; start: number; end: number }[] }>;
    /** Separa una mezcla estéreo a 44.1 kHz en batería / bajo / resto / voz. */
    separate(req: {
      jobId: string;
      left: Float32Array;
      right: Float32Array;
    }): Promise<Record<'drums' | 'bass' | 'other' | 'vocals', [Float32Array, Float32Array]>>;
    cancel(jobId: string): Promise<boolean>;
    onProgress(cb: (p: { jobId: string; fraction: number }) => void): () => void;
  };
  readonly debug: {
    /** Solo QA: siempre-encima para capturas (el main solo lo atiende con ORBIT_DEBUG_PORT). */
    alwaysOnTop(on: boolean): Promise<void>;
  };
  readonly server: {
    /** Estado del servidor de colaboración arrancado en proceso. */
    status(): Promise<OrbitServerStatus>;
    /**
     * IPv4 de esta máquina para el desplegable de "dónde escuchar", etiquetadas
     * (Radmin VPN, Ethernet, vEthernet (WSL)…) y ordenadas: VPN primero.
     */
    interfaces(): Promise<{ address: string; label: string }[]>;
    /**
     * Arranca el servidor y devuelve el estado o un error legible. Escucha
     * donde diga `collabServerHost` en settings.json (el desplegable del panel):
     * solo esta máquina, una IP concreta o todas.
     */
    start(): Promise<OrbitServerStatus & { error?: string }>;
    /** Detiene el servidor y libera el puerto. */
    stop(): Promise<{ running: boolean }>;
  };
}

interface Window {
  /** Puente del preload; ausente si la UI corre fuera de Electron (vite web). */
  orbit?: OrbitApi;
}
