/**
 * Acciones de escritorio sobre las ventanas internas: maximizar, acoplar a una
 * mitad y restaurar. Es la lógica que comparten el botón de la cabecera, el
 * doble clic, el gesto de arrastre y los atajos.
 *
 * Dos decisiones que explican la forma del módulo:
 *
 * 1. **Sin campos nuevos en `useUiStore`.** La caja de vuelta es efímera y vive
 *    en `window-restore`; el store sigue siendo la geometría visible y abierta.
 *    Así ningún guardado de settings ni serialización del proyecto se entera de
 *    que existió un «maximizado».
 * 2. **`workspaceArea` se importa de `layouts.ts`, y `layouts.ts` NO importa de
 *    aquí**: al aplicar un layout solo necesita limpiar el `Map`, y lo hace
 *    contra `window-restore`. El grafo queda layouts → window-restore y
 *    window-actions → layouts + window-restore, sin ciclo.
 *
 * Las ventanas desacopladas se ignoran: su tamaño lo manda la ventana nativa
 * del sistema (ver `DetachedWindow`), así que maximizar o acoplar «la interna»
 * cuando no está en el escritorio sería mover una caja que nadie ve.
 */

import { useDetachedStore } from './detached';
import { workspaceArea } from './layouts';
import { factoryWindowSize, useUiStore, type WindowId } from './ui';
import { windowMinimum } from './window-minimums';
import {
  isMarkedMaximized,
  isPlaced,
  markMaximized,
  markPlaced,
  peekWindowBox,
  rememberWindowBox,
  takeWindowBox,
  unmarkMaximized,
  unmarkPlaced,
} from './window-restore';
import {
  arrangementScaled,
  fitArrangementToWorkspace,
  fitWindowToWorkspace,
  isMaximizedBox,
  maximizeBox,
  openArrangementExtent,
  tileBox,
  type SnapZone,
  type WindowBox,
  type WorkspaceSize,
} from '../shell/window-bounds';
import { shownBox, useFxWindows } from '../plugin-window/window-store';
import { isWindowShownIn, windowKeyAction, type CoveringBox, type StackedWindow } from '../shell/window-visibility';
import { fitsContent, fittedBox, initialWindowSize, placeNewWindow, placesOnFirstOpen, type PlacedNeighbour } from '../shell/window-placement';

export { clearWindowRestore } from './window-restore';

function isDetached(id: WindowId): boolean {
  return useDetachedStore.getState().detached[id] === true;
}

/** Escribe x/y/w/h sin tocar `open` ni `z`, y sin repintar si no cambió nada. */
function setBox(id: WindowId, box: WindowBox): void {
  useUiStore.setState((s) => {
    const win = s.windows[id];
    if (!win) return s;
    if (win.x === box.x && win.y === box.y && win.w === box.w && win.h === box.h) return s;
    return { windows: { ...s.windows, [id]: { ...win, x: box.x, y: box.y, w: box.w, h: box.h } } };
  });
}

/**
 * Trae la ventana al frente, el mismo `focusWindow` que un clic en ella.
 *
 * Maximizar sin esto solo cambiaba la caja: una ventana flotante con más z (el
 * Mixer abierto encima de la Playlist) seguía pintada ENCIMA de la maximizada y
 * le tapaba las pistas. El clic en el botón ya enfocaba de rebote (el
 * `pointerdown` de la ventana), pero el atajo Win+Arriba, el acople arrastrando
 * a la franja superior con otra encima y la memoria de escritorio al arrancar
 * no pasan por ese clic. Acoplar a una mitad hace lo mismo: lo que acabas de
 * colocar es lo que quieres ver.
 */
function bringToFront(id: WindowId): void {
  useUiStore.getState().focusWindow(id);
}

/** La ventana abierta con mayor z, saltando las que viven fuera. */
export function activeWindowId(): WindowId | null {
  const ui = useUiStore.getState();
  let active: WindowId | null = null;
  let topZ = -Infinity;
  for (const [key, win] of Object.entries(ui.windows)) {
    const id = key as WindowId;
    if (!win.open || isDetached(id)) continue;
    if (win.z > topZ) {
      topZ = win.z;
      active = id;
    }
  }
  return active;
}

/** ¿Está maximizada AHORA contra el área de ahora? */
export function isWindowMaximized(
  id: WindowId,
  area: WorkspaceSize = workspaceArea(),
): boolean {
  const win = useUiStore.getState().windows[id];
  return Boolean(win?.open) && !isDetached(id) && isMaximizedBox(win, area);
}

