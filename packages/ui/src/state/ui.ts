/** Estado de UI (no del proyecto): ventanas, selección, transporte visible. */

import { create } from 'zustand';
import { markPlaced } from './window-restore';

export type WindowId =
  | 'channelRack'
  | 'pianoRoll'
  | 'playlist'
  | 'mixer'
  | 'settings'
  | 'export'
  | 'automation'
  | 'lfo'
  | 'nova'
  | 'prisma'
  | 'channelEditor'
  | 'history'
  | 'projectInfo'
  | 'collab'
  | 'scope'
  | 'audioEditor'
  | 'liveView'
  | 'graph'
  | 'composer'
  | 'prompter'
  | 'stems';

export interface WindowState {
  open: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
}

/** Ventanas quitadas de en medio: todas (F12) o las de efecto (Alt+F12). Ver `windows-away.ts`. */
export type WindowsAway = 'all' | 'effects' | null;

export interface UiState {
  away: WindowsAway;
  windows: Record<WindowId, WindowState>;
  topZ: number;
  /** El `z` de cada ventana de efecto abierta, por el `id` de su efecto: el mismo orden que las demás. */
  fxZ: Readonly<Record<string, number>>;

  playMode: 'pattern' | 'song';
  playing: boolean;
  positionBeats: number;
  metronome: boolean;
  /** Hubo un pico >= 0 dBFS; enclavado hasta que el usuario lo resetea. */
  clipped: boolean;
  cpu: number;
  /** Últimos samples de la pista tapeada para el Orbit Scope / analizador del EQ. */
  scopeFrame: Float32Array | null;
  /** Región de loop de la playlist en beats (también fuente del export). */
  loopRegion: { start: number; end: number } | null;

  activePatternId: string | null;
  /** Canal cuyo piano roll está abierto. */
  pianoRollChannelId: string | null;
  /** Clip de automatización abierto en el editor de automatización. */
  automationClipId: string | null;
  /** Clip de audio abierto en el editor de audio. */
  audioClipId: string | null;
  /** Canal de Orbit Nova que edita su panel. */
  novaChannelId: string | null;
  /** Canal de Orbit Prisma que edita su panel. */
  prismaChannelId: string | null;
  /** Canal abierto en el editor de sonido. Al abrirlo toma el canal en uso (`opening`). */
  channelEditorId: string | null;
  /** Pestaña en la que se pide abrirlo; al abrirse se olvida. */
  channelEditorTab: 'mix' | null;
  selectedMixerTrack: number;
  browserOpen: boolean;
  claudePanelOpen: boolean;
  /** Modo compacto (Zen): oculta Browser y panel de Claude sin perder su estado. */
  compact: boolean;
  /** Semáforo macOS en la barra de título (persistido en settings). */
  trafficLights: boolean;
  /** Diálogo "Acerca de" (versión de la app) abierto. */
  aboutOpen: boolean;
  /** Chuleta de atajos de teclado abierta (Ayuda o F1). */
  shortcutsOpen: boolean;

  openWindow: (id: WindowId) => void;
  closeWindow: (id: WindowId) => void;
  toggleWindow: (id: WindowId) => void;
  focusWindow: (id: WindowId) => void;
  /** La ventana de un efecto pasa al frente de todas. */
  raiseFxZ: (id: string) => void;
  /** Las que siguen abiertas: las demás dejan su sitio. */
  keepFxZ: (ids: readonly string[]) => void;
  moveWindow: (id: WindowId, x: number, y: number) => void;
  resizeWindow: (id: WindowId, w: number, h: number) => void;
}

