/**
 * Qué está sonando en el Navegador y con qué se oyó cada loop (PRO-06). Va aparte
 * para que quien suelta un sonido pueda callarlo sin saber nada del Navegador.
 */

import { create } from 'zustand';
import { engine } from '../state/app';
import type { HeardFit } from './preview-fit';

interface PreviewState {
  /** Id de la entrada que suena. */
  playingId: string | null;
  /** Suena en bucle: no se acaba solo. */
  looping: boolean;
}

export const usePreview = create<PreviewState>(() => ({ playingId: null, looping: false }));

export function stopPreview(): void {
  if (usePreview.getState().playingId === null) return;
  engine.stopPreviewSample();
  usePreview.setState({ playingId: null, looping: false });
}

const heard = new Map<string, HeardFit>();

/** Cómo se oyó por última vez, o null si se oyó tal cual viene. */
export function rememberHeard(entryId: string, fit: HeardFit | null): void {
  if (fit && (fit.tempo || fit.key)) heard.set(entryId, fit);
  else heard.delete(entryId);
}

export function heardOf(entryId: string): HeardFit | undefined {
  return heard.get(entryId);
}
