/**
 * Zoom, rejilla y posición de la Playlist y del Piano Roll, recordados.
 *
 * Antes eran `useState(24)`, `useState(48)` y `snapIdx` locales: cerrar o
 * desacoplar el editor, o reabrir la app, los devolvía a fábrica. Para quien
 * graba voz y la cuadra a mano contra el beat, eso es reajustar el zoom cada
 * vez que abre la Playlist.
 *
 * **Es preferencia de la MÁQUINA, no del proyecto**: va a `settings.json` bajo
 * `editorView` y nunca por el bus de comandos (no es una edición del tema, no
 * tiene undo y no viaja a la sala de colaboración), por el mismo razonamiento
 * que `workspace-memory.ts` y `panel-widths.ts`.
 *
 * Lo que se guarda:
 *
 * - Por editor: el zoom y la rejilla elegida (`snapIdx`, el índice de su lista
 *   de rejillas).
 * - El ancho de la columna de cabeceras de pista de la Playlist
 *   (`playlistHeaderW`), que el usuario arrastra para leer nombres largos.
 * - Por proyecto: la última posición de scroll (`byProject[<id del proyecto>]`),
 *   con tope LRU de 20 proyectos, para volver al compás donde se estaba
 *   grabando. La clave es el id del proyecto, no su ruta: no se apunta en un
 *   ajuste por dónde guarda el usuario sus archivos. La Playlist tiene un sitio;
 *   el Piano Roll, uno por patrón y canal (DIS-05): el del bajo no le sirve a la
 *   melodía, y con uno para todo el proyecto abría lejos de las notas.
 *
 * Lo puro (`parseViewPrefs`, `clampZoom`, `mergeViewPrefs`, `rememberScroll`)
 * va arriba y se prueba sin DOM. Abajo, el estado del módulo y el guardado con
 * retardo (500 ms tras el último cambio: la rueda del zoom dispara a 60 fps).
 */

export type ViewEditor = 'playlist' | 'pianoRoll';

export interface EditorView {
  /** Píxeles por beat. */
  zoom: number;
  /** Índice en la lista de rejillas del editor. */
  snapIdx: number;
}

export interface ScrollPos {
  /** Beats. */
  x: number;
  /** Píxeles. */
  y: number;
}

/** Lo que tiene scroll propio dentro de un proyecto. */
export type ScrollPlace = 'playlist' | `pianoRoll:${string}`;

/** El sitio del Piano Roll para un canal de un patrón. */
export function pianoRollPlace(patternId: string, channelId: string): ScrollPlace {
  return `pianoRoll:${patternId}/${channelId}`;
}

export interface EditorViewPrefs {
  playlist: EditorView;
  pianoRoll: EditorView;
  /** Ancho en px de la columna de cabeceras de pista de la Playlist. */
  playlistHeaderW: number;
  /** Último scroll por proyecto; el orden es de uso (el último, el más reciente). */
  byProject: Record<string, Partial<Record<ScrollPlace, ScrollPos>>>;
}

/** Clave en `window.orbit.settings`. */
export const EDITOR_VIEW_KEY = 'editorView';

/** Proyectos cuyo scroll se recuerda; al pasar, se olvida el más viejo. */
export const MAX_PROJECT_SCROLLS = 20;

/** Sitios del Piano Roll que se recuerdan en cada proyecto; misma regla. */
export const MAX_ROLL_SCROLLS = 40;

/** Límites reales de cada editor (los mismos que aplica su rueda). */
export const VIEW_LIMITS: Record<ViewEditor, { min: number; max: number; zoom: number; snaps: number }> = {
  playlist: { min: 6, max: 120, zoom: 24, snaps: 5 },
  pianoRoll: { min: 12, max: 320, zoom: 48, snaps: 9 },
};

/**
 * Columna de cabeceras de la Playlist (C-09): con 140 px fijos, «Pista 1» se
 * leía «Pista» y «Melodía», «Meloc». El mínimo deja ~12 caracteres de nombre
 * después de los tres botones y la salida; el máximo, que la rejilla siga
 * siendo lo principal.
 */
export const PLAYLIST_HEADER_W = { min: 180, max: 420, def: 200 } as const;

/** El ancho de cabeceras dentro de sus límites; basura → el de fábrica. */
export function clampHeaderWidth(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return PLAYLIST_HEADER_W.def;
  return Math.round(Math.min(PLAYLIST_HEADER_W.max, Math.max(PLAYLIST_HEADER_W.min, value)));
}

export const DEFAULT_VIEW_PREFS: EditorViewPrefs = {
  playlist: { zoom: VIEW_LIMITS.playlist.zoom, snapIdx: 0 },
  pianoRoll: { zoom: VIEW_LIMITS.pianoRoll.zoom, snapIdx: 0 },
  playlistHeaderW: PLAYLIST_HEADER_W.def,
  byProject: {},
};

