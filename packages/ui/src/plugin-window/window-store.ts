/**
 * Qué ventanas de efecto hay abiertas, en qué orden y dónde.
 *
 * Cada una va por el `id` de su efecto: moverlo de hueco o de pista no la cierra. No
 * es un `WindowId` de `state/ui.ts` porque de esas hay una por editor y de estas, una
 * por efecto. El sitio y el tamaño se recuerdan por efecto mientras dura la sesión y
 * por tipo de una vez para otra, en los ajustes de la app: no son del proyecto.
 * Cuál tapa a cuál lo lleva `state/ui.ts`, en la misma cuenta que los editores.
 *
 * Arriba, la aritmética, sin DOM; abajo, el almacén.
 */

import { create } from 'zustand';
import type { Id } from '@orbit/core';
import { useDetachedStore } from '../state/detached';
import { useUiStore, WINDOW_IDS, type UiState, type WindowId } from '../state/ui';
import { clampToView, type Point, type Size } from '../widgets/floating-place';

export type FxBox = Point & Size;

export interface FxWindow {
  id: Id;
  /** Tipo de efecto, o `plugin:<id>`: con qué clave se recuerda el sitio. */
  type: string;
  box: FxBox;
  /** Solo la cabecera y las perillas. */
  compact: boolean;
  /** La ventana de Windows en la que vive: la principal, o un editor sacado a la suya. */
  home: Document;
  /** Se abrió con el teclado: al cerrarla, el foco vuelve a su fila. */
  byKeyboard: boolean;
}

/** De la de más atrás a la del frente. */
export type FxWindows = readonly FxWindow[];

/** A la siguiente se cierra la que lleva más tiempo sin tocarse. */
export const MAX_FX_WINDOWS = 12;
export const MIN_FX: Size = { w: 380, h: 300 };
export const MAX_FX: Size = { w: 1000, h: 700 };
export const HEAD_H = 44;
export const FOOT_H = 96;
/** Lo que siempre queda libre por arriba y por abajo. */
const ROOM_Y = 80;
/** Entre la ventana y la lista de la que sale. */
const GAP = 8;
const CASCADE = 28;

// ── Orden ────────────────────────────────────────────────────────────────────

/** Al frente. La misma lista si ya lo estaba: nadie se repinta. */
export function raised(list: FxWindows, id: Id): FxWindows {
  const at = list.findIndex((w) => w.id === id);
  if (at < 0 || at === list.length - 1) return list;
  return [...list.slice(0, at), ...list.slice(at + 1), list[at]!];
}

export function withOpened(list: FxWindows, win: FxWindow): FxWindows {
  return [...list.filter((w) => w.id !== win.id), win].slice(-MAX_FX_WINDOWS);
}

export function without(list: FxWindows, id: Id): FxWindows {
  return list.some((w) => w.id === id) ? list.filter((w) => w.id !== id) : list;
}

export function changed(list: FxWindows, id: Id, patch: Partial<FxWindow>): FxWindows {
  return list.map((w) => (w.id === id ? { ...w, ...patch } : w));
}

// ── Tamaño y sitio ───────────────────────────────────────────────────────────

/** Un tamaño que cabe: entre sus topes, y nunca más alto que el escritorio menos un margen. */
export function fitSize(size: Size, room: Size): Size {
  const fit = (v: number, min: number, max: number) => Math.round(Math.max(Math.min(min, max), Math.min(v, max)));
  return {
    w: fit(size.w, MIN_FX.w, Math.min(MAX_FX.w, room.w - 2 * GAP)),
    h: fit(size.h, MIN_FX.h, Math.min(MAX_FX.h, Math.max(HEAD_H + FOOT_H, room.h - ROOM_Y))),
  };
}

/** Dónde se pinta: entera dentro del escritorio, aunque este haya encogido. No se guarda. */
export function shownBox(win: Pick<FxWindow, 'box' | 'compact'>, room: Size): FxBox {
  const size = fitSize(win.box, room);
  const h = win.compact ? HEAD_H + FOOT_H : size.h;
  return { ...clampToView(win.box, { w: size.w, h }, room), w: size.w, h };
}

