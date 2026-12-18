/**
 * Avisos de la app como una COLA, no como un hueco.
 *
 * Antes cada fuente (archivo, consolidar, export, autosave…) escribía su
 * `notice` en su propio store con su propio temporizador, y `App.tsx` elegía
 * UNO con una cadena de `??` de prioridad fija: un aviso tapaba a otro, un
 * error de micro no se veía mientras quedara un cartel anterior, y ninguno
 * ofrecía «Deshacer». Esto es la sustitución: una lista de toasts con tipo,
 * caducidad, clave de deduplicación y sus acciones (ninguna, una o varias:
 * «Cuadrado a 140 BPM y Re menor · Deshacer · No cuadrar más» es UN aviso).
 *
 * Reglas (las prueba `test/toasts.test.ts` sobre las funciones puras):
 *   · Un error no caduca solo (es `sticky`) y siempre gana el hueco a un info
 *     posterior: la pila visible se ordena por gravedad y luego por reciente.
 *   · Se ven como mucho `MAX_VISIBLE`; el resto espera en la cola y sube cuando
 *     se cierra o caduca uno de arriba.
 *   · La misma `dedupeKey` ACTUALIZA el toast que ya estaba (texto, tipo,
 *     acciones y reloj) en vez de apilar otro igual: un «Guardado» por Ctrl+S
 *     repetido no llena la pantalla.
 *
 * La parte pura (`pushToast`, `dismissToast`, `expireToasts`, `visibleToasts`)
 * no conoce relojes ni React. El store de zustand y los `setTimeout` viven
 * abajo, en `toast()` / `dismissToast()`, y `shell/ToastHost.tsx` solo pinta.
 *
 * Deshacer: `toastWithUndo()` recibe un `UndoTarget` en vez de importar el
 * store del proyecto (eso arrastraría el motor a un módulo que se prueba en
 * Node). `lastLocalUndo(store)` construye ese objetivo sobre el `ProjectStore`
 * — el bus de comandos de `core` — y solo deshace si la última entrada local
 * del historial sigue siendo la del aviso; si el usuario ya hizo otra cosa,
 * el botón no deshace algo distinto de lo que dice.
 */

import { create } from 'zustand';
import { tr, type HistoryEntry } from '@orbit/core';

export type ToastKind = 'info' | 'success' | 'warning' | 'error';

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface Toast {
  id: number;
  kind: ToastKind;
  text: string;
  /** Botones del aviso, en el orden en que se pintan. Vacío = solo texto. */
  actions: ToastAction[];
  /** No caduca solo: hay que cerrarlo (o lo cierra su fuente). */
  sticky: boolean;
  ttlMs: number;
  dedupeKey: string | null;
  /** Momento (ms) de la última publicación o actualización. */
  at: number;
  /** Orden de llegada: desempata a igual gravedad (el más nuevo, arriba). */
  seq: number;
}

export interface ToastInput {
  text: string;
  kind?: ToastKind;
  /** Una sola acción (la forma corta de `actions: [x]`). Va primera. */
  action?: ToastAction | null;
  /** Varias acciones en el mismo aviso; se suman detrás de `action`. */
  actions?: readonly ToastAction[];
  sticky?: boolean;
  ttlMs?: number;
  dedupeKey?: string | null;
}

/** Cuántos toasts se ven a la vez. El resto espera su turno. */
export const MAX_VISIBLE = 3;

/** Gravedad: decide quién se queda con el hueco cuando hay más de tres. */
export const TOAST_PRIORITY: Record<ToastKind, number> = {
  error: 3,
  warning: 2,
  success: 1,
  info: 0,
};

/** Vida por defecto. Los errores son `sticky` salvo que se diga otra cosa. */
export const DEFAULT_TTL_MS: Record<ToastKind, number> = {
  info: 4000,
  success: 4000,
  warning: 7000,
  error: 0,
};

/** Un toast con acciones vive más: da tiempo a leer y pulsar «Deshacer». */
export const ACTION_TTL_MS = 8000;

// ── Reductor puro ────────────────────────────────────────────────────────────

/**
 * Publica (o actualiza, si comparte `dedupeKey`) un toast. Devuelve la lista
 * nueva y el id efectivo (el del existente cuando se deduplica).
 */
