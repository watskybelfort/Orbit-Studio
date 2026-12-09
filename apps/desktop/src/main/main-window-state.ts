/**
 * Geometría de la ventana PRINCIPAL entre sesiones: tamaño, sitio, maximizada,
 * pantalla completa y monitor.
 *
 * Hasta la v3.18 la principal se construía siempre a 1440×900 en mitad del
 * primario y sin maximizar: en un monitor 2K/4K/ultrawide al 100 % salía
 * «súper pequeñita» y el maximizado se perdía en cada arranque. Aquí vive la
 * regla, sin Electron delante (hermano de `window-bounds.ts`), para poder
 * probarla con monitores de mentira:
 *
 * - Se guardan SIEMPRE los bounds normales (`getNormalBounds()`), nunca los de
 *   una ventana maximizada: al desmaximizar tiene que volver al tamaño que el
 *   usuario eligió, no al del monitor.
 * - El monitor se recuerda por id y por el origen de su área útil, para
 *   seguirlo aunque Windows le cambie las coordenadas.
 * - Si ese monitor ya no está, la ventana se RESCATA (recortada y centrada en
 *   el primario) conservando el maximizado; no se renuncia como con las hijas.
 * - Primer arranque (nada guardado): maximizada en el primario, como abre un
 *   DAW, con unos bounds normales del 80 % centrados para cuando se restaure.
 */

import {
  displayRefOf,
  fitInto,
  followDisplay,
  isReachable,
  parseBounds,
  parseDisplayRef,
  rescueBounds,
  type Area,
  type Bounds,
  type DisplayInfo,
  type DisplayRef,
  type Size,
} from './window-bounds';

/** Clave de settings.json. Solo la escribe el main (está en SETTINGS_LOCKED). */
export const MAIN_WINDOW_KEY = 'mainWindow';

/** Mínimos de la ventana principal (los mismos que pide el BrowserWindow). */
export const MAIN_MIN: Size = { width: 960, height: 600 };

/** Tamaño de reserva cuando no hay ni un monitor que medir. */
const FALLBACK: Size = { width: 1440, height: 900 };

/** Fracción del área para los bounds normales del primer arranque. */
const FIRST_RUN_FRACTION = 0.8;

export interface MainWindowState {
  /** Bounds NORMALES, en DIP (los de volver al desmaximizar). */
  bounds: Bounds;
  maximized: boolean;
  fullScreen: boolean;
  /** Monitor donde estaba, con el origen de su área útil (o null). */
  display: DisplayRef | null;
  /** Escala de ese monitor al guardar (para notar un cambio de DPI). */
  scaleFactor: number | null;
}

/** Lo que el main aplica al construir y al mostrar la ventana. */
export interface InitialWindow {
  bounds: Bounds;
  maximize: boolean;
  fullScreen: boolean;
}

/** Foto del estado vivo de la ventana, tal como lo da Electron. */
export interface WindowSnapshot {
  normalBounds: Bounds;
  isMaximized: boolean;
  isMinimized: boolean;
  isFullScreen: boolean;
  display: DisplayInfo | null;
}

/** Lee lo guardado en settings.json; null si no hay nada que valga. */
export function parseMainWindowState(raw: unknown): MainWindowState | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const bounds = parseBounds(o['bounds']);
  if (!bounds) return null;
  const scale = o['scaleFactor'];
  return {
    bounds,
    maximized: o['maximized'] === true,
    fullScreen: o['fullScreen'] === true,
    display: parseDisplayRef(o['display']),
    scaleFactor: typeof scale === 'number' && Number.isFinite(scale) && scale > 0 ? scale : null,
  };
}

function withMin(bounds: Bounds, min: Size): Bounds {
  return { ...bounds, width: Math.max(min.width, bounds.width), height: Math.max(min.height, bounds.height) };
}

/** Bounds del primer arranque: una fracción del área, centrada. */
function firstRunBounds(area: Area, min: Size): Bounds {
  const width = Math.min(area.width, Math.max(min.width, Math.round(area.width * FIRST_RUN_FRACTION)));
  const height = Math.min(area.height, Math.max(min.height, Math.round(area.height * FIRST_RUN_FRACTION)));
  return {
    x: area.x + Math.round((area.width - width) / 2),
    y: area.y + Math.round((area.height - height) / 2),
    width,
    height,
  };
}

