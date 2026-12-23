/**
 * Memoria del escritorio: las ventanas vuelven a salir donde las dejaste.
 *
 * Ojo con la diferencia respecto a `state/layouts.ts`, que ya existía: aquel
 * guarda layouts CON NOMBRE dentro del proyecto (van por el bus, entran en el
 * undo y viajan por la sala). Esto es otra cosa — es la disposición de trabajo
 * de ESTA máquina, que no es del proyecto y no tiene por qué viajar a la de
 * nadie: por eso vive en settings.json, como el tema o las ventanas
 * desacopladas. Abrir un .orbit de otro no te reordena el escritorio.
 *
 * Se guarda con retardo porque durante un arrastre el store cambia a 60 fps y
 * escribir el settings.json en cada frame sería absurdo.
 *
 * Además de las cajas, desde la v3.19 se guardan tres cosas que solo viven en
 * esta máquina (nunca en el `LayoutWindow` del modelo ni por el bus):
 * - `__area`: el tamaño del escritorio en el que se dejaron las cajas. Al
 *   restaurar en otro tamaño se escalan en proporción, y esa caja «pensada»
 *   queda como referencia para recolocar (`reflowWorkspace`): si se restauró en
 *   una ventana pequeña, al agrandarla vuelven a su tamaño.
 * - `max: true` en la ventana interna que estaba maximizada.
 * - `__compact`: el modo enfoque.
 */

import type { LayoutWindow } from '@orbit/core';
import { isMaximizedBox } from '../shell/window-bounds';
import { restoreDetached } from './detached';
import {
  applyLayoutWindows,
  applyStartupLayout,
  areaForLayout,
  captureLayout,
  fitToArea,
  scaleLayout,
  syncReflowKey,
  workspaceArea,
  BROWSER_KEY,
  CLAUDE_KEY,
  type LayoutArea,
} from './layouts';
import { currentWindowSize } from '../theme/appearance';
import { rackContent, setRackContent } from '../editors/rack/rack-fit';
import { useUiStore, isWindowId, type WindowId } from './ui';
import { followsContent, markFollowsContent, maximizeWindow } from './window-actions';
import { isMarkedMaximized, markPlaced, placedWindows } from './window-restore';

/** Clave de settings.json con la disposición de la última sesión. */
const SETTINGS_KEY = 'workspaceLayout';
/** Clave de settings.json para apagar la memoria (por defecto está encendida). */
export const REMEMBER_KEY = 'rememberWorkspace';

/** Retardo de guardado tras el último cambio, en ms. */
const SAVE_DEBOUNCE_MS = 700;

/** Claves de metadatos dentro de `workspaceLayout` (no son ventanas). */
const AREA_KEY = '__area';
const COMPACT_KEY = '__compact';
/** Ventanas con sitio elegido (por un layout o por el usuario), ver `window-restore`. */
const PLACED_KEY = '__placed';
/** De esas, las que siguen con el alto que pide su contenido: nadie se lo cambió. */
const FITTED_KEY = '__fitted';
/** El alto de contenido del rack: con él se sabe si su ventana estaba a su medida (DIS-19). */
const RACK_KEY = '__rackContent';

/**
 * Ventanas que NO se reabren al arrancar aunque se cerrara la app con ellas
 * abiertas (su sitio sí se recuerda para cuando se abran):
 * - `audioEditor`: edita el clip al que se le hizo doble clic, y ese clip no
 *   sobrevive al reinicio; reabrirla es enseñar una ventana vacía.
 * - `settings` y `export`: son de pasada. Volvían encima del trabajo, y en
 *   acrílico, superpuestas al editor de audio, parecían a medio pintar.
 */
export const NOT_REOPENED_AT_START: ReadonlySet<WindowId> = new Set<WindowId>([
  'audioEditor',
  'settings',
  'export',
]);

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Valida una caja venida de settings.json (que es un archivo de texto que
 * cualquiera puede editar, y que además puede venir de una sesión con OTRO
 * monitor). Devuelve null si no hay caja que valga.
 */