/**
 * Maximiza guardando la caja desde la que se vuelve. Devuelve `false` si la
 * ventana no está abierta/en el escritorio o si ya estaba maximizada (evita
 * pisar la caja de vuelta con la maximizada, que dejaría el restaurar sin
 * efecto visible).
 */
export function maximizeWindow(
  id: WindowId,
  area: WorkspaceSize = workspaceArea(),
  minimum: WorkspaceSize = windowMinimum(id),
): boolean {
  const win = useUiStore.getState().windows[id];
  if (!win?.open || isDetached(id)) return false;
  // Ya maximizada por el usuario: no se vuelve a apuntar la caja (sobrescribir
  // con la maximizada dejaría el restaurar sin efecto).
  if (isMarkedMaximized(id) || isMaximizedBox(win, area)) return false;
  rememberWindowBox(id, win);
  markMaximized(id);
  setBox(id, maximizeBox(area, minimum));
  bringToFront(id);
  return true;
}

/**
 * Vuelve a la caja recordada, recortada con `fitWindowToWorkspace` por si el
 * escritorio cambió de tamaño mientras la ventana estaba maximizada (o si la
 * caja venía de otro monitor). Sin caja recordada no hay nada que hacer:
 * `false` y la ventana se queda donde está.
 *
 * No exige «estar maximizada» a propósito: acoplar a una mitad también ofrece
 * volver a la caja flotante, igual que Win+Abajo en Windows. El caso de un
 * layout ya lo cubre `clearWindowRestore`.
 */
export function restoreWindow(
  id: WindowId,
  area: WorkspaceSize = workspaceArea(),
  minimum: WorkspaceSize = windowMinimum(id),
): boolean {
  const win = useUiStore.getState().windows[id];
  if (!win?.open || isDetached(id)) return false;
  const previous = takeWindowBox(id);
  unmarkMaximized(id);
  if (!previous) return false;
  setBox(id, fitWindowToWorkspace(previous, area, minimum));
  return true;
}

/**
 * Reafirma la caja maximizada contra el escritorio de AHORA, sin tocar la caja
 * de vuelta. La llama `InternalWindow` cuando cambia el área útil: abrir la
 * Biblioteca o arrastrar el asa de un panel no puede encoger un editor que el
 * usuario maximizó.
 */
export function refreshMaximizedWindow(
  id: WindowId,
  area: WorkspaceSize = workspaceArea(),
  minimum: WorkspaceSize = windowMinimum(id),
): boolean {
  if (!isMarkedMaximized(id)) return false;
  const win = useUiStore.getState().windows[id];
  if (!win?.open || isDetached(id)) return false;
  setBox(id, maximizeBox(area, minimum));
  return true;
}

/** Maximizar ⇄ restaurar, lo que hacen el botón y el doble clic. */
export function toggleMaximizeWindow(
  id: WindowId,
  area: WorkspaceSize = workspaceArea(),
  minimum: WorkspaceSize = windowMinimum(id),
): boolean {
  // Solo la marca decide: una ventana que «casualmente» ocupa el área (layout,
  // memoria de escritorio) no tiene caja de vuelta y no debe ofrecer restaurar.
  if (isMarkedMaximized(id)) return restoreWindow(id, area, minimum);
  return maximizeWindow(id, area, minimum);
}

/**
 * Acopla a una mitad (`left`/`right`) o maximiza (`top`, la franja superior).
 *
 * Si ya estaba maximizada no se pisa la caja de vuelta: venir de «maximizada» a
 * «media pantalla» y restaurar debe devolver la ventana flotante de antes de
 * maximizar, no la caja maximizada que acaba de ocupar el sitio.
 */
export function tileWindow(
  id: WindowId,
  side: SnapZone,
  area: WorkspaceSize = workspaceArea(),
  minimum: WorkspaceSize = windowMinimum(id),
): boolean {
  const win = useUiStore.getState().windows[id];
  if (!win?.open || isDetached(id)) return false;
  // La marca manda: si el área cambió y la caja quedó vieja, comparar solo la
  // geometría guardaría la caja maximizada como «flotante de vuelta».
  const wasMaximized = isMarkedMaximized(id) || isMaximizedBox(win, area);
  if (!wasMaximized && !peekWindowBox(id)) rememberWindowBox(id, win);
  // Media pantalla NO es maximizada; la franja superior sí, y por eso conserva
  // la marca que hace que el botón siga diciendo «restaurar» al cambiar el
  // área. Sin esto, acoplar arriba perdía la robustez de maximizar con botón.
  if (side === 'top') markMaximized(id);
  else unmarkMaximized(id);
  setBox(id, tileBox(area, side, minimum));
  bringToFront(id);
  return true;
}

