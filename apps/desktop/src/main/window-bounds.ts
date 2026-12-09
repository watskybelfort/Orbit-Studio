/**
 * Sitio de las ventanas desacopladas (el mixer en el segundo monitor).
 *
 * Se guardan en settings.json y se vuelven a aplicar al reabrir el editor, así
 * que hay que defenderse de lo que puede haber cambiado entre medias: el
 * monitor donde vivía ya no está, la resolución bajó, o el JSON viene tocado a
 * mano. Restaurar a ciegas deja la ventana FUERA de todas las pantallas —
 * existe, se lleva el foco y no hay forma de agarrarla con el ratón.
 *
 * Aquí solo vive esa comprobación, sin Electron delante, para poder probarla.
 */

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Área útil de un monitor (el `workArea` de Electron: sin barra de tareas). */
export type Area = Bounds;

/** Mínimos de una ventana hija (los mismos que pide el main al crearla). */
export const MIN_CHILD_WIDTH = 320;
export const MIN_CHILD_HEIGHT = 220;

/** Trozo de ventana que tiene que verse para considerarla alcanzable. */
const MIN_VISIBLE_WIDTH = 140;
const MIN_VISIBLE_HEIGHT = 60;

/** Barra de título: si no cabe en la pantalla, la ventana no se puede mover. */
const TITLE_BAR = 32;

/** Margen de gracia hacia arriba (Windows deja la ventana un pelo fuera). */
const TOP_SLACK = 8;

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null;
}