function parseBox(raw: unknown): LayoutWindow | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const x = num(o['x']);
  const y = num(o['y']);
  const w = num(o['w']);
  const h = num(o['h']);
  if (x === null || y === null || w === null || h === null) return null;
  return { open: o['open'] === true, x, y, w, h };
}

/** Pseudo-ventana de los paneles del shell: solo importa si están abiertos. */
function parsePanel(raw: unknown): LayoutWindow | null {
  if (typeof raw !== 'object' || raw === null) return null;
  return { open: (raw as Record<string, unknown>)['open'] === true, x: 0, y: 0, w: 0, h: 0 };
}

/**
 * Una caja guardada que llenaba el escritorio no era «maximizada»: la memoria no
 * guarda marcas. Restaurarla tal cual deja una ventana del tamaño del área, que
 * no puede moverse (no cabe ningún desplazamiento: `fitWindowToWorkspace` la
 * devuelve a 0,0) y con «Maximizar» deshabilitado. Se restaura una caja de
 * descanso grande y centrada; si el usuario la quería a pantalla completa, la
 * maximiza otra vez con un clic (y esta vez la marca existe).
 */
function restingBox(box: LayoutWindow, area: { w: number; h: number }): LayoutWindow {
  const fitted = fitToArea(box, area);
  // El render termina de recortar x/y para que la caja quepa
  // (`fitWindowToWorkspace`): una caja del tamaño del área guardada con y=120
  // acababa pintada igual en 0,0, así que se juzga la caja que se va a VER.
  const shown = {
    ...fitted,
    x: Math.max(0, Math.min(fitted.x, area.w - fitted.w)),
    y: Math.max(0, Math.min(fitted.y, area.h - fitted.h)),
  };
  if (!isMaximizedBox(shown, area)) return fitted;
  const w = Math.max(1, area.w - 120);
  const h = Math.max(1, area.h - 120);
  return fitToArea(
    { ...box, w, h, x: Math.round((area.w - w) / 2), y: Math.round((area.h - h) / 2) },
    area,
  );
}

/** Lo que acompaña a las cajas guardadas (todo opcional: datos viejos no lo traen). */
export interface WorkspaceMeta {
  /** Escritorio en el que se dejaron las cajas, o null. */
  area: LayoutArea | null;
  /** Ventanas que estaban maximizadas (solo las que vuelven abiertas). */
  maximized: WindowId[];
  /** Modo enfoque, o null si no se guardó. */
  compact: boolean | null;
  /** Cajas tal cual se guardaron (sin recortar), ya sin las que no se reabren. */
  boxes: Record<string, LayoutWindow>;
  /**
   * Ventanas que ya tenían sitio. null en lo guardado antes de la v3.23: ahí
   * solo cuentan las que vuelven abiertas, y el resto se coloca a la medida
   * del escritorio la primera vez que se abra (C-02).
   */
  placed: WindowId[] | null;
  fitted: WindowId[];
  rackContent: number | null;
}

function parseArea(raw: unknown): LayoutArea | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const w = num(o['w']);
  const h = num(o['h']);
  return w !== null && h !== null && w > 0 && h > 0 ? { w, h } : null;
}

/** Caja guardada lista para restaurar: las de pasada vuelven cerradas. */
function startupBox(key: WindowId, box: LayoutWindow): LayoutWindow {
  return NOT_REOPENED_AT_START.has(key) ? { ...box, open: false } : box;
}

/** Metadatos y cajas en bruto de lo guardado (ver `WorkspaceMeta`). */
export function parseWorkspaceMeta(raw: unknown): WorkspaceMeta {
  const meta: WorkspaceMeta = { area: null, maximized: [], compact: null, boxes: {}, placed: null, fitted: [], rackContent: null };
  if (typeof raw !== 'object' || raw === null) return meta;
  const record = raw as Record<string, unknown>;
  meta.area = parseArea(record[AREA_KEY]);
  const placed = record[PLACED_KEY];
  if (Array.isArray(placed)) meta.placed = placed.filter(isWindowId);
  const fitted = record[FITTED_KEY];
  if (Array.isArray(fitted)) meta.fitted = fitted.filter(isWindowId);
  const rack = record[RACK_KEY];
  if (typeof rack === 'number' && Number.isFinite(rack)) meta.rackContent = rack;
  if (typeof record[COMPACT_KEY] === 'boolean') meta.compact = record[COMPACT_KEY];
  for (const [key, value] of Object.entries(record)) {
    if (key === BROWSER_KEY || key === CLAUDE_KEY) {
      const panel = parsePanel(value);
      if (panel) meta.boxes[key] = panel;
      continue;
    }
    if (!isWindowId(key)) continue;
    const parsed = parseBox(value);
    if (!parsed) continue;
    const box = startupBox(key, parsed);
    meta.boxes[key] = box;
    // `max` sobre una ventana cerrada no significa nada: se ignora.
    if (box.open && (value as Record<string, unknown>)['max'] === true) meta.maximized.push(key);
  }
  return meta;
}