/** Acopla la ventana activa (la de mayor z). Devuelve cuál, o null. */
export function tileActiveWindow(
  side: SnapZone,
  area: WorkspaceSize = workspaceArea(),
  minimum?: WorkspaceSize,
): WindowId | null {
  const id = activeWindowId();
  if (!id) return null;
  return tileWindow(id, side, area, minimum ?? windowMinimum(id)) ? id : null;
}

/** Devuelve la activa a su caja flotante. Devuelve cuál, o null. */
export function restoreActiveWindow(
  area: WorkspaceSize = workspaceArea(),
  minimum?: WorkspaceSize,
): WindowId | null {
  const id = activeWindowId();
  if (!id) return null;
  return restoreWindow(id, area, minimum ?? windowMinimum(id)) ? id : null;
}

// ── Abrir, traer al frente o cerrar (F5/F6/F7/F9 y el menú Ver) ─────────────

/** Las ventanas con lo que hace falta para saber cuál tapa a cuál. */
function stackedWindows(): Record<WindowId, StackedWindow> {
  const ui = useUiStore.getState();
  const detached = useDetachedStore.getState().detached;
  const out = {} as Record<WindowId, StackedWindow>;
  for (const [key, win] of Object.entries(ui.windows) as [WindowId, (typeof ui.windows)[WindowId]][]) {
    out[key] = { ...win, detached: detached[key] === true, minimum: windowMinimum(key) };
  }
  return out;
}

/** Las de efecto, que también tapan. */
function fxBoxes(area: WorkspaceSize): CoveringBox[] {
  const { fxZ } = useUiStore.getState();
  return useFxWindows.getState().open
    .filter((w) => w.home === document)
    .map((w) => ({ ...shownBox(w, area), z: fxZ[w.id] ?? 0 }));
}

/** ¿Se ve la ventana? Abierta y sin otra encima que la tape (ver `window-visibility`). */
export function isWindowShown(id: WindowId, area: WorkspaceSize = workspaceArea()): boolean {
  return useUiStore.getState().away !== 'all' && isWindowShownIn(id, stackedWindows(), area, fxBoxes(area));
}

/**
 * El atajo de una ventana (F6 = Channel Rack…) y su entrada del menú Ver.
 * Antes era un «abrir/cerrar» a secas: con el rack abierto debajo de la
 * Playlist, F6 lo CERRABA (C-17 del crítico). Ahora, si está tapado, lo trae
 * al frente; solo cierra lo que ya está a la vista.
 */
export function toggleWindowShown(id: WindowId, area: WorkspaceSize = workspaceArea()): void {
  const ui = useUiStore.getState();
  if (ui.away === 'all' && ui.windows[id].open) {
    ui.focusWindow(id); // está quitada de en medio (F12): se pide verla, no cerrarla
    return;
  }
  switch (windowKeyAction(id, stackedWindows(), area, fxBoxes(area))) {
    case 'open':
      ui.openWindow(id);
      break;
    case 'raise':
      ui.focusWindow(id);
      break;
    case 'close':
      ui.closeWindow(id);
      break;
  }
}

// ── Primera apertura: tamaño y sitio pensados para el escritorio (C-02) ──────

/**
 * Coloca una ventana que se acaba de abrir y que nadie había colocado: tamaño
 * proporcional al escritorio y el sitio que menos tapa a las demás (ver
 * `shell/window-placement.ts`). Queda marcada: la próxima vez vuelve donde
 * estaba, y si el usuario la mueve, donde la deje. Devuelve si la movió.
 */
export function placeOnFirstOpen(id: WindowId, area: WorkspaceSize = workspaceArea()): boolean {
  if (isPlaced(id) || !placesOnFirstOpen(id) || isDetached(id)) return false;
  const ui = useUiStore.getState();
  const win = ui.windows[id];
  if (!win?.open || area.w <= 0 || area.h <= 0) return false;
  markPlaced(id);
  const minimum = windowMinimum(id);
  const size = initialWindowSize(id, area, factoryWindowSize(id), minimum);
  const detached = useDetachedStore.getState().detached;
  const others: PlacedNeighbour[] = [];
  for (const [key, other] of Object.entries(ui.windows) as [WindowId, (typeof ui.windows)[WindowId]][]) {
    if (key === id || !other.open || detached[key]) continue;
    const shown = fitWindowToWorkspace(other, area, windowMinimum(key));
    others.push({ id: key, floating: placesOnFirstOpen(key) && key !== 'pianoRoll' && key !== 'mixer', ...shown });
  }
  setBox(id, placeNewWindow(id, size, area, others, minimum));
  if (fitsContent(id)) fitted.set(id, useUiStore.getState().windows[id].h);
  return true;
}

