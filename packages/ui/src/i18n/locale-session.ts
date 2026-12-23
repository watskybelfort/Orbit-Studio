/**
 * El cableado del traspaso del cambio de idioma con el estado real de la app:
 * leer el proyecto vivo antes del recargo (`captureLocaleHandoff`) y
 * reconstruirlo al volver (`restoreLocaleHandoff`). La lógica vive en
 * `locale-handoff.ts`, que es puro y tiene sus tests; aquí solo se decide QUÉ
 * se lee y adónde va.
 */

import { tr } from '@orbit/core';
import { rehydrateSamples } from '../browser/sound-actions';
import { useCollabStore } from '../collab/collab-state';
import { askYesNo } from '../shell/confirm-dialog';
import { setPlayMode, store } from '../state/app';
import { isDirty, isRecoveryPending, markClean } from '../state/autosave';
import { soundingMode } from '../state/play-mode';
import { useProjectFile } from '../state/project-file';
import { useRecorderStore } from '../state/recorder';
import { buildLocaleHandoff, replayLocaleHandoff, type HandoffBuild, type LocaleHandoff } from './locale-handoff';

/**
 * La foto del proyecto vivo, o null cuando no se puede llevar al otro lado:
 * - grabando (la toma aún no está en el proyecto: el diálogo de siempre la protege);
 * - en una sala (el proyecto es el de la sala; al recargar se sale de ella y lo
 *   correcto es volver al archivo propio).
 */
export function captureLocaleHandoff(): HandoffBuild | null {
  const phase = useRecorderStore.getState().phase;
  if (phase !== 'idle') return null;
  if (useCollabStore.getState().phase !== 'off') return null;
  const file = useProjectFile.getState();
  return buildLocaleHandoff({
    project: store.project,
    history: store.history,
    path: file.path,
    recovered: file.recovered,
    dirty: isDirty(),
    recoveryPending: isRecoveryPending(),
  });
}

/** El historial no puede viajar: se dice antes, y el usuario decide. */
export function confirmLocaleHistoryLoss(): Promise<boolean> {
  return askYesNo({
    title: tr('Cambiar el idioma', 'Change the language'),
    body: tr(
      'Orbit recarga la interfaz para cambiar el idioma. Tu proyecto y sus cambios sin guardar se conservan, pero esta vez el historial de deshacer no se puede llevar al otro lado: es demasiado grande para el traspaso, o mezcla cambios de Claude o de una sala que no se pueden repetir en orden. Después del cambio, Ctrl+Z empezará de cero.',
      'Orbit reloads the interface to change the language. Your project and its unsaved changes are kept, but this time the undo history can’t be carried over: it’s too large for the handoff, or it mixes changes from Claude or a shared room that can’t be replayed in order. After the change, Ctrl+Z starts from scratch.',
    ),
    confirmLabel: tr('Cambiar igualmente', 'Change anyway'),
  });
}

/**
 * Reconstruye el proyecto que cruzó el recargo. Llamar DESPUÉS de
 * `initAutosave()` (que fija el punto limpio en el proyecto vacío: así, con
 * cambios pendientes, el proyecto reconstruido sale «sin guardar», como
 * estaba). `false` si no se pudo: el arranque sigue por su camino de siempre.
 */
export function restoreLocaleHandoff(handoff: LocaleHandoff): boolean {
  try {
    replayLocaleHandoff(handoff, store);
  } catch (err) {
    console.warn('[orbit] no se pudo reconstruir el proyecto tras cambiar de idioma:', err);
    return false;
  }
  useProjectFile.setState({ path: handoff.path, recovered: handoff.recovered });
  if (!handoff.dirty) markClean();
  // La base entra vacía y el tema llega comando a comando: el modo se decide al final.
  setPlayMode(soundingMode(store.project));
  // El kernel arranca vacío: los samples del proyecto se vuelven a subir.
  void rehydrateSamples();
  return true;
}