/**
 * Traduce lo guardado a un layout aplicable. Una entrada rota se ignora sin
 * tumbar las buenas, y si no queda ninguna válida devuelve null (mejor el
 * escritorio de fábrica que uno a medias).
 *
 * Si lo guardado trae el área en la que se dejó y no es la de ahora, las
 * cajas se escalan en proporción antes de recortarlas: guardado maximizado en
 * un ultrawide y abierto en el portátil, cada ventana conserva su parte del
 * escritorio en vez de quedarse con su tamaño en píxeles y apiñarse.
 */
export function parseWorkspace(raw: unknown, area: { w: number; h: number }): Record<string, LayoutWindow> | null {
  const meta = parseWorkspaceMeta(raw);
  const boxes = meta.area ? scaleLayout(meta.boxes, meta.area, area) : meta.boxes;
  const out: Record<string, LayoutWindow> = {};
  let windows = 0;
  for (const [key, box] of Object.entries(boxes)) {
    if (key === BROWSER_KEY || key === CLAUDE_KEY) {
      out[key] = box;
      continue;
    }
    out[key] = restingBox(box, area);
    windows++;
  }
  return windows > 0 ? out : null;
}

/**
 * Lo que se guarda en settings.json: el layout capturado (cajas de descanso),
 * con la marca de las maximizadas, el modo enfoque y el área en la que está
 * pensado todo eso.
 */
export function captureWorkspaceMemory(): Record<string, unknown> {
  const layout: Record<string, unknown> = { ...captureLayout() };
  for (const [key, value] of Object.entries(layout)) {
    if (isWindowId(key) && isMarkedMaximized(key) && (value as LayoutWindow).open) {
      layout[key] = { ...(value as LayoutWindow), max: true };
    }
  }
  const area = workspaceArea();
  layout[AREA_KEY] = { w: area.w, h: area.h };
  layout[COMPACT_KEY] = useUiStore.getState().compact;
  const placed = placedWindows().sort();
  layout[PLACED_KEY] = placed;
  layout[FITTED_KEY] = placed.filter(followsContent);
  if (rackContent() !== null) layout[RACK_KEY] = rackContent();
  return layout;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** Última disposición VISTA (se compara en cada cambio del store). */
let lastSeen = '';
/** Última disposición ESCRITA a settings.json. */
let lastSaved = '';
/** Referencia de `windows` ya medida: evita serializar 18 cajas por medidor. */
let lastWindows: unknown = null;
let lastPanels = '';
let enabled = false;
let unsubscribe: (() => void) | null = null;

/**
 * Reacciona a un cambio del store.
 *
 * La comparación va AQUÍ y no dentro del temporizador, y no es un detalle: el
 * store cambia por mil cosas que no son el escritorio — los medidores del
 * motor lo tocan veinte veces por segundo mientras suena algo. Si cada uno de
 * esos avisos reiniciara el retardo, el guardado no llegaría a dispararse
 * JAMÁS mientras estuvieras reproduciendo, que es justo cuando más ratos
 * seguidos pasa la app abierta.
 */
function onStoreChange(): void {
  if (!enabled) return;
  const ui = useUiStore.getState();
  // Los medidores del motor cambian el store ~20 veces por segundo con la
  // MISMA referencia de `windows`. Sin esta guarda se serializaban las 18
  // ventanas en cada tick para descubrir que nada se había movido.
  const panels = `${ui.browserOpen ? 1 : 0}${ui.claudePanelOpen ? 1 : 0}${ui.compact ? 1 : 0}`;
  if (ui.windows === lastWindows && panels === lastPanels) return;
  lastWindows = ui.windows;
  lastPanels = panels;
  const key = JSON.stringify(captureWorkspaceMemory());
  if (key === lastSeen) return;
  lastSeen = key;
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    writePending(defaultWrite);
  }, SAVE_DEBOUNCE_MS);
}