const EDITORS: readonly ViewEditor[] = ['playlist', 'pianoRoll'];

/** El zoom dentro de los límites del editor; basura → el de fábrica. */
export function clampZoom(editor: ViewEditor, value: unknown): number {
  const lim = VIEW_LIMITS[editor];
  if (typeof value !== 'number' || !Number.isFinite(value)) return lim.zoom;
  return Math.min(lim.max, Math.max(lim.min, value));
}

function clampSnap(editor: ViewEditor, value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.min(VIEW_LIMITS[editor].snaps - 1, Math.max(0, Math.round(value)));
}

function parseScroll(raw: unknown): ScrollPos | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const { x, y } = raw as Record<string, unknown>;
  if (typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) return undefined;
  return { x: Math.max(0, x), y: Math.max(0, y) };
}

/** Los sitios de un proyecto sin los del Piano Roll que ya no caben (el orden es de uso). */
function trimPlaces(entries: [ScrollPlace, ScrollPos][]): Partial<Record<ScrollPlace, ScrollPos>> {
  const playlist = entries.filter(([place]) => place === 'playlist');
  const rolls = entries.filter(([place]) => place !== 'playlist').slice(-MAX_ROLL_SCROLLS);
  return Object.fromEntries([...playlist, ...rolls]);
}

/** Lo que se puede fiar de lo guardado. Cualquier cosa rara vuelve a fábrica. */
export function parseViewPrefs(raw: unknown): EditorViewPrefs {
  const out: EditorViewPrefs = {
    playlist: { ...DEFAULT_VIEW_PREFS.playlist },
    pianoRoll: { ...DEFAULT_VIEW_PREFS.pianoRoll },
    playlistHeaderW: DEFAULT_VIEW_PREFS.playlistHeaderW,
    byProject: {},
  };
  if (!raw || typeof raw !== 'object') return out;
  const src = raw as Record<string, unknown>;
  if (src['playlistHeaderW'] !== undefined) out.playlistHeaderW = clampHeaderWidth(src['playlistHeaderW']);
  for (const editor of EDITORS) {
    const view = src[editor];
    if (!view || typeof view !== 'object') continue;
    const v = view as Record<string, unknown>;
    out[editor] = { zoom: clampZoom(editor, v['zoom']), snapIdx: clampSnap(editor, v['snapIdx']) };
  }
  const projects = src['byProject'];
  if (projects && typeof projects === 'object') {
    const keys = Object.keys(projects).slice(-MAX_PROJECT_SCROLLS);
    for (const key of keys) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      const entry = (projects as Record<string, unknown>)[key];
      if (!entry || typeof entry !== 'object') continue;
      const kept = Object.entries(entry).flatMap(([place, raw]): [ScrollPlace, ScrollPos][] => {
        const pos = place === 'playlist' || place.startsWith('pianoRoll:') ? parseScroll(raw) : undefined;
        return pos ? [[place as ScrollPlace, pos]] : [];
      });
      if (kept.length > 0) out.byProject[key] = trimPlaces(kept);
    }
  }
  return out;
}

/** Cambia el zoom o la rejilla de UN editor sin tocar el otro. */
export function mergeViewPrefs(
  prev: EditorViewPrefs,
  editor: ViewEditor,
  patch: Partial<EditorView>,
): EditorViewPrefs {
  const current = prev[editor];
  return {
    ...prev,
    [editor]: {
      zoom: patch.zoom !== undefined ? clampZoom(editor, patch.zoom) : current.zoom,
      snapIdx: patch.snapIdx !== undefined ? clampSnap(editor, patch.snapIdx) : current.snapIdx,
    },
  };
}

/**
 * Apunta el scroll de un sitio en un proyecto. El proyecto y el sitio pasan a
 * ser los más recientes; si ya hay `MAX_PROJECT_SCROLLS` o `MAX_ROLL_SCROLLS`,
 * se olvida el más viejo.
 */
export function rememberScroll(
  prev: EditorViewPrefs,
  projectId: string,
  place: ScrollPlace,
  pos: ScrollPos,
): EditorViewPrefs {
  if (!projectId || projectId === '__proto__' || projectId === 'constructor' || projectId === 'prototype') return prev;
  const others = (Object.entries(prev.byProject[projectId] ?? {}) as [ScrollPlace, ScrollPos][]).filter(([p]) => p !== place);
  const entry = trimPlaces([...others, [place, { x: Math.max(0, pos.x), y: Math.max(0, pos.y) }]]);
  const keys = Object.keys(prev.byProject).filter((key) => key !== projectId);
  const byProject: EditorViewPrefs['byProject'] = {};
  for (const key of keys.slice(Math.max(0, keys.length - (MAX_PROJECT_SCROLLS - 1)))) {
    byProject[key] = prev.byProject[key]!;
  }
  byProject[projectId] = entry;
  return { ...prev, byProject };
}