/** Lee unos bounds de settings.json; null si no son cuatro números de verdad. */
export function parseBounds(value: unknown): Bounds | null {
  if (typeof value !== 'object' || value === null) return null;
  const o = value as Record<string, unknown>;
  const x = num(o['x']);
  const y = num(o['y']);
  const width = num(o['width']);
  const height = num(o['height']);
  if (x === null || y === null || width === null || height === null) return null;
  if (width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

function overlap(aStart: number, aSize: number, bStart: number, bSize: number): number {
  return Math.min(aStart + aSize, bStart + bSize) - Math.max(aStart, bStart);
}

/**
 * ¿La ventana se ve y se puede agarrar en alguno de los monitores? No basta
 * con tocar la pantalla: hace falta un trozo apreciable Y que la barra de
 * título entre entera, que es de donde tira el ratón.
 */
export function isReachable(bounds: Bounds, areas: readonly Area[]): boolean {
  return areas.some((area) => {
    const w = overlap(bounds.x, bounds.width, area.x, area.width);
    const h = overlap(bounds.y, bounds.height, area.y, area.height);
    if (w < MIN_VISIBLE_WIDTH || h < MIN_VISIBLE_HEIGHT) return false;
    return bounds.y >= area.y - TOP_SLACK && bounds.y + TITLE_BAR <= area.y + area.height;
  });
}

/**
 * Bounds guardados listos para aplicar: recortados a los mínimos de la ventana
 * y comprobados contra los monitores de AHORA. `null` = no sirven (que la
 * ventana salga donde el sistema quiera, que siempre es un sitio visible).
 * `min` son los de una hija salvo que se pidan otros (la principal: 960×600).
 */
export function usableBounds(
  value: unknown,
  areas: readonly Area[],
  min: Size = { width: MIN_CHILD_WIDTH, height: MIN_CHILD_HEIGHT },
): Bounds | null {
  const parsed = parseBounds(value);
  if (!parsed) return null;
  const bounds: Bounds = {
    x: parsed.x,
    y: parsed.y,
    width: Math.max(min.width, parsed.width),
    height: Math.max(min.height, parsed.height),
  };
  return isReachable(bounds, areas) ? bounds : null;
}

/** Ancho y alto sueltos (los mínimos de cada clase de ventana). */
export interface Size {
  width: number;
  height: number;
}

/**
 * Rescate en vez de renuncia: la misma ventana, con su tamaño recortado a una
 * fracción del área y centrada en ella. Para una hija, renunciar («que salga
 * donde quiera el sistema») vale; para la ventana principal no, porque
 * renunciar es volver a 1440×900 en mitad del primario y perder el tamaño que
 * el usuario eligió. Si el área es más pequeña que el mínimo, manda el área:
 * poder agarrar la ventana pesa más que su mínimo.
 */
export function rescueBounds(bounds: Bounds, area: Area, min: Size, maxFraction = 0.9): Bounds {
  const fit = (size: number, minimum: number, room: number): number => {
    const cap = Math.max(1, Math.floor(room * maxFraction));
    return Math.min(room, Math.max(Math.min(minimum, room), Math.min(size, cap)));
  };
  const width = fit(bounds.width, min.width, area.width);
  const height = fit(bounds.height, min.height, area.height);
  return {
    x: area.x + Math.round((area.width - width) / 2),
    y: area.y + Math.round((area.height - height) / 2),
    width,
    height,
  };
}

/**
 * Mete una ventana que ya es alcanzable entera dentro del área si NO cabe:
 * encoge lo que sobra y la desplaza lo justo. Si ya cabe no la toca —una
 * ventana a caballo entre dos monitores puede ser a propósito—.
 */
export function fitInto(bounds: Bounds, area: Area): Bounds {
  if (bounds.width <= area.width && bounds.height <= area.height) return bounds;
  // Sin mínimo aquí: si el área es más chica que el mínimo de la ventana, lo
  // impone Electron (minWidth/minHeight) y lo que importa es que quepa.
  const width = Math.min(bounds.width, area.width);
  const height = Math.min(bounds.height, area.height);
  return {
    width,
    height,
    x: Math.max(area.x, Math.min(bounds.x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - height)),
  };
}

/** Un monitor de ahora, tal como lo cuenta `screen.getAllDisplays()`. */
export interface DisplayInfo {
  id: number;
  workArea: Area;
  scaleFactor: number;
}

/**
 * En qué monitor estaba una ventana al guardarla y dónde tenía el origen de su
 * área útil. Con eso se puede seguir al MONITOR aunque Windows le cambie las
 * coordenadas (otro orden de pantallas, otro DPI en la de al lado): la
 * posición se guarda relativa a ese origen.
 */
export interface DisplayRef {
  displayId: number;
  originX: number;
  originY: number;
}

/** Lee la referencia de monitor guardada junto a unos bounds (o null). */
export function parseDisplayRef(value: unknown): DisplayRef | null {
  if (typeof value !== 'object' || value === null) return null;
  const o = value as Record<string, unknown>;
  const displayId = num(o['displayId']);
  const originX = num(o['originX']);
  const originY = num(o['originY']);
  if (displayId === null || originX === null || originY === null) return null;
  return { displayId, originX, originY };
}

/** El área de ese monitor con su origen, lista para guardar junto a los bounds. */
export function displayRefOf(display: DisplayInfo): DisplayRef {
  return { displayId: display.id, originX: display.workArea.x, originY: display.workArea.y };
}

/** Traslada unos bounds guardados al origen ACTUAL de su monitor. */
export function followDisplay(bounds: Bounds, ref: DisplayRef, display: DisplayInfo): Bounds {
  return {
    ...bounds,
    x: bounds.x + (display.workArea.x - ref.originX),
    y: bounds.y + (display.workArea.y - ref.originY),
  };
}

/**
 * Sitio de una ventana desacoplada con preferencia por SU monitor: si sigue
 * conectado (aunque se haya movido en el mapa de pantallas), vuelve ahí; si
 * no, la regla de siempre contra todos los monitores (y `null` = renunciar).
 */
export function restoreChildBounds(value: unknown, displays: readonly DisplayInfo[]): Bounds | null {
  const parsed = usableBounds(value, displays.map((d) => d.workArea));
  const ref = parseDisplayRef(value);
  const raw = parseBounds(value);
  if (ref && raw) {
    const display = displays.find((d) => d.id === ref.displayId);
    if (display) {
      const moved = followDisplay(
        {
          ...raw,
          width: Math.max(MIN_CHILD_WIDTH, raw.width),
          height: Math.max(MIN_CHILD_HEIGHT, raw.height),
        },
        ref,
        display,
      );
      if (isReachable(moved, [display.workArea])) return moved;
    }
  }
  return parsed;
}

/**
 * Editor al que pertenece una ventana hija a partir de su `frameName`
 * (`window.open(url, 'orbit-mixer')` → `mixer`). Devuelve null para cualquier
 * otra cosa: el nombre acaba siendo una clave de settings.json y no puede
 * traer barras, puntos ni espacios.
 */
export function childWindowId(frameName: string): string | null {
  const rest = frameName.startsWith('orbit-') ? frameName.slice('orbit-'.length) : '';
  return /^[A-Za-z][A-Za-z0-9]*$/.test(rest) ? rest : null;
}
