/**
 * Qué diario de toma se puede ofrecer como «toma sin guardar» — puro, sin
 * store ni IPC, para que el grabador, la recuperación y App respondan igual.
 *
 * El fallo que cierra: al pulsar «Detener la grabación» salía «Se cerró la app
 * durante una toma…» con la app abierta. El diario de una toma que YA estaba
 * en el proyecto seguía en disco (se borraba después de insertar el clip) y
 * cualquier recarga del renderer en ese hueco lo ofrecía como perdido. Ahora:
 *
 * - El sample de una toma lleva un id DERIVADO del diario
 *   (`journalSampleId`): mirando el proyecto se sabe si esa toma ya entró
 *   (`journalInProject`), aunque el diario se haya quedado en disco.
 * - `pickRecoveryOffer` descarta el diario vivo de este renderer, los que ya
 *   están en el proyecto y los que se están escribiendo AHORA (modificados
 *   hace menos de `JOURNAL_LIVE_MS`: otra ventana grabando). Estos últimos
 *   vuelven como `fresh` para mirarlos otra vez pasado ese margen: si dejaron
 *   de crecer, la ventana que los escribía murió y sí son una toma perdida.
 */

import type { Project } from '@orbit/core';

/** El diario vivo se vuelca cada 0,5 s: 4 s sin tocarlo es que nadie lo escribe. */
export const JOURNAL_LIVE_MS = 4000;

/** Lo que hace falta de un diario listado para decidir (subconjunto de `JournalInfo`). */
export interface JournalListing {
  id: string;
  modifiedAt: number;
  frames: number;
}

/** Id del sample de la ruta `routeIndex` de la toma del diario `journalId`. */
export function journalSampleId(journalId: string, routeIndex: number): string {
  return `${journalId}-r${Math.max(0, Math.floor(routeIndex))}`;
}

/** ¿Alguna ruta de esa toma ya está registrada como sample del proyecto? */
export function journalInProject(project: Pick<Project, 'samples'>, journalId: string): boolean {
  const prefix = `${journalId}-r`;
  for (const id of Object.keys(project.samples)) {
    if (id.startsWith(prefix) && /^\d+$/.test(id.slice(prefix.length))) return true;
  }
  return false;
}

export interface RecoveryPick<T extends JournalListing> {
  /** El diario que se ofrece, o null. */
  offer: T | null;
  /** Diarios que se estaban escribiendo al mirar: se vuelven a mirar luego. */
  fresh: T[];
  /** Diarios cuya toma ya está en el proyecto: se borran en silencio. */
  stale: T[];
}

/**
 * Elige qué ofrecer de la lista (ya ordenada, la más reciente primero).
 * `activeId` es el diario que ESTE renderer está escribiendo (nunca se ofrece).
 */
export function pickRecoveryOffer<T extends JournalListing>(
  list: readonly T[],
  ctx: { activeId: string | null; project: Pick<Project, 'samples'>; now: number; liveMs?: number },
): RecoveryPick<T> {
  const liveMs = ctx.liveMs ?? JOURNAL_LIVE_MS;
  const fresh: T[] = [];
  const stale: T[] = [];
  let offer: T | null = null;
  for (const journal of list) {
    if (journal.id === ctx.activeId) continue;
    if (!(journal.frames > 0)) continue;
    if (journalInProject(ctx.project, journal.id)) {
      stale.push(journal);
      continue;
    }
    if (ctx.now - journal.modifiedAt < liveMs) {
      fresh.push(journal);
      continue;
    }
    if (!offer) offer = journal;
  }
  return { offer, fresh, stale };
}

/** «0:16», «2:05» — sin el «0:60» que daba redondear los segundos sueltos. */
export function formatTakeDuration(frames: number, sampleRate: number): string {
  const total = Math.max(0, Math.round(frames / Math.max(1, sampleRate)));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