function overlapArea(b: Bounds, a: Area): number {
  const w = Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x);
  const h = Math.min(b.y + b.height, a.y + a.height) - Math.max(b.y, a.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * Un cambio de DPI en el mismo monitor encoge su área en DIP (2560 px al 150 %
 * son 1707 DIP): una ventana guardada a escala 1 ya no cabe. Si al escalarla
 * por `antes/ahora` vuelve a caber, se escala (misma huella física); si no, se
 * deja y la recorta `fitInto`.
 */
function adaptToScale(bounds: Bounds, saved: number | null, now: number, area: Area, min: Size): Bounds {
  if (saved === null || saved === now) return bounds;
  if (bounds.width <= area.width && bounds.height <= area.height) return bounds;
  const k = saved / now;
  const scaled = {
    ...bounds,
    width: Math.max(min.width, Math.round(bounds.width * k)),
    height: Math.max(min.height, Math.round(bounds.height * k)),
  };
  return scaled.width <= area.width && scaled.height <= area.height ? scaled : bounds;
}

/**
 * Decide con qué geometría nace la ventana principal.
 *
 * Orden: su monitor (por id, siguiendo su origen) → cualquier monitor donde
 * se vea → rescate en su monitor si sigue estando, o en el primario. Una
 * maximizada cuyo sitio normal quedó en otro monitor se lleva a SU monitor:
 * Electron maximiza donde caen los bounds, y tiene que maximizar donde estaba.
 */
export function resolveInitialWindow(
  saved: MainWindowState | null,
  displays: readonly DisplayInfo[],
  primaryId: number | null,
  min: Size = MAIN_MIN,
): InitialWindow {
  const primary = displays.find((d) => d.id === primaryId) ?? displays[0];
  if (!primary) {
    return {
      bounds: saved ? withMin(saved.bounds, min) : { x: 0, y: 0, ...FALLBACK },
      maximize: saved ? saved.maximized : true,
      fullScreen: saved?.fullScreen ?? false,
    };
  }
  if (!saved) {
    return { bounds: firstRunBounds(primary.workArea, min), maximize: true, fullScreen: false };
  }
  const flags = { maximize: saved.maximized, fullScreen: saved.fullScreen };
  const bounds = withMin(saved.bounds, min);
  const own = saved.display ? displays.find((d) => d.id === saved.display!.displayId) : undefined;

  if (own && saved.display) {
    const moved = followDisplay(bounds, saved.display, own);
    if (isReachable(moved, [own.workArea])) {
      const scaled = adaptToScale(moved, saved.scaleFactor, own.scaleFactor, own.workArea, min);
      return { bounds: fitInto(scaled, own.workArea), ...flags };
    }
    if (saved.maximized || saved.fullScreen) {
      return { bounds: rescueBounds(bounds, own.workArea, min), ...flags };
    }
  }

  const areas = displays.map((d) => d.workArea);
  if (isReachable(bounds, areas)) {
    let best = displays[0]!;
    for (const d of displays) {
      if (overlapArea(bounds, d.workArea) > overlapArea(bounds, best.workArea)) best = d;
    }
    return { bounds: fitInto(bounds, best.workArea), ...flags };
  }

  return { bounds: rescueBounds(bounds, (own ?? primary).workArea, min), ...flags };
}

/**
 * Estado a guardar a partir de la foto de ahora.
 *
 * Minimizada no se apunta nada nuevo: en Windows `isMaximized()` da false
 * mientras está minimizada, y cerrar desde la barra de tareas perdería el
 * maximizado. En pantalla completa se conserva el maximizado de antes: es el
 * estado al que vuelve al salir de ella.
 */
export function captureWindowState(prev: MainWindowState | null, snap: WindowSnapshot): MainWindowState {
  if (snap.isMinimized && prev) return prev;
  const maximized = snap.isFullScreen ? (prev?.maximized ?? false) : snap.isMaximized && !snap.isMinimized;
  return {
    bounds: { ...snap.normalBounds },
    maximized,
    fullScreen: snap.isFullScreen,
    display: snap.display ? displayRefOf(snap.display) : (prev?.display ?? null),
    scaleFactor: snap.display ? snap.display.scaleFactor : (prev?.scaleFactor ?? null),
  };
}

/** ¿Hay algo que escribir? Evita tocar settings.json por un `move` sin cambio. */
export function sameState(a: MainWindowState | null, b: MainWindowState | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.bounds.x === b.bounds.x
    && a.bounds.y === b.bounds.y
    && a.bounds.width === b.bounds.width
    && a.bounds.height === b.bounds.height
    && a.maximized === b.maximized
    && a.fullScreen === b.fullScreen
    && a.scaleFactor === b.scaleFactor
    && (a.display?.displayId ?? null) === (b.display?.displayId ?? null)
    && (a.display?.originX ?? null) === (b.display?.originX ?? null)
    && (a.display?.originY ?? null) === (b.display?.originY ?? null)
  );
}

/** Contenido del área al quedar asentada (lo que tiene que medir el renderer). */
export interface SettledSize {
  width: number;
  height: number;
}

/**
 * Compuerta «la ventana ya tiene su geometría definitiva».
 *
 * El renderer no puede medir el escritorio interno hasta que el main haya
 * maximizado (o mostrado) la ventana: si mide antes, mide 1440×900 y restaura
 * las ventanas internas encogidas. La compuerta resuelve a todos los que
 * esperaban al asentarse, y a los que lleguen tarde, al momento.
 */
export interface SettledGate {
  settle(size: SettledSize | null): void;
  isSettled(): boolean;
  wait(): Promise<SettledSize | null>;
}

export function createSettledGate(): SettledGate {
  let settled = false;
  let value: SettledSize | null = null;
  const waiters: ((size: SettledSize | null) => void)[] = [];
  return {
    settle(size) {
      if (settled) return;
      settled = true;
      value = size;
      for (const resolve of waiters.splice(0)) resolve(value);
    },
    isSettled: () => settled,
    wait() {
      if (settled) return Promise.resolve(value);
      return new Promise((resolve) => waiters.push(resolve));
    },
  };
}
