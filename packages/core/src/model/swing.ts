/**
 * El swing, en la medida que da el mundo: el porcentaje de MPC (PRO-23).
 *
 * En un par de semicorcheas, dice dónde cae la segunda: 50 % es recto y 66 %, tresillo.
 * El proyecto lo guarda de 0 a 1 (un 1 es 75 %), y así sigue: solo cambia cómo se lee.
 */

import { formatPercent } from '../format-number';
import type { Command } from '../commands';
import type { Channel, Id, Project } from './types';

/**
 * El swing propio de un canal, en sus `params`: sin la clave, el del tema. Una versión
 * anterior la guarda sin usarla, y el canal le suena con el swing del tema.
 */
export const CHANNEL_SWING = 'channelSwing';

/** Los de siempre en una MPC. */
export const MPC_POINTS = [54, 58, 62, 66] as const;

export const swingToMpc = (swing: number): number => 50 + 25 * swing;
export const mpcToSwing = (percent: number): number => (percent - 50) / 25;

/** «58 % MPC». */
export const formatMpc = (swing: number): string => `${formatPercent(swingToMpc(swing) / 100)} MPC`;

/** El swing propio del canal, o `null` si sigue al tema. */
export function ownSwing(channel: Pick<Channel, 'params'>): number | null {
  const own = channel.params[CHANNEL_SWING];
  return typeof own === 'number' && Number.isFinite(own) ? Math.min(1, Math.max(0, own)) : null;
}

/** Con el que suena. */
export const channelSwing = (project: Pick<Project, 'swing'>, channel: Pick<Channel, 'params'>): number =>
  ownSwing(channel) ?? project.swing;

/** Darle su swing a un canal; con `null`, vuelve a seguir al tema. */
export const channelSwingCommand = (channelId: Id, swing: number | null): Command => ({
  type: 'setChannelParam',
  channelId,
  key: CHANNEL_SWING,
  value: swing ?? 0,
  ...(swing === null ? { dropKey: true } : null),
});
