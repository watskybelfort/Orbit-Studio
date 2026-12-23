/**
 * La tarjeta de versión nueva (INS-20): en qué punto está y qué dice.
 *
 * `updateCard` es pura: con el estado delante devuelve los textos y los botones, y
 * eso es lo que se prueba. Nada se baja ni se instala sin pulsar, y con algo sonando,
 * grabando o exportando el botón de reiniciar espera.
 */

import { tr } from '@orbit/core';
import { create } from 'zustand';

export type UpdateStage =
  | { at: 'offer' }
  | { at: 'downloading'; done: number; total: number }
  | { at: 'ready' }
  | { at: 'closing' }
  | { at: 'failed'; reason: string }
  | { at: 'updated' };

export type UpdateAction = 'download' | 'cancel' | 'restart' | 'page' | 'later';

interface CardButton {
  label: string;
  action: UpdateAction;
  disabled?: boolean;
}

export interface UpdateCard {
  title: string;
  body: string | null;
  /** De 0 a 1 mientras baja. */
  progress: number | null;
  primary: CardButton | null;
  rest: CardButton[];
}

/** «2,1 MB», «201,8 MB». */
export function megabytes(bytes: number): string {
  return `${tr((bytes / 1e6).toFixed(1).replace('.', ','), (bytes / 1e6).toFixed(1))}\u00a0MB`;
}

export function updateCard(stage: UpdateStage, o: { version: string; local: string; mode: 'app' | 'link'; busy: boolean }): UpdateCard {
  const later: CardButton = { label: tr('Más tarde', 'Later'), action: 'later' };
  const news: CardButton = { label: tr('Novedades', 'What’s new'), action: 'page' };
  switch (stage.at) {
    case 'offer':
      return {
        title: tr(`Orbit ${o.version} está lista`, `Orbit ${o.version} is ready`),
        body: null,
        progress: null,
        primary: o.mode === 'app' ? { label: tr('Actualizar', 'Update'), action: 'download' } : { label: tr('Ir a la descarga', 'Go to the download'), action: 'page' },
        rest: o.mode === 'app' ? [news, later] : [later],
      };
    case 'downloading':
      return {
        title: tr(`Bajando Orbit ${o.version}`, `Downloading Orbit ${o.version}`),
        body: stage.total > 0 ? tr(`${megabytes(stage.done)} de ${megabytes(stage.total)}`, `${megabytes(stage.done)} of ${megabytes(stage.total)}`) : tr('Comprobando la firma', 'Checking the signature'),
        progress: stage.total > 0 ? Math.min(1, stage.done / stage.total) : 0,
        primary: null,
        rest: [{ label: tr('Cancelar', 'Cancel'), action: 'cancel' }],
      };
    case 'ready':
    case 'closing':
      return {
        title: tr('Lista para instalar', 'Ready to install'),
        body: o.busy
          ? tr('Se instala cuando pares.', 'It will install when you stop.')
          : tr('Orbit se cierra, se actualiza y vuelve con tu proyecto.', 'Orbit closes, updates and comes back with your project.'),
        progress: null,
        primary: { label: tr('Reiniciar ahora', 'Restart now'), action: 'restart', disabled: o.busy || stage.at === 'closing' },
        rest: [later],
      };
    case 'failed':
      return {
        title: stage.reason === 'signature' ? tr('Esta actualización no es de fiar', 'This update can’t be trusted') : tr('No se pudo bajar', 'Couldn’t download'),
        body: whyFailed(stage.reason, o.local),
        progress: null,
        // Con la firma mal no se invita a bajarla de otro sitio: sería el mismo archivo.
        primary: stage.reason === 'signature' ? null : { label: tr('Reintentar', 'Try again'), action: 'download' },
        rest: stage.reason === 'signature' ? [later] : [{ label: tr('Bajarla de la web', 'Get it from the website'), action: 'page' }, later],
      };
    case 'updated':
      return {
        title: tr(`Ya estás en la ${o.local}`, `You’re on ${o.local}`),
        body: null,
        progress: null,
        primary: { label: tr('Qué hay de nuevo', 'See what’s new'), action: 'page' },
        rest: [{ label: tr('Cerrar', 'Close'), action: 'later' }],
      };
  }
}

function whyFailed(reason: string, local: string): string {
  const still = tr(`Sigues con la ${local}.`, `You’re still on ${local}.`);
  if (reason === 'signature') return tr(`No lleva la firma de Orbit, así que no se ha instalado nada. ${still}`, `It isn’t signed by Orbit, so nothing was installed. ${still}`);
  if (reason === 'space') return tr(`No cabe en el disco. ${still}`, `There isn’t enough disk space. ${still}`);
  if (reason === 'damaged') return tr(`Llegó mal. ${still}`, `It arrived damaged. ${still}`);
  return still;
}

export const useUpdateInstall = create<{ stage: UpdateStage; mode: 'app' | 'link' }>(() => ({ stage: { at: 'offer' }, mode: 'link' }));

const set = (stage: UpdateStage): void => useUpdateInstall.setState({ stage });

/** Se llama una vez al montar la tarjeta. Devuelve cómo soltarlo. */
export function watchUpdate(): () => void {
  const api = window.orbit?.update;
  if (!api) return () => undefined;
  void api.mode().then((mode) => useUpdateInstall.setState({ mode })).catch(() => undefined);
  void api.justUpdated().then((yes) => yes && set({ at: 'updated' })).catch(() => undefined);
  const offProgress = api.onProgress((p) => {
    if (useUpdateInstall.getState().stage.at === 'downloading') set({ at: 'downloading', ...p });
  });
  const offStayed = api.onStayed(() => set({ at: 'ready' }));
  return () => {
    offProgress();
    offStayed();
  };
}

export async function downloadUpdate(version: string): Promise<void> {
  if (useUpdateInstall.getState().stage.at === 'downloading') return;
  set({ at: 'downloading', done: 0, total: 0 });
  const r = await window.orbit?.update.download(version).catch(() => null);
  if (r?.ok) set({ at: 'ready' });
  else set(r?.reason === 'cancelled' ? { at: 'offer' } : { at: 'failed', reason: r?.reason ?? 'network' });
}

export async function restartToUpdate(projectPath: string | null): Promise<void> {
  set({ at: 'closing' });
  const ok = await window.orbit?.update.install(projectPath).catch(() => false);
  if (!ok) set({ at: 'failed', reason: 'damaged' });
}
