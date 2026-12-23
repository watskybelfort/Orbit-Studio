/**
 * Confirmaciones PROPIAS, en lugar de `window.confirm`.
 *
 * El diálogo nativo sale con los botones en el idioma del sistema, fuera del
 * tema y del acrílico, y solo sabe decir Aceptar/Cancelar: para no perder
 * trabajo al abrir otro proyecto había que cancelar, guardar y repetir. Esto
 * es el mismo patrón que `name-dialog.ts`: un store de zustand mínimo, una
 * promesa para quien pregunta (`askConfirm`) y UN host que pinta
 * (`ConfirmDialogHost`, montado por `OverlayHosts`).
 *
 * **Gana la última petición**, como en `askName`: si llega otra con una
 * abierta, la anterior se resuelve con su acción de cancelar. Dos preguntas
 * a la vez aquí son un doble clic, no un flujo de dos pasos.
 *
 * Sin DOM y sin React: `test/confirm-dialog.test.ts` ejercita el store y el
 * flujo de descartar tal cual.
 */

import { tr } from '@orbit/core';
import { create } from 'zustand';

export type ConfirmTone = 'primary' | 'danger' | 'default';

export interface ConfirmAction {
  id: string;
  label: string;
  tone?: ConfirmTone;
}

export interface AskConfirmOptions {
  title: string;
  body: string;
  /** En orden de lectura; el host pinta la acción `primary` a la derecha. */
  actions: readonly ConfirmAction[];
  /** La acción que vale Esc, el clic en el velo o una petición posterior. */
  cancelId?: string;
}

export interface ConfirmRequest {
  id: number;
  title: string;
  body: string;
  actions: readonly ConfirmAction[];
  cancelId: string;
  resolve: (actionId: string) => void;
}

interface ConfirmDialogState {
  request: ConfirmRequest | null;
  open: (options: AskConfirmOptions) => Promise<string>;
  /** Elige una acción del diálogo vivo. `false` si no existe (no cierra). */
  choose: (actionId: string) => boolean;
  /** Cierra con la acción de cancelar. */
  cancel: () => void;
}

let nextRequestId = 0;

export const useConfirmDialogStore = create<ConfirmDialogState>((set, get) => ({
  request: null,

  open: (options) =>
    new Promise<string>((resolve) => {
      const previous = get().request;
      if (previous) previous.resolve(previous.cancelId);
      set({
        request: {
          id: ++nextRequestId,
          title: options.title,
          body: options.body,
          actions: options.actions,
          cancelId: options.cancelId ?? 'cancel',
          resolve,
        },
      });
    }),

  choose: (actionId) => {
    const request = get().request;
    if (!request) return false;
    if (actionId !== request.cancelId && !request.actions.some((a) => a.id === actionId)) return false;
    set({ request: null });
    request.resolve(actionId);
    return true;
  },

  cancel: () => {
    const request = get().request;
    if (!request) return;
    set({ request: null });
    request.resolve(request.cancelId);
  },
}));

/** El botón que no pierde nada: el principal y, si la pregunta solo ofrece borrar, cancelar. */
export function safeAction({ actions, cancelId }: Pick<ConfirmRequest, 'actions' | 'cancelId'>): string {
  return actions.find((a) => a.tone === 'primary')?.id ?? cancelId;
}

/** Los botones de arriba abajo: el seguro, el que pierde algo y, al final, dejarlo estar. */
export function safestFirst(request: Pick<ConfirmRequest, 'actions' | 'cancelId'>): ConfirmAction[] {
  const safe = safeAction(request);
  const rank = (a: ConfirmAction): number => (a.id === safe ? 0 : a.id === request.cancelId ? 2 : 1);
  return [...request.actions].sort((a, b) => rank(a) - rank(b));
}

/** Pregunta y resuelve con el id de la acción elegida. */
export function askConfirm(options: AskConfirmOptions): Promise<string> {
  return useConfirmDialogStore.getState().open(options);
}

/** Sí/No de una sola acción: resuelve `true` solo con la acción de confirmar. */
export async function askYesNo(options: {
  title: string;
  body: string;
  confirmLabel: string;
  tone?: ConfirmTone;
}): Promise<boolean> {
  const choice = await askConfirm({
    title: options.title,
    body: options.body,
    actions: [
      { id: 'cancel', label: tr('Cancelar', 'Cancel') },
      { id: 'ok', label: options.confirmLabel, tone: options.tone ?? 'primary' },
    ],
  });
  return choice === 'ok';
}

// ── Descartar cambios: Guardar / No guardar / Cancelar ───────────────────────

export type DiscardChoice = 'save' | 'discard' | 'cancel';

export const DISCARD_ACTIONS: readonly ConfirmAction[] = [
  { id: 'cancel', label: tr('Cancelar', 'Cancel') },
  { id: 'discard', label: tr('No guardar', "Don't save"), tone: 'danger' },
  { id: 'save', label: tr('Guardar y continuar', 'Save and continue'), tone: 'primary' },
];

export function discardQuestion(what: string): AskConfirmOptions {
  return {
    title: tr('El proyecto tiene cambios sin guardar', 'The project has unsaved changes'),
    body: tr(`${what}: lo que no hayas guardado se perderá. ¿Quieres guardarlo antes?`, `${what}: anything you haven't saved will be lost. Save it first?`),
    actions: DISCARD_ACTIONS,
    cancelId: 'cancel',
  };
}

export interface DiscardFlowDeps {
  isDirty: () => boolean;
  ask: (options: AskConfirmOptions) => Promise<string>;
  /** Guarda (puede abrir «Guardar como»). Que falle o se cancele no lanza. */
  save: () => Promise<void>;
}

/**
 * ¿Se puede seguir pisando el proyecto? Guardar y continuar solo sigue si el
 * guardado dejó el proyecto limpio — mismo criterio que `save-and-close.ts`:
 * cancelar el «Guardar como» o un error de disco NO pueden convertirse en un
 * descarte silencioso.
 */
export async function runDiscardFlow(what: string, deps: DiscardFlowDeps): Promise<boolean> {
  if (!deps.isDirty()) return true;
  const choice = await deps.ask(discardQuestion(what));
  if (choice === 'discard') return true;
  if (choice !== 'save') return false;
  try {
    await deps.save();
  } catch {
    return false;
  }
  return !deps.isDirty();
}