export function pushToast(
  list: readonly Toast[],
  input: ToastInput,
  now: number,
  id: number,
  seq: number,
): { list: Toast[]; id: number } {
  const kind = input.kind ?? 'info';
  const actions = [...(input.action ? [input.action] : []), ...(input.actions ?? [])];
  const sticky = input.sticky ?? kind === 'error';
  const ttlMs = input.ttlMs ?? (actions.length > 0 ? Math.max(ACTION_TTL_MS, DEFAULT_TTL_MS[kind]) : DEFAULT_TTL_MS[kind]);
  const dedupeKey = input.dedupeKey ?? null;
  if (dedupeKey !== null) {
    const at = list.findIndex((t) => t.dedupeKey === dedupeKey);
    if (at >= 0) {
      const prev = list[at]!;
      const next: Toast = { ...prev, kind, text: input.text, actions, sticky, ttlMs, at: now, seq };
      return { list: list.map((t, i) => (i === at ? next : t)), id: prev.id };
    }
  }
  const toast: Toast = { id, kind, text: input.text, actions, sticky, ttlMs, dedupeKey, at: now, seq };
  return { list: [...list, toast], id };
}

/** Quita un toast por id (cerrar, o su fuente lo retira). */
export function dismissToastIn(list: readonly Toast[], id: number): Toast[] {
  return list.filter((t) => t.id !== id);
}

/** Quita los que ya cumplieron su vida. Los `sticky` no caducan nunca. */
export function expireToasts(list: readonly Toast[], now: number): Toast[] {
  return list.filter((t) => t.sticky || t.ttlMs <= 0 || now < t.at + t.ttlMs);
}

/**
 * Los que se pintan: por gravedad (error arriba) y, a igual gravedad, el más
 * reciente primero. Un error nunca queda en la cola por un info posterior.
 */
export function visibleToasts(list: readonly Toast[], max = MAX_VISIBLE): Toast[] {
  return [...list]
    .sort((a, b) => TOAST_PRIORITY[b.kind] - TOAST_PRIORITY[a.kind] || b.seq - a.seq)
    .slice(0, Math.max(0, max));
}

// ── Store + relojes ──────────────────────────────────────────────────────────

export const useToasts = create<{ toasts: Toast[] }>(() => ({ toasts: [] }));

let nextId = 0;
let nextSeq = 0;
const timers = new Map<number, ReturnType<typeof setTimeout>>();

function schedule(toast: Toast): void {
  const prev = timers.get(toast.id);
  if (prev) clearTimeout(prev);
  timers.delete(toast.id);
  if (toast.sticky || toast.ttlMs <= 0) return;
  timers.set(
    toast.id,
    setTimeout(() => {
      timers.delete(toast.id);
      useToasts.setState((s) => ({ toasts: expireToasts(s.toasts, Date.now()) }));
    }, toast.ttlMs),
  );
}

/** Publica un aviso. Devuelve su id (para cerrarlo desde la fuente). */
export function toast(input: ToastInput): number {
  const { list, id } = pushToast(useToasts.getState().toasts, input, Date.now(), ++nextId, ++nextSeq);
  useToasts.setState({ toasts: list });
  const published = list.find((t) => t.id === id);
  if (published) schedule(published);
  return id;
}

/** Cierra un aviso (botón ×, o la fuente que lo dio por resuelto). */
export function dismissToast(id: number): void {
  const timer = timers.get(id);
  if (timer) clearTimeout(timer);
  timers.delete(id);
  useToasts.setState((s) => ({ toasts: dismissToastIn(s.toasts, id) }));
}

/** Cierra el aviso que lleva esa clave, si sigue publicado. */
export function dismissToastByKey(dedupeKey: string): void {
  const found = useToasts.getState().toasts.find((t) => t.dedupeKey === dedupeKey);
  if (found) dismissToast(found.id);
}

/** Pulsa una acción de un toast (la primera, si no se dice): la ejecuta y lo cierra. */
export function runToastAction(id: number, index = 0): void {
  const found = useToasts.getState().toasts.find((t) => t.id === id);
  const action = found?.actions[index];
  if (!action) return;
  dismissToast(id);
  action.run();
}

// ── Deshacer ─────────────────────────────────────────────────────────────────

/** Lo que un toast «Hecho · Deshacer» necesita saber del historial. */
export interface UndoTarget {
  /** ¿Sigue siendo lo último que hizo el usuario? */
  canUndo: () => boolean;
  undo: () => void;
}

/** Lo mínimo del `ProjectStore` de core que hace falta (el bus de comandos). */
export interface UndoableStore {
  readonly history: readonly HistoryEntry[];
  undo: (origin?: string) => boolean;
}

/**
 * Objetivo de deshacer para la última entrada LOCAL del historial, tomada
 * ahora (justo después del `dispatch`). `null` si no hay nada que deshacer.
 */
export function lastLocalUndo(store: UndoableStore): UndoTarget | null {
  const lastLocalId = (): string | null => {
    const h = store.history;
    for (let i = h.length - 1; i >= 0; i--) if (h[i]!.origin === 'local') return h[i]!.id;
    return null;
  };
  const id = lastLocalId();
  if (id === null) return null;
  return {
    canUndo: () => lastLocalId() === id,
    undo: () => {
      store.undo('local');
    },
  };
}

