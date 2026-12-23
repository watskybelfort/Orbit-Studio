/**
 * Grabar, parar y repetir desde la interfaz: el botón ●, Alt+R, Shift+Alt+R, los dos
 * botones de la Playlist y el pedal hacen exactamente lo mismo.
 *
 * La toma de audio va a la canción: en modo patrón se capturaría sobre el loop del
 * patrón y no se oiría al dar Play, así que se pasa a canción antes de empezar.
 */

import { setPlayMode } from './app';
import { tuneForTake } from './input-monitor';
import { recordAgain, toggleRecording, useRecorderStore } from './recorder';
import { useUiStore } from './ui';

function ready(): void {
  if (useRecorderStore.getState().phase !== 'idle') return;
  if (useUiStore.getState().playMode !== 'song') setPlayMode('song');
  // Con el micro ya abierto (midiendo) el grabador no lo abre, y es al abrirlo
  // cuando la voz queda con su Autotune.
  tuneForTake();
}

export function toggleRecordFromUi(): void {
  ready();
  void toggleRecording();
}

/** «Otra vez»: la misma línea, desde el mismo sitio. */
export function recordAgainFromUi(): void {
  ready();
  void recordAgain();
}
