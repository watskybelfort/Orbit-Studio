/**
 * Registro de comandos de la paleta (Ctrl+K).
 * Los módulos registran PROVEEDORES (funciones que devuelven comandos), no
 * listas fijas: la paleta los evalúa al ABRIRSE, así los comandos siempre
 * reflejan el estado actual (ventanas abiertas, proyecto cargado, etc.).
 */

import { create } from 'zustand';

export interface PaletteCommand {
  /** Único, ej. "ver.mixer". */
  id: string;
  /** Título visible, ej. "Abrir el Mixer". */
  title: string;
  /** Lo que se busca, si el título lleva algo delante: «Mixer». Sin él, el título. */
  name?: string;
  /** Grupo visible ("Ver", "Archivo", "Transporte", "Herramientas"...). */
  group: string;
  /** Texto extra buscable (sinónimos), opcional. */
  keywords?: string;
  /** Atajo visible (solo informativo), opcional. */
  shortcut?: string;
  /**
   * Si está, el comando solo sale cuando lo escrito está TAL CUAL en este
   * nombre: sin iniciales, sin palabras clave, sin sinónimos y sin el resto del
   * título. Para los proyectos recientes, que son muchos y se llaman como sea:
   * buscando «pitch» no puede salir «besame bb», ni «rec» todos por decir
   * «Abrir reciente».
   */
  strictName?: string;
  /**
   * Solo sale buscando, nunca con la paleta vacía: los sonidos de la librería
   * son cientos y, sin nada escrito, taparían los comandos de siempre.
   */
  searchOnly?: boolean;
  run(): void;
}

/** Proveedor: devuelve los comandos vigentes en el momento de abrir la paleta. */
export type PaletteProvider = () => PaletteCommand[];

const providers = new Set<PaletteProvider>();

/** Registra un proveedor de comandos; devuelve el unregister. */
export function registerPaletteProvider(provider: PaletteProvider): () => void {
  providers.add(provider);
  return () => {
    providers.delete(provider);
  };
}

// ── Acciones del editor activo ───────────────────────────────────────────────

/**
 * Cada editor puede registrar sus propias acciones (Slide, Cuantizar,
 * Dividir…) para cuando esté DELANTE (crítico C-26: buscar «808» no
 * encontraba la acción Slide del Piano Roll). La paleta solo enseña las del
 * editor abierto de más arriba: las del resto no tendrían sobre qué actuar.
 */
const editorProviders = new Map<string, PaletteProvider>();

/** Registra las acciones de un editor (id de su ventana); devuelve el unregister. */
export function registerEditorPaletteProvider(windowId: string, provider: PaletteProvider): () => void {
  editorProviders.set(windowId, provider);
  return () => {
    if (editorProviders.get(windowId) === provider) editorProviders.delete(windowId);
  };
}

/** Lo mínimo de una ventana para saber cuál está delante. */
export interface WindowStackEntry {
  open: boolean;
  z: number;
}

/**
 * La ventana abierta de más arriba ENTRE las que tienen acciones registradas,
 * o null. Pura: la paleta le pasa el mapa de ventanas de `useUiStore`.
 */
export function frontEditor(
  windows: Readonly<Record<string, WindowStackEntry>>,
  withActions: Iterable<string>,
): string | null {
  let best: string | null = null;
  let bestZ = -Infinity;
  for (const id of withActions) {
    const w = windows[id];
    if (!w?.open || w.z <= bestZ) continue;
    best = id;
    bestZ = w.z;
  }
  return best;
}

/** De dónde sale el mapa de ventanas (lo inyecta `CommandPalette` al abrir). */
let readWindows: () => Readonly<Record<string, WindowStackEntry>> = () => ({});

export function setPaletteWindowSource(read: () => Readonly<Record<string, WindowStackEntry>>): void {
  readWindows = read;
}

/** Cómo se trae una ventana al frente (lo inyecta el registro por defecto). */
let focusWindow: (windowId: string) => void = () => {};

export function setPaletteWindowFocus(focus: (windowId: string) => void): void {
  focusWindow = focus;
}

/** ¿Hay un editor con acciones registradas (montado) para esta ventana? */
export function hasEditorPaletteProvider(windowId: string): boolean {
  return editorProviders.has(windowId);
}

/**
 * Las acciones de los editores abiertos pero TAPADOS (crítico ronda 2, C-26:
 * buscar «slide» con la Playlist delante no daba nada aunque el Piano Roll
 * estuviera abierto debajo). Salen solo buscando, para no llenar la paleta
 * vacía, y al elegirlas traen su editor al frente antes de actuar.
 */
export function backgroundEditorCommands(
  windows: Readonly<Record<string, WindowStackEntry>>,
  providersById: ReadonlyMap<string, PaletteProvider>,
  front: string | null,
  focus: (windowId: string) => void,
): PaletteCommand[] {
  const out: PaletteCommand[] = [];
  for (const [id, provider] of providersById) {
    if (id === front || !windows[id]?.open) continue;
    for (const cmd of provider()) {
      out.push({
        ...cmd,
        searchOnly: true,
        run: () => {
          focus(id);
          cmd.run();
        },
      });
    }
  }
  return out;
}

/** Todos los comandos actuales: proveedores en orden de registro y, delante, los del editor activo. */
export function getPaletteCommands(): PaletteCommand[] {
  const out: PaletteCommand[] = [];
  const windows = readWindows();
  const front = frontEditor(windows, editorProviders.keys());
  if (front !== null) out.push(...editorProviders.get(front)!());
  out.push(...backgroundEditorCommands(windows, editorProviders, front, focusWindow));
  for (const provider of providers) out.push(...provider());
  return out;
}

// ── Los últimos comandos usados ──────────────────────────────────────────────

/** Cuántos se recuerdan: los justos para que "lo de siempre" esté arriba. */
const RECENT_KEEP = 12;

let recentIds: string[] = [];

/** Ids usados, del más reciente al más viejo. */
export function recentCommands(): readonly string[] {
  return recentIds;
}

/**
 * Sube un comando al principio de la lista y la persiste.
 *
 * Va a settings.json y no al proyecto: es una costumbre de quien usa la app, no
 * algo del beat, y tiene que seguir ahí mañana. La escritura se lanza sin
 * esperar a propósito — el comando ya se ha ejecutado y la paleta no tiene por
 * qué quedarse abierta esperando al disco.
 */
export function rememberCommand(id: string): void {
  recentIds = [id, ...recentIds.filter((x) => x !== id)].slice(0, RECENT_KEEP);
  void window.orbit?.settings.set({ paletteRecent: recentIds });
}

/** Carga la lista guardada. Se llama una vez al arrancar. */
export async function loadRecentCommands(): Promise<void> {
  const api = window.orbit;
  if (!api) return;
  try {
    const raw = (await api.settings.get())['paletteRecent'];
    if (!Array.isArray(raw)) return;
    recentIds = raw.filter((x): x is string => typeof x === 'string').slice(0, RECENT_KEEP);
  } catch {
    // Sin ajustes legibles la paleta funciona igual, solo sin memoria.
  }
}

/** Estado de apertura de la paleta. El atajo global (Ctrl+K) lo cablea el orquestador. */
export interface PaletteState {
  open: boolean;
  openPalette: () => void;
  closePalette: () => void;
  togglePalette: () => void;
}

export const usePaletteStore = create<PaletteState>((set) => ({
  open: false,
  openPalette: () => set({ open: true }),
  closePalette: () => set({ open: false }),
  togglePalette: () => set((s) => ({ open: !s.open })),
}));