type SettingsWrite = (patch: Record<string, unknown>) => void;

const defaultWrite: SettingsWrite = (patch) => {
  void window.orbit?.settings.set(patch);
};

/** Escribe lo último visto si no está escrito ya. */
function writePending(write: SettingsWrite): boolean {
  if (lastSeen === lastSaved) return false;
  lastSaved = lastSeen;
  write({ [SETTINGS_KEY]: JSON.parse(lastSaved) as unknown });
  return true;
}

/**
 * Escribe YA lo que estuviera esperando el retardo. Para el cierre: mover una
 * ventana y pulsar la X antes de los 700 ms perdía el último cambio. Sin nada
 * pendiente no escribe. `write` deja usar el canal síncrono en `pagehide`.
 */
export function flushWorkspaceMemory(write: SettingsWrite = defaultWrite): boolean {
  if (!enabled) return false;
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  return writePending(write);
}

/**
 * Espera a que la ventana principal tenga su geometría de arranque antes de
 * medir el escritorio. Sin esto, la disposición se restauraba medida contra la
 * ventana de 1440×900 recién creada (antes de maximizarse), se recortaba y se
 * volvía a guardar encogida.
 *
 * Primero la compuerta del main; luego, hasta `settleMs`, a que el viewport
 * tenga el tamaño que el main anunció (el resize llega a la página un poco
 * después). Fuera de Electron, o si algo no contesta en `timeoutMs`, sigue:
 * mejor restaurar en el tamaño que haya que no restaurar nunca.
 *
 * Devuelve el tamaño que dijo el main, o null si no lo dijo.
 */
export async function whenWindowSettled(timeoutMs = 2500, settleMs = 600): Promise<{ width: number; height: number } | null> {
  const api = typeof window === 'undefined' ? undefined : window.orbit?.window;
  if (!api?.whenSettled) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  const size = await Promise.race([api.whenSettled().catch(() => null), timeout]);
  if (timer !== undefined) clearTimeout(timer);
  if (size) await viewportReaches(size, settleMs);
  return size;
}

/** ¿El viewport ya mide lo que dijo el main? (±2 px de redondeo de DPI) Los dos sin la escala de la interfaz. */
export function viewportMatches(
  viewport: { width: number; height: number },
  expected: { width: number; height: number },
): boolean {
  return Math.abs(viewport.width - expected.width) <= 2 && Math.abs(viewport.height - expected.height) <= 2;
}

function viewportReaches(expected: { width: number; height: number }, settleMs: number): Promise<void> {
  if (typeof requestAnimationFrame !== 'function') return Promise.resolve();
  const start = Date.now();
  return new Promise((resolve) => {
    const check = () => {
      const now = currentWindowSize();
      const ok = now !== null && viewportMatches(now, expected);
      // Un fotograma más tras el tamaño bueno: el layout del escritorio se
      // recalcula en el siguiente frame, no en el resize.
      if (ok || Date.now() - start > settleMs) requestAnimationFrame(() => resolve());
      else requestAnimationFrame(check);
    };
    check();
  });
}

/** Las ventanas que `initWorkspaceMemory` va a reabrir con estos ajustes. */
export function reopenedWindows(settings: Record<string, unknown>): WindowId[] {
  if (settings[REMEMBER_KEY] === false) return [];
  const { boxes } = parseWorkspaceMeta(settings[SETTINGS_KEY]);
  return Object.keys(boxes).filter((id): id is WindowId => isWindowId(id) && boxes[id]!.open);
}

/**
 * Restaura la disposición de la sesión anterior y empieza a recordarla. Devuelve
 * si llegó a restaurar algo.
 *
 * Los editores que vivían fuera salen al final, con la disposición ya puesta:
 * mandan ellos. Y en el mismo paso, sin esperas (ver `restoreDetached`).
 */
