/**
 * Traspaso del proyecto VIVO a través del recargo del cambio de idioma.
 *
 * Cambiar de idioma recarga la ventana (ver `locale.ts`: los catálogos se arman
 * al importar sus módulos). Hasta la v3.22 eso costaba el historial de deshacer
 * entero y, con cambios sin guardar, un «¿Guardar?» antes de poder cambiar
 * (crítico C-14: «el menú Editar pasó de "Deshacer «Componer…»" a un "Undo" sin
 * nada»). Ahora se hace una foto del proyecto y de su historial, se deja en
 * `sessionStorage` (sobrevive al recargo y muere con la ventana) y al volver se
 * reconstruye tal cual: mismo proyecto, mismos cambios sin guardar y el mismo
 * Ctrl+Z.
 *
 * ── Cómo se reconstruye el historial sin tocar `core` ───────────────────────
 *
 * El store no exporta sus pilas, pero sí deja leer el pasado (`store.history`)
 * y cada entrada lleva su comando y su inverso. Así que:
 *
 * 1. Sobre una COPIA del proyecto se aplican los inversos del más nuevo al más
 *    viejo: eso es el proyecto «antes de todo» (la base).
 * 2. Al volver, la base entra con `replaceProject` y los comandos se vuelven a
 *    despachar en orden por el bus de siempre (regla 1): cada uno vuelve a ser
 *    una entrada del historial, con su etiqueta.
 *
 * Antes de fiarse se comprueba aquí mismo que (base → comandos) da EXACTAMENTE
 * el proyecto actual —con el mismo `parseProject` que usará el recargo—. Si no
 * cuadra (entradas de varios orígenes que no conmutan, un inverso que ya no
 * aplica), el traspaso va sin historial y quien llama lo AVISA antes de
 * recargar: el proyecto se conserva igual.
 *
 * Lo que NO viaja: lo rehacible (el futuro del Ctrl+Y) y las ramas archivadas,
 * que el store no deja leer. Es lo que se pierde en el peor caso, y es mucho
 * menos que todo.
 *
 * Módulo puro (sin store ni DOM): lo prueba `test/locale-handoff.test.ts`.
 */

import {
  applyCommand,
  describeCommand,
  parseProject,
  serializeProject,
  type Command,
  type Project,
} from '@orbit/core';

/** Clave de `sessionStorage` del traspaso (un solo uso). */
export const LOCALE_HANDOFF_KEY = 'orbit.localeHandoff';

/**
 * Tope del traspaso, en caracteres. `sessionStorage` da ~5 M por origen en
 * Chromium; se deja margen para lo demás que vive ahí. Por encima se prueba sin
 * historial y, si ni así cabe, el cambio de idioma vuelve al camino de siempre
 * (guardar o descartar y reabrir desde disco).
 */
export const LOCALE_HANDOFF_MAX_CHARS = 3_500_000;

/** Una entrada del historial tal como hace falta para volver a despacharla. */
export interface HandoffEntry {
  command: Command;
  inverse: Command;
  label: string;
  origin: string;
}

/** Un paso del traspaso: el comando, su etiqueta (null = la del idioma nuevo) y su origen. */
export interface HandoffStep {
  c: Command;
  l: string | null;
  o: string;
}

export interface LocaleHandoff {
  v: 1;
  /** Proyecto base (antes del primer paso), serializado. */
  base: string;
  steps: HandoffStep[];
  /** Ruta del `.orbit` abierto (null = sin guardar). */
  path: string | null;
  /** El proyecto venía de «Recuperar» y aún no tiene archivo. */
  recovered: boolean;
  /** Había cambios sin guardar. */
  dirty: boolean;
  /**
   * Había un cartel de «Recuperar» sin resolver. Si no lo había, el
   * `pending.orbit` que encuentre el recargo es el autoguardado de ESTE mismo
   * proyecto y no se ofrece como «trabajo de la sesión anterior» (04-H12).
   */
  recoveryPending: boolean;
}

export interface HandoffInput {
  project: Project;
  /** El pasado del historial, del más viejo al más nuevo (`store.history`). */
  history: readonly HandoffEntry[];
  path: string | null;
  recovered: boolean;
  dirty: boolean;
  recoveryPending: boolean;
  maxChars?: number;
}

export interface HandoffBuild {
  /** El JSON listo para `sessionStorage`. */
  payload: string;
  /** El historial viaja entero. */
  withHistory: boolean;
  /** Había historial que perder (si no, ir sin él no cuesta nada). */
  hadHistory: boolean;
}