/**
 * El botón «Deshacer» de un aviso. Si entre medias el usuario hizo otra cosa,
 * no deshace esa otra cosa: avisa y deja el historial (Ctrl+Z, panel) a mano.
 */
export function undoAction(target: UndoTarget): ToastAction {
  return {
    label: tr('Deshacer', 'Undo'),
    run: () => {
      if (target.canUndo()) target.undo();
      else {
        toast({
          text: tr('Ya hiciste otros cambios después: usa el historial para volver atrás.', 'You made other changes since then: use the history to go back.'),
          kind: 'warning',
        });
      }
    },
  };
}

/**
 * «Hecho · Deshacer», y detrás las acciones de más que quiera el aviso (p. ej.
 * «No cuadrar más»). Sin historial local no hay «Deshacer», pero las demás sí.
 */
export function toastWithUndo(
  text: string,
  target: UndoTarget | null,
  dedupeKey?: string,
  more: readonly ToastAction[] = [],
): number {
  return toast({
    text,
    kind: 'success',
    dedupeKey: dedupeKey ?? null,
    actions: [...(target ? [undoAction(target)] : []), ...more],
  });
}

// ── Avisos agrupados ─────────────────────────────────────────────────────────

/**
 * Avisos del MISMO tipo seguidos se funden en uno (crítico C-20): añadir
 * cuatro samples con doble clic dejaba cuatro avisos apilados, cada uno con su
 * «Deshacer» y su «Llevar a la Playlist», más «Hay 1 aviso más en espera».
 * Ahora sale «4 sonidos añadidos al rack · Deshacer», y ese Deshacer quita los
 * cuatro.
 */
export interface GroupedToastInput {
  /** Avisos seguidos con la misma clave (mientras el anterior siga a la vista) se funden. */
  groupKey: string;
  /** Texto del aviso suelto. */
  text: string;
  /** Texto del grupo, con `count` ≥ 2. */
  groupText: (count: number) => string;
  /** Deshacer de ESTE paso (null = sin historial local). */
  undo: UndoTarget | null;
  /** Acciones que solo tienen sentido con uno (se quitan al agrupar). */
  more?: readonly ToastAction[];
  kind?: ToastKind;
}

/** Lo acumulado de un grupo vivo. */
export interface ToastGroup {
  count: number;
  undos: UndoTarget[];
}

/**
 * Deshacer de varios pasos seguidos: del más nuevo al más viejo, y solo
 * mientras cada uno siga siendo lo último (si el usuario hizo otra cosa
 * después, `canUndo` es falso y el botón avisa en vez de deshacer otra cosa).
 */
export function combineUndo(targets: readonly UndoTarget[]): UndoTarget | null {
  if (targets.length === 0) return null;
  if (targets.length === 1) return targets[0]!;
  return {
    canUndo: () => targets[targets.length - 1]!.canUndo(),
    undo: () => {
      for (let i = targets.length - 1; i >= 0; i--) {
        const t = targets[i]!;
        if (!t.canUndo()) break;
        t.undo();
      }
    },
  };
}

/**
 * Parte pura: dado el grupo vivo (o null) y el aviso nuevo, el grupo que queda
 * y el `ToastInput` que hay que publicar (con la misma `dedupeKey`, así
 * ACTUALIZA el aviso que ya estaba en vez de apilar otro).
 */
export function groupToast(prev: ToastGroup | null, input: GroupedToastInput): { group: ToastGroup; toast: ToastInput } {
  const undos = input.undo ? [...(prev?.undos ?? []), input.undo] : [...(prev?.undos ?? [])];
  const count = (prev?.count ?? 0) + 1;
  const undo = combineUndo(undos);
  const actions = [...(undo ? [undoAction(undo)] : []), ...(count === 1 ? input.more ?? [] : [])];
  return {
    group: { count, undos },
    toast: {
      text: count === 1 ? input.text : input.groupText(count),
      kind: input.kind ?? 'success',
      actions,
      dedupeKey: groupDedupeKey(input.groupKey),
    },
  };
}

function groupDedupeKey(groupKey: string): string {
  return `group:${groupKey}`;
}

const groups = new Map<string, ToastGroup>();

/**
 * Publica un aviso agrupable. Si el aviso anterior de la misma clave sigue a
 * la vista, se funde con él; si ya caducó o se cerró, empieza un grupo nuevo.
 */
export function toastGrouped(input: GroupedToastInput): number {
  const key = groupDedupeKey(input.groupKey);
  const alive = useToasts.getState().toasts.some((t) => t.dedupeKey === key);
  const { group, toast: next } = groupToast(alive ? groups.get(input.groupKey) ?? null : null, input);
  groups.set(input.groupKey, group);
  return toast(next);
}
