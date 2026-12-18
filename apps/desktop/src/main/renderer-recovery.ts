/**
 * Qué ofrecer cuando el renderer se cae o se cuelga (auditoría 05-H2).
 *
 * Los botones de minimizar/maximizar/cerrar los pinta el DOM (la barra nativa
 * está oculta): con el renderer muerto la ventana queda como un rectángulo del
 * color de fondo, sin controles y sin aviso. El main saca entonces una caja
 * propia con «Recargar» —que vuelve a cargar la página; al arrancar, el
 * renderer ofrece el autoguardado como ya hace— o «Cerrar».
 *
 * Recargar un renderer que vuelve a caerse al arrancar sería un bucle: con 3
 * caídas en 60 s solo se ofrece cerrar. Módulo puro, sin Electron.
 */

/** Caídas dentro de la ventana que cortan la recarga. */
export const CRASH_LOOP_MAX = 3;
/** Ventana de tiempo del recuento de caídas. */
export const CRASH_LOOP_WINDOW_MS = 60_000;

export type RecoveryOffer = 'reload-or-close' | 'close-only';

export interface CrashLoopGuard {
  /** Apunta una caída y dice qué se puede ofrecer. */
  record(): RecoveryOffer;
}

export function createCrashLoopGuard(
  now: () => number = Date.now,
  max = CRASH_LOOP_MAX,
  windowMs = CRASH_LOOP_WINDOW_MS,
): CrashLoopGuard {
  let times: number[] = [];
  return {
    record() {
      const t = now();
      times = [...times.filter((x) => t - x < windowMs), t];
      return times.length >= max ? 'close-only' : 'reload-or-close';
    },
  };
}

/**
 * ¿Merece aviso este `render-process-gone`? `clean-exit` es un cierre normal
 * (la ventana se va); el resto —`crashed`, `oom`, `killed`, `launch-failed`,
 * `integrity-failure`, `abnormal-exit`…— deja la ventana vacía.
 */
export function needsCrashPrompt(reason: string, quitting: boolean): boolean {
  return !quitting && reason !== 'clean-exit';
}

/** Índices de los botones de cada caja, para no repetir números mágicos. */
export const CRASH_BUTTONS = { reload: 0, close: 1 } as const;
export const HANG_BUTTONS = { wait: 0, reload: 1, close: 2 } as const;