/** Igualdad estructural sin mirar el orden de las claves (deshacer y rehacer pueden reordenarlas). */
export function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    if (a.length !== bb.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameData(a[i], bb[i])) return false;
    return true;
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const keys = Object.keys(ao);
  if (keys.length !== Object.keys(bo).length) return false;
  for (const k of keys) {
    if (!Object.prototype.hasOwnProperty.call(bo, k) || !sameData(ao[k], bo[k])) return false;
  }
  return true;
}

function jsonCopy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * La base y los pasos, o null si el historial no reproduce el proyecto actual.
 * Nunca toca `input.project`: todo pasa sobre copias.
 */
export function rebuildPlan(
  project: Project,
  history: readonly HandoffEntry[],
): { base: string; steps: HandoffStep[] } | null {
  try {
    const work = jsonCopy(project);
    for (let i = history.length - 1; i >= 0; i--) applyCommand(work, jsonCopy(history[i]!.inverse));
    const base = serializeProject(work);
    // La prueba de verdad: lo mismo que hará el recargo, con el mismo parser.
    const replay = parseProject(base);
    const steps: HandoffStep[] = [];
    for (const entry of history) {
      const command = jsonCopy(entry.command);
      // La etiqueta automática se vuelve a escribir en el idioma nuevo; una a
      // mano («Componer…») se conserva tal cual.
      const auto = entry.label === describeCommand(entry.command, replay);
      applyCommand(replay, jsonCopy(command));
      steps.push({ c: command, l: auto ? null : entry.label, o: entry.origin });
    }
    if (!sameData(jsonCopy(replay), jsonCopy(project))) return null;
    return { base, steps };
  } catch {
    return null;
  }
}

/**
 * La foto del traspaso. Null si ni sin historial cabe en `sessionStorage`
 * (entonces se cambia de idioma por el camino de siempre).
 */
export function buildLocaleHandoff(input: HandoffInput): HandoffBuild | null {
  const max = input.maxChars ?? LOCALE_HANDOFF_MAX_CHARS;
  const meta = {
    path: input.path,
    recovered: input.recovered,
    dirty: input.dirty,
    recoveryPending: input.recoveryPending,
  };
  const hadHistory = input.history.length > 0;
  if (hadHistory) {
    const plan = rebuildPlan(input.project, input.history);
    if (plan) {
      const payload = JSON.stringify({ v: 1, ...plan, ...meta } satisfies LocaleHandoff);
      if (payload.length <= max) return { payload, withHistory: true, hadHistory };
    }
  }
  const payload = JSON.stringify({ v: 1, base: serializeProject(input.project), steps: [], ...meta } satisfies LocaleHandoff);
  if (payload.length > max) return null;
  return { payload, withHistory: !hadHistory, hadHistory };
}

/** Lee y valida un traspaso. Null si falta o no tiene la forma esperada. */
export function parseLocaleHandoff(raw: string | null): LocaleHandoff | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<LocaleHandoff>;
    if (data.v !== 1 || typeof data.base !== 'string' || !Array.isArray(data.steps)) return null;
    const steps = data.steps.filter(
      (s): s is HandoffStep =>
        typeof s === 'object' && s !== null && typeof s.c === 'object' && s.c !== null && typeof s.o === 'string' &&
        (s.l === null || typeof s.l === 'string'),
    );
    if (steps.length !== data.steps.length) return null;
    return {
      v: 1,
      base: data.base,
      steps,
      path: typeof data.path === 'string' && data.path ? data.path : null,
      recovered: data.recovered === true,
      dirty: data.dirty === true,
      recoveryPending: data.recoveryPending === true,
    };
  } catch {
    return null;
  }
}

/** Lo mínimo del store que hace falta para reconstruir (lo cumple `ProjectStore`). */
export interface HandoffTarget {
  replaceProject(project: Project): void;
  dispatch(cmd: Command, opts: { label?: string; origin?: string }): void;
}

/**
 * Reconstruye el proyecto y su historial por el bus. Lanza si la base no se
 * puede leer: quien llama decide qué hacer (caer al arranque de siempre).
 */
export function replayLocaleHandoff(handoff: LocaleHandoff, target: HandoffTarget): void {
  target.replaceProject(parseProject(handoff.base));
  for (const step of handoff.steps) {
    target.dispatch(step.c, { label: step.l ?? undefined, origin: step.o });
  }
}