/** El scroll guardado de un sitio en un proyecto, si lo hay. */
export function projectScroll(prefs: EditorViewPrefs, projectId: string, place: ScrollPlace): ScrollPos | null {
  if (!Object.prototype.hasOwnProperty.call(prefs.byProject, projectId)) return null;
  return prefs.byProject[projectId]?.[place] ?? null;
}

// ── Estado del módulo y guardado ─────────────────────────────────────────

/** Retardo del guardado: escribir settings.json en cada paso de rueda es absurdo. */
export const VIEW_SAVE_DEBOUNCE_MS = 500;

let prefs: EditorViewPrefs = parseViewPrefs(null);
/** Se tocó algo antes de que terminara de leerse el archivo: lo leído no lo pisa. */
let touched = false;
let loaded = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

/** Las preferencias vigentes (lo que los editores usan como valor inicial). */
export function getViewPrefs(): EditorViewPrefs {
  return prefs;
}

/** Avisa cuando llegan las guardadas (o cambian): devuelve la baja. */
export function subscribeViewPrefs(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function write(): void {
  if (typeof window === 'undefined') return;
  void window.orbit?.settings?.set?.({ [EDITOR_VIEW_KEY]: prefs })?.catch(() => undefined);
}

function scheduleSave(): void {
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    write();
  }, VIEW_SAVE_DEBOUNCE_MS);
}

/** El zoom o la rejilla de un editor cambiaron (guardado con retardo). */
export function setEditorView(editor: ViewEditor, patch: Partial<EditorView>): void {
  const next = mergeViewPrefs(prefs, editor, patch);
  if (next[editor].zoom === prefs[editor].zoom && next[editor].snapIdx === prefs[editor].snapIdx) return;
  touched = true;
  prefs = next;
  scheduleSave();
}

/** El ancho de las cabeceras de la Playlist cambió (guardado con retardo). */
export function setPlaylistHeaderWidth(width: number): void {
  const w = clampHeaderWidth(width);
  if (w === prefs.playlistHeaderW) return;
  touched = true;
  prefs = { ...prefs, playlistHeaderW: w };
  scheduleSave();
}

/** El scroll de un sitio en un proyecto cambió (guardado con retardo). */
export function setProjectScroll(projectId: string, place: ScrollPlace, pos: ScrollPos): void {
  const before = projectScroll(prefs, projectId, place);
  if (before && Math.abs(before.x - pos.x) < 1e-6 && Math.abs(before.y - pos.y) < 1e-6) return;
  /*
   * Sin nada guardado, el origen no es un cambio: es lo que publica el editor
   * al montarse. Si contara, marcaría `touched` antes de que terminara la
   * lectura asíncrona de ajustes, `loadEditorViewPrefs` descartaría lo
   * guardado y, 500 ms después, lo de fábrica lo sobrescribiría: el zoom se
   * perdía en cada arranque.
   */
  if (!before && Math.abs(pos.x) < 1e-6 && Math.abs(pos.y) < 1e-6) return;
  touched = true;
  prefs = rememberScroll(prefs, projectId, place, pos);
  scheduleSave();
}

/**
 * Para el cierre de la ventana: si había un guardado esperando el retardo, se
 * escribe ya por `write` (en `pagehide`, el canal síncrono).
 */
export function flushPendingViewPrefs(
  writeNow: (patch: Record<string, unknown>) => void = (patch) => {
    void window.orbit?.settings?.set?.(patch);
  },
): boolean {
  if (saveTimer === null) return false;
  clearTimeout(saveTimer);
  saveTimer = null;
  writeNow({ [EDITOR_VIEW_KEY]: prefs });
  return true;
}

/**
 * Lee lo guardado (una vez; se lanza sola al cargar el módulo). Si el usuario
 * ya tocó el zoom mientras se leía, gana lo suyo.
 */
export async function loadEditorViewPrefs(): Promise<void> {
  try {
    const api = typeof window !== 'undefined' ? window.orbit : undefined;
    const all = await api?.settings?.get?.();
    if (!all || touched) return;
    prefs = parseViewPrefs(all[EDITOR_VIEW_KEY]);
    loaded = true;
    for (const listener of listeners) listener();
  } catch {
    // Sin ajustes legibles se queda lo de fábrica.
  }
}

/** ¿Llegaron ya las guardadas? (para no pisar con lo de fábrica). */
export function viewPrefsLoaded(): boolean {
  return loaded;
}

if (typeof window !== 'undefined' && window.orbit?.settings?.get) void loadEditorViewPrefs();
