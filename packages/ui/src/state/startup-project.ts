/**
 * Decisiones de arranque, en puro (sin React ni DOM) para poder probarlas:
 *
 * 1. Qué proyecto se abre al iniciar Orbit (Ajustes → «Al abrir Orbit»), o
 *    el `.orbit` con el que se lanzó (doble clic en el Explorador).
 *    Hasta la v3.18 siempre arrancaba vacío, y para seguir con la canción de
 *    ayer había que ir a Recientes. Ahora, por defecto, se reabre el último.
 * 2. Qué botones de ventana lleva la barra de título (los de Windows a la
 *    derecha o el semáforo de macOS a la izquierda).
 *
 * La apertura no abre ninguna puerta nueva: usa `project:open-recent`, cuya
 * lista blanca mantiene el main (settings-guard). Y la recuperación MANDA: si
 * quedó un autosave o una toma interrumpida, no se abre nada encima.
 */

import { tr } from '@orbit/core';

/** Clave de settings.json con la preferencia de arranque. */
export const STARTUP_PROJECT_KEY = 'startupProject';

export type StartupProjectSetting = 'last' | 'empty';

/** Etiquetas de Ajustes, en el orden en que se ofrecen. */
export const STARTUP_PROJECT_OPTIONS: readonly { id: StartupProjectSetting; label: string }[] = [
  { id: 'last', label: tr('El último proyecto', 'The last project') },
  { id: 'empty', label: tr('Un proyecto vacío', 'An empty project') },
];

/** Lo guardado, o el valor por defecto ('last') si falta o no se entiende. */
export function parseStartupSetting(raw: unknown): StartupProjectSetting {
  return raw === 'empty' ? 'empty' : 'last';
}

export interface StartupRecent {
  path: string;
  name: string;
  exists: boolean;
}

export interface StartupInput {
  setting: StartupProjectSetting;
  /** Recientes tal como los da el main: el primero es el último abierto/guardado. */
  recents: readonly StartupRecent[];
  /** Hay un autosave o una toma interrumpida que ofrecer. */
  recoveryPending: boolean;
  /**
   * El `.orbit` con el que se lanzó la app (doble clic en el Explorador,
   * `orbit.project.takeLaunchPath()`). Gana a la preferencia de arranque: el
   * usuario pidió ESE archivo. La recuperación sigue mandando por encima.
   */
  launchPath?: string | null;
}

export type StartupDecision =
  | { kind: 'open'; path: string }
  | { kind: 'empty' }
  | { kind: 'recovery' }
  | { kind: 'missing'; name: string };

/**
 * Qué hacer al arrancar. `missing` = tocaba reabrir, pero el archivo ya no
 * está (disco desconectado, movido): se arranca vacío y se avisa.
 */
export function decideStartup(input: StartupInput): StartupDecision {
  if (input.recoveryPending) return { kind: 'recovery' };
  if (input.launchPath) return { kind: 'open', path: input.launchPath };
  if (input.setting === 'empty') return { kind: 'empty' };
  const last = input.recents[0];
  if (!last) return { kind: 'empty' };
  if (!last.exists) return { kind: 'missing', name: last.name };
  return { kind: 'open', path: last.path };
}

/** Texto del aviso cuando el último proyecto ya no está. */
export function missingProjectNotice(name: string): string {
  return tr(`No encontré «${name}»; Orbit arrancó con un proyecto vacío.`, `Couldn’t find “${name}”; Orbit started with an empty project.`);
}

// ── Botones de ventana ───────────────────────────────────────────────────────

/** Clave explícita de la elección del usuario (la escribe solo el interruptor). */
export const WINDOW_BUTTONS_KEY = 'windowButtons';

export type WindowButtons = 'windows' | 'mac';

/** ¿Esta plataforma es Windows? Acepta `process.platform` y `navigator.platform`. */
export function isWindowsPlatform(platform: string): boolean {
  return /^win/i.test(platform);
}

/**
 * Botones de la barra de título.
 *
 * Manda `windowButtons`, que solo escribe el interruptor de Ajustes: es una
 * elección del usuario y se respeta en cualquier sistema. Sin ella, en Windows
 * van SIEMPRE los botones de Windows a la derecha, aunque settings.json traiga
 * el viejo `trafficLights: true`: esa clave la escribían también los temas
 * importados y el guardado del tema, así que no prueba que nadie la eligiera
 * (y en Windows el semáforo escondía el maximizar). Fuera de Windows se sigue
 * respetando `trafficLights`, y en macOS el semáforo es lo de casa.
 */
export function resolveWindowButtons(settings: Record<string, unknown>, platform: string): WindowButtons {
  const chosen = settings[WINDOW_BUTTONS_KEY];
  if (chosen === 'windows' || chosen === 'mac') return chosen;
  if (isWindowsPlatform(platform)) return 'windows';
  const legacy = settings['trafficLights'];
  if (typeof legacy === 'boolean') return legacy ? 'mac' : 'windows';
  return /^mac/i.test(platform) || platform === 'darwin' ? 'mac' : 'windows';
}