/** El alto que se le puso sola a cada una. */
const fitted = new Map<WindowId, number>();

/** ¿Sigue ajustándose a lo que lleva dentro? Hasta que alguien le cambia el alto. */
export function followsContent(id: WindowId): boolean {
  return fitted.get(id) === useUiStore.getState().windows[id]?.h && !isMarkedMaximized(id);
}

/** Vuelve a ajustarse sola, con el alto que tiene (al restaurar la sesión). */
export function markFollowsContent(id: WindowId): void {
  if (fitsContent(id)) fitted.set(id, useUiStore.getState().windows[id].h);
}

/** Las que siguen con el alto de su contenido. */
export const windowsFollowingContent = (): WindowId[] => [...fitted.keys()].filter(followsContent);

/**
 * El escritorio cambió de tamaño y las cajas ya van en proporción: a estas se les
 * devuelve la suya. Las abiertas, en su sitio, con el ancho de siempre (el alto lo pone
 * su contenido); las cerradas se colocan de nuevo al abrirlas.
 */
export function resizeFollowing(ids: readonly WindowId[], area: WorkspaceSize): void {
  for (const id of ids) {
    const win = useUiStore.getState().windows[id];
    if (isDetached(id) || isMarkedMaximized(id)) continue;
    if (!win.open) {
      unmarkPlaced(id);
      continue;
    }
    const { w } = initialWindowSize(id, area, factoryWindowSize(id), windowMinimum(id));
    const x = Math.max(0, Math.min(Math.round(win.x + (win.w - w) / 2), area.w - w));
    setBox(id, { x, y: win.y, w, h: win.h });
    markFollowsContent(id);
  }
}

/** La deja con el alto que pide su contenido (DIS-14). `needed`, con la cabecera y sin escala. */
export function fitWindowToContent(id: WindowId, needed: number, area: WorkspaceSize = workspaceArea()): void {
  const win = useUiStore.getState().windows[id];
  if (!win?.open || isDetached(id) || !(needed > 0) || area.w <= 0 || area.h <= 0) return;
  unmarkMaximized(id);
  const box = fittedBox(id, win, needed, area, factoryWindowSize(id), windowMinimum(id));
  fitted.set(id, box.h);
  setBox(id, box);
}

/**
 * Vigila las aperturas: cualquier camino que abra una ventana (atajo, menú,
 * paleta, doble clic en el rack, Claude) pasa por el store, así que la
 * colocación va aquí y no en cada llamada. La instala `WorkspaceArea`, que es
 * quien sabe que hay escritorio; zustand avisa dentro del mismo `setState`, así
 * que la caja nueva llega antes del primer pintado (no se ve el salto).
 */
export function watchFirstOpen(): () => void {
  return useUiStore.subscribe((state, previous) => {
    if (state.windows === previous.windows) return;
    for (const id of Object.keys(state.windows) as WindowId[]) {
      if (state.windows[id].open && !previous.windows[id]?.open) placeOnFirstOpen(id);
    }
  });
}

/**
 * Fija en el store las cajas que se están pintando cuando el arreglo va
 * escalado para caber (`fitArrangementToWorkspace`). Se llama al empezar a
 * mover o redimensionar una ventana con el escritorio encogido: si no, la
 * ventana arrastrada saldría de la escala (su caja nueva ya cabe) y las demás
 * no, y todo saltaría bajo el puntero. Desde ese gesto, el arreglo es el que
 * el usuario ve.
 */
export function settleArrangement(area: WorkspaceSize | null): void {
  if (!area) return;
  const ui = useUiStore.getState();
  const detached = useDetachedStore.getState().detached;
  const extent = openArrangementExtent(ui.windows, detached);
  if (!arrangementScaled(extent, area)) return;
  for (const [key, win] of Object.entries(ui.windows) as [WindowId, (typeof ui.windows)[WindowId]][]) {
    if (!win.open || detached[key]) continue;
    setBox(key, fitArrangementToWorkspace(win, extent, area, windowMinimum(key)));
  }
}