export async function initWorkspaceMemory(): Promise<boolean> {
  const settings = await window.orbit?.settings.get().catch(() => undefined);
  let restored = false;
  if (settings && settings[REMEMBER_KEY] !== false) {
    const raw = settings[SETTINGS_KEY];
    const meta = parseWorkspaceMeta(raw);
    // El modo enfoque va antes de medir: cambia cuánto escritorio hay.
    if (meta.compact !== null) useUiStore.setState({ compact: meta.compact });
    // Medir el `.workspace` del DOM aquí daría el de ANTES de restaurar (React
    // aún no repintó el modo enfoque ni los paneles guardados): se proyecta el
    // área que habrá con los paneles de lo guardado, la misma que usará
    // `applyLayoutWindows` para recortar.
    const area = areaForLayout(meta.boxes);
    const layout = parseWorkspace(raw, area);
    if (layout) {
      // La referencia para recolocar son las cajas PENSADAS (en el área en la
      // que se dejaron), no las recortadas a la ventana de ahora.
      applyLayoutWindows(layout, meta.area ? { kind: 'boxes', windows: meta.boxes, area: meta.area } : undefined);
      // La marca de maximizada se vuelve a poner con la acción de siempre, así
      // que «Restaurar» tiene su caja de vuelta.
      if (meta.rackContent !== null) setRackContent(meta.rackContent);
      for (const id of meta.maximized) maximizeWindow(id, area);
      // Las abiertas ya las marcó el layout; las cerradas con sitio elegido
      // vuelven a salir donde estaban, no recolocadas.
      // En un escritorio de otro tamaño, las que se ajustan a su contenido se
      // colocan de nuevo al abrirlas: estiradas en proporción saldrían medio vacías.
      const sameDesk = meta.area !== null && Math.abs(meta.area.w - area.w) < 24 && Math.abs(meta.area.h - area.h) < 24;
      for (const id of meta.placed ?? []) {
        const follows = meta.fitted.includes(id);
        if (sameDesk || !follows) markPlaced(id);
        if (follows) markFollowsContent(id);
      }
      syncReflowKey();
      restored = true;
    }
    setWorkspaceMemory(true);
  }
  // Sin memoria (o sin nada guardado) no se dejan las cajas de fábrica
  // solapadas: el arranque se coloca según el espacio que hay de verdad.
  if (!restored) applyStartupLayout();
  if (settings) restoreDetached(settings);
  return restored;
}

/** Enciende o apaga la memoria del escritorio (y se acuerda de la decisión). */
export function setWorkspaceMemory(on: boolean, persist = false): void {
  if (persist) void window.orbit?.settings.set({ [REMEMBER_KEY]: on });
  if (on === enabled) return;
  enabled = on;
  if (!on) {
    if (saveTimer !== null) clearTimeout(saveTimer);
    saveTimer = null;
    unsubscribe?.();
    unsubscribe = null;
    return;
  }
  // Lo que hay ahora cuenta como ya guardado: encender la memoria no puede
  // pisar el settings.json antes de que el usuario mueva nada.
  lastSaved = JSON.stringify(captureWorkspaceMemory());
  lastSeen = lastSaved;
  lastWindows = null;
  lastPanels = '';
  unsubscribe = useUiStore.subscribe(onStoreChange);
}

/** ¿Está recordando la disposición? (para el interruptor de Ajustes) */
export function workspaceMemoryOn(): boolean {
  return enabled;
}

/** Olvida la disposición guardada (el próximo arranque sale de fábrica). */
export function forgetWorkspace(): void {
  // El guardado en vuelo también se olvida: sin esto, mover una ventana y
  // pulsar «Olvidar» dentro de los 700 ms del debounce volvía a escribir el
  // layout recién olvidado, sin ningún aviso.
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  lastSaved = '';
  lastSeen = '';
  // El próximo cambio real tiene que volver a programar un guardado.
  lastWindows = null;
  lastPanels = '';
  void window.orbit?.settings.set({ [SETTINGS_KEY]: null });
}
