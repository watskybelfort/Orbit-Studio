/**
 * Archivo → Importar audio… (y el mismo comando en la paleta).
 *
 * Vive junto a los comandos por defecto por lo mismo que las acciones de
 * patrón: lo comparten el menú y la paleta, y las reglas no pueden divergir.
 *
 * No abre ninguna puerta nueva en el main. El selector es el `<input
 * type="file">` del propio renderer: igual que un arrastre, entrega objetos
 * `File` con un gesto del usuario, sin pasar rutas al proceso principal (ver la
 * cabecera de `browser/dropped-audio.ts`, que explica por qué eso importa). A
 * partir de ahí recorre la MISMA tubería que soltar en la Playlist: el filtro
 * de extensiones y tamaño, la copia a la carpeta de la app y `addAudioClips`.
 * Dónde cae lo decide `planBeatImport`, puro y con tests.
 */

import { tr } from '@orbit/core';
import { store } from '../state/app';
import { notifyBanner } from '../state/bounce';
import { useUiStore } from '../state/ui';
import { addAudioClips, runSoundLoadAction } from '../browser/sound-actions';
import {
  DROPPABLE_EXTENSIONS,
  MAX_DROPPED_FILES,
  importTriaged,
  rejectionReason,
  type DropTriage,
} from '../browser/dropped-audio';
import { planBeatImport } from '../editors/playlist/beat-import';

/** Abre el selector de archivos del sistema y resuelve con lo elegido ([] si se cancela). */
function pickAudioFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = DROPPABLE_EXTENSIONS.join(',');
    input.addEventListener('change', () => resolve(Array.from(input.files ?? [])), { once: true });
    // Chromium avisa de la cancelación con `cancel`; sin él la promesa quedaría
    // colgada (no pasa nada grave, pero no se limpia).
    input.addEventListener('cancel', () => resolve([]), { once: true });
    input.click();
  });
}

/** Reparte lo elegido igual que un arrastre: lo que entra y por qué no lo demás. */
function triageFiles(files: readonly File[]): DropTriage {
  const accepted: File[] = [];
  const rejected: { name: string; reason: string }[] = [];
  for (const file of files) {
    if (accepted.length >= MAX_DROPPED_FILES) {
      rejected.push({ name: file.name, reason: tr(`pasa del tope de ${MAX_DROPPED_FILES}`, `over the ${MAX_DROPPED_FILES}-file limit`) });
      continue;
    }
    const reason = rejectionReason(file);
    if (reason === null) accepted.push(file);
    else rejected.push({ name: file.name, reason });
  }
  return { accepted, rejected, folders: 0 };
}

/**
 * Pide uno o varios audios y los coloca en la Playlist: con la playlist vacía,
 * en el compás 1 de una pista «Beat»; si ya hay algo, en el cursor y en una
 * pista libre. Deja la Playlist abierta para que se vea dónde cayó.
 */
export async function importAudioToPlaylist(): Promise<void> {
  if (!window.orbit) {
    notifyBanner(tr('Importar audio requiere la app de escritorio.', 'Importing audio requires the desktop app.'));
    return;
  }
  const files = await pickAudioFiles();
  if (files.length === 0) return;
  const triage = triageFiles(files);
  if (triage.accepted.length > 0) {
    notifyBanner(
      tr(`Importando ${triage.accepted.length} archivo(s)…`, `Importing ${triage.accepted.length} file(s)…`),
    );
  }

  await runSoundLoadAction(async (check) => {
    const { entries, avisos } = await importTriaged(triage);
    check();
    if (entries.length > 0) {
      const ui = useUiStore.getState();
      // El cursor de la canción; en modo patrón el de la playlist no se ve.
      const caret = ui.playMode === 'song' ? ui.positionBeats : 0;
      const plan = planBeatImport(store.project, caret);
      // Preparar la pista (crearla o llamarla «Beat») va en el MISMO dispatch
      // que los clips: un solo Deshacer quita la importación entera.
      await addAudioClips(entries, plan.trackId, plan.startBeat, plan.setup);
      check();
      useUiStore.getState().openWindow('playlist');
    }
    const hecho = entries.length > 0 ? tr(`${entries.length} audio(s) en la Playlist`, `${entries.length} audio file(s) in the Playlist`) : '';
    const dicho = [hecho, ...avisos].filter(Boolean).join(' · ');
    if (dicho) notifyBanner(dicho);
  }, notifyBanner);
}