const defaultWindows: Record<WindowId, WindowState> = {
  channelRack: { open: true, x: 60, y: 40, w: 480, h: 420, z: 2 },
  pianoRoll: { open: false, x: 180, y: 80, w: 900, h: 520, z: 1 },
  playlist: { open: true, x: 560, y: 40, w: 760, h: 420, z: 3 },
  mixer: { open: false, x: 120, y: 300, w: 980, h: 440, z: 1 },
  settings: { open: false, x: 260, y: 120, w: 640, h: 480, z: 1 },
  // El alto es el suelo: la ventana toma el de lo que lleva dentro (DIS-14).
  export: { open: false, x: 320, y: 100, w: 480, h: 360, z: 1 },
  automation: { open: false, x: 240, y: 140, w: 720, h: 380, z: 1 },
  lfo: { open: false, x: 280, y: 200, w: 780, h: 260, z: 1 },
  nova: { open: false, x: 200, y: 90, w: 760, h: 470, z: 1 },
  prisma: { open: false, x: 150, y: 70, w: 940, h: 580, z: 1 },
  channelEditor: { open: false, x: 220, y: 100, w: 820, h: 540, z: 1 },
  history: { open: false, x: 320, y: 120, w: 420, h: 340, z: 1 },
  projectInfo: { open: false, x: 340, y: 140, w: 460, h: 480, z: 1 },
  collab: { open: false, x: 380, y: 140, w: 460, h: 380, z: 1 },
  scope: { open: false, x: 300, y: 180, w: 560, h: 360, z: 1 },
  audioEditor: { open: false, x: 260, y: 160, w: 720, h: 340, z: 1 },
  liveView: { open: false, x: 200, y: 120, w: 560, h: 420, z: 1 },
  graph: { open: false, x: 160, y: 100, w: 860, h: 520, z: 1 },
  composer: { open: false, x: 280, y: 70, w: 560, h: 640, z: 1 },
  prompter: { open: false, x: 300, y: 60, w: 620, h: 560, z: 1 },
  stems: { open: false, x: 340, y: 110, w: 460, h: 540, z: 1 },
};

/** Caja de fábrica de una ventana (el suelo del tamaño inicial, ver `window-placement`). */
export function factoryWindowSize(id: WindowId): { w: number; h: number } {
  const box = defaultWindows[id];
  return { w: box.w, h: box.h };
}

/** Todos los editores, en runtime (para validar lo que venga de settings.json). */
export const WINDOW_IDS = Object.keys(defaultWindows) as WindowId[];

export function isWindowId(value: unknown): value is WindowId {
  return typeof value === 'string' && (WINDOW_IDS as string[]).includes(value);
}

/**
 * Base del apilado de ventanas internas.
 *
 * Antes cada `focusWindow` hacía `topZ + 1` sin techo y sin comprobar si la
 * ventana ya estaba arriba, así que un rato de trabajo bastaba para que las
 * ventanas superaran el z-index de los menús contextuales (1000), del aviso de
 * la app (1000) y hasta de la paleta de comandos (1200): los menús "dejaban de
 * funcionar" porque quedaban pintados DEBAJO. Ahora los z se renumeran en un
 * rango pequeño y acotado, muy por debajo de cualquier overlay.
 */
const Z_BASE = 10;

/**
 * Sube una ventana al frente renumerando el resto. Devuelve `null` si ya
 * estaba arriba — así el clic dentro de una ventana enfocada no reescribe el
 * objeto `windows` ni obliga a repintar los quince editores.
 *
 * Los editores y las ventanas de efecto van en la misma cuenta: la última que se
 * abre o se toca queda encima, sea de las que sea.
 */