interface Edges {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const near = (a: Point, b: Point): boolean => Math.abs(a.x - b.x) < CASCADE / 2 && Math.abs(a.y - b.y) < CASCADE / 2;

/** Corrida hacia abajo hasta no caer justo encima de otra. */
export function cascaded(at: Point, size: Size, room: Size, taken: readonly Point[]): Point {
  let spot = clampToView(at, size, room);
  for (let i = 0; i < MAX_FX_WINDOWS && taken.some((t) => near(t, spot)); i++) {
    const next = clampToView({ x: spot.x + CASCADE, y: spot.y + CASCADE }, size, room);
    // Contra la esquina ya no avanza: a empezar otra fila desde arriba.
    spot = near(next, spot) ? clampToView({ x: spot.x - 5 * CASCADE, y: 0 }, size, room) : next;
  }
  return spot;
}

/** La primera vez: al lado de la lista de la que sale, sin taparla si cabe en algún lado. */
export function firstSpot(list: Edges | null, size: Size, room: Size): Point {
  if (!list) return { x: (room.w - size.w) / 2, y: (room.h - size.h) / 2 };
  const y = Math.min(list.top, room.h - size.h - GAP);
  if (list.left - GAP - size.w >= 0) return { x: list.left - GAP - size.w, y };
  if (list.right + GAP + size.w <= room.w) return { x: list.right + GAP, y };
  if (list.top - GAP - size.h >= 0) return { x: list.left, y: list.top - GAP - size.h };
  return { x: list.left, y: list.bottom + GAP };
}

// ── Lo que se recuerda ───────────────────────────────────────────────────────

export type FxMemory = Readonly<Record<string, FxBox & { compact: boolean }>>;
export const FX_WINDOWS_KEY = 'fxWindows';
const MAX_REMEMBERED = 60;

/** Lo que se puede creer de los ajustes; lo raro se tira. */
export function parseFxMemory(raw: unknown): FxMemory {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, FxBox & { compact: boolean }> = Object.create(null);
  for (const [type, value] of Object.entries(raw).slice(-MAX_REMEMBERED)) {
    const v = value as Record<string, unknown> | null;
    const n = [v?.x, v?.y, v?.w, v?.h];
    if (!n.every((x): x is number => typeof x === 'number' && Number.isFinite(x))) continue;
    out[type] = { x: n[0]!, y: n[1]!, w: n[2]!, h: n[3]!, compact: v?.compact === true };
  }
  return out;
}

// ── El almacén ───────────────────────────────────────────────────────────────

export const useFxWindows = create<{ open: FxWindows }>(() => ({ open: [] }));

let byType: FxMemory = {};
const byEffect = new Map<Id, FxBox & { compact: boolean }>();
let saving: ReturnType<typeof setTimeout> | null = null;

const update = (change: (list: FxWindows) => FxWindows): void => {
  const was = useFxWindows.getState().open;
  const open = change(was);
  if (open === was) return;
  useFxWindows.setState({ open });
  if (open.length < was.length || open.some((w) => !was.some((o) => o.id === w.id))) useUiStore.getState().keepFxZ(open.map((w) => w.id));
};

export async function loadFxMemory(): Promise<void> {
  const settings = await window.orbit?.settings.get().catch(() => undefined);
  // Lo movido mientras se leía manda sobre lo leído.
  if (settings) byType = { ...parseFxMemory(settings[FX_WINDOWS_KEY]), ...byType };
}

function remember({ id, type, box, compact }: FxWindow): void {
  const kept = { ...box, compact };
  byEffect.set(id, kept);
  const { [type]: _old, ...rest } = byType;
  byType = { ...rest, [type]: kept };
  if (saving) clearTimeout(saving);
  saving = setTimeout(() => {
    saving = null;
    void window.orbit?.settings.set({ [FX_WINDOWS_KEY]: byType }).catch(() => undefined);
  }, 400);
}

export interface OpenRequest {
  id: Id;
  type: string;
  size: Size;
  home: Document;
  room: Size;
  /** La lista de la que sale, en coordenadas del escritorio. */
  list: Edges | null;
  byKeyboard: boolean;
}

export function openFx({ id, type, size, home, room, list, byKeyboard }: OpenRequest): void {
  const { open } = useFxWindows.getState();
  const known = byEffect.get(id) ?? byType[type];
  const want = fitSize(known ?? size, room);
  const taken = open.filter((w) => w.id !== id && w.home === home).map((w) => shownBox(w, room));
  const spot = cascaded(known ?? firstSpot(list, want, room), want, room, taken);
  update((l) => withOpened(l, { id, type, box: { ...spot, ...want }, compact: known?.compact ?? false, home, byKeyboard }));
  raiseFx(id);
}

export function raiseFx(id: Id): void {
  update((l) => raised(l, id));
  if (useFxWindows.getState().open.some((w) => w.id === id)) useUiStore.getState().raiseFxZ(id);
}
export const closeFx = (id: Id): void => update((l) => without(l, id));
export const closeAllFx = (): void => {
  byEffect.clear();
  update((l) => (l.length ? [] : l));
};

/** Mover o cambiar de tamaño. Se recuerda al soltar (`keepFx`). */
export const boxFx = (id: Id, box: FxBox): void => update((l) => changed(l, id, { box }));

export function compactFx(id: Id, compact: boolean): void {
  update((l) => changed(l, id, { compact }));
  keepFx(id);
}

export function keepFx(id: Id): void {
  const win = useFxWindows.getState().open.find((w) => w.id === id);
  if (win) remember(win);
}

/** El editor suelto donde vivían se cierra: siguen abiertas, en la principal. */
export const rehomeFx = (from: Document): void =>
  update((l) => (l.some((w) => w.home === from) ? l.map((w) => (w.home === from ? { ...w, home: document } : w)) : l));

// ── Delante de todas ─────────────────────────────────────────────────────────

/** La de efecto que está delante de todo en la ventana principal, editores incluidos; null si delante hay un editor. */
export function frontFx(open: FxWindows, fxZ: Readonly<Record<Id, number>>, editors: readonly { open: boolean; z: number }[]): Id | null {
  const top = open.filter((w) => w.home === document).at(-1);
  if (!top) return null;
  return editors.some((w) => w.open && w.z > (fxZ[top.id] ?? 0)) ? null : top.id;
}

/** Los editores que viven en la ventana principal. */
const editorsHere = (windows: UiState['windows'], detached: Partial<Record<WindowId, boolean>>) =>
  WINDOW_IDS.filter((id) => !detached[id]).map((id) => windows[id]);

export function useFrontFx(): Id | null {
  const open = useFxWindows((s) => s.open);
  const detached = useDetachedStore((s) => s.detached);
  return useUiStore((s) => frontFx(open, s.fxZ, editorsHere(s.windows, detached)));
}

/** ¿Es la que se ve entera? La de un editor suelto solo compite con las de su misma ventana. */
export function isFrontFx({ id, home }: FxWindow): boolean {
  const { open } = useFxWindows.getState();
  if (home !== document) return open.filter((w) => w.home === home).at(-1)?.id === id;
  const { fxZ, windows } = useUiStore.getState();
  return frontFx(open, fxZ, editorsHere(windows, useDetachedStore.getState().detached)) === id;
}