function raiseWindows(
  { windows, fxZ }: Pick<UiState, 'windows' | 'fxZ'>,
  id: string,
  kind: 'editor' | 'fx' = 'editor',
): Pick<UiState, 'windows' | 'fxZ' | 'topZ'> | null {
  const all = [
    ...(Object.keys(windows) as WindowId[]).map((k) => ({ kind: 'editor', id: k as string, z: windows[k].z })),
    ...Object.entries(fxZ).map(([k, z]) => ({ kind: 'fx', id: k, z })),
  ];
  const isIt = (w: { kind: string; id: string }): boolean => w.kind === kind && w.id === id;
  const others = all.filter((w) => !isIt(w)).sort((a, b) => a.z - b.z);
  const top = Z_BASE + others.length;
  if (all.find(isIt)?.z === top) return null;
  const nextWindows = { ...windows };
  const nextFx = { ...fxZ };
  [...others, { kind, id, z: NaN }].forEach((w, i) => {
    const z = Z_BASE + i;
    if (w.z === z) return;
    if (w.kind === 'fx') nextFx[w.id] = z;
    else nextWindows[w.id as WindowId] = { ...windows[w.id as WindowId], z };
  });
  return { windows: nextWindows, fxZ: nextFx, topZ: top };
}

/**
 * Lo que cambia al abrir una ventana: pasa al frente y, si es el Editor de canal,
 * toma el canal en uso (MEN-26). Una vez abierto se queda en el suyo: elegir otro
 * para ver sus notas no le cambia el sonido que se está editando.
 */
function opening(s: UiState, id: WindowId): Partial<UiState> {
  const raised = raiseWindows(s, id) ?? s;
  return {
    windows: { ...raised.windows, [id]: { ...raised.windows[id], open: true } },
    fxZ: raised.fxZ,
    topZ: raised.topZ,
    ...(s.away === 'all' ? { away: null } : null),
    ...(id === 'channelEditor' && !s.windows[id].open
      ? { channelEditorId: s.pianoRollChannelId ?? s.channelEditorId }
      : null),
  };
}

export const useUiStore = create<UiState>((set) => ({
  away: null,
  windows: defaultWindows,
  topZ: Z_BASE,
  fxZ: {},

  playMode: 'pattern',
  playing: false,
  positionBeats: 0,
  metronome: false,
  clipped: false,
  cpu: 0,
  scopeFrame: null,
  loopRegion: null,

  activePatternId: null,
  pianoRollChannelId: null,
  automationClipId: null,
  audioClipId: null,
  novaChannelId: null,
  prismaChannelId: null,
  channelEditorId: null,
  channelEditorTab: null,
  selectedMixerTrack: 0,
  browserOpen: true,
  claudePanelOpen: false,
  compact: false,
  trafficLights: false,
  aboutOpen: false,
  shortcutsOpen: false,

  openWindow: (id) => set((s) => opening(s, id)),
  closeWindow: (id) =>
    set((s) => ({ windows: { ...s.windows, [id]: { ...s.windows[id], open: false } } })),
  toggleWindow: (id) =>
    set((s) =>
      s.windows[id].open ? { windows: { ...s.windows, [id]: { ...s.windows[id], open: false } } } : opening(s, id),
    ),
  focusWindow: (id) => set((s) => {
    const raised = raiseWindows(s, id);
    return s.away === 'all' ? { ...raised, away: null } : (raised ?? s);
  }),
  raiseFxZ: (id) => set((s) => {
    const raised = raiseWindows(s, id, 'fx');
    return s.away ? { ...raised, away: null } : (raised ?? s);
  }),
  keepFxZ: (ids) => set((s) => {
    const kept = Object.entries(s.fxZ).filter(([id]) => ids.includes(id));
    return kept.length === Object.keys(s.fxZ).length ? s : { fxZ: Object.fromEntries(kept) };
  }),
  // Mover y redimensionar solo los hace el gesto del usuario: desde ahí su
  // caja manda y la ventana ya no se recoloca sola al abrirse (C-02).
  moveWindow: (id, x, y) => {
    markPlaced(id);
    set((s) => ({ windows: { ...s.windows, [id]: { ...s.windows[id], x, y } } }));
  },
  resizeWindow: (id, w, h) => {
    markPlaced(id);
    set((s) => ({ windows: { ...s.windows, [id]: { ...s.windows[id], w, h } } }));
  },
}));
