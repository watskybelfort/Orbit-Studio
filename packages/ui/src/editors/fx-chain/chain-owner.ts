/**
 * De quién es una cadena de efectos: cómo se llama en pantalla, si es una voz
 * (el menú de añadir pone delante lo de la voz) y en qué pista suena.
 */

import { trackOfChannel, type Project } from '@orbit/core';
import { isVoiceName } from '../mixer/effect-groups';
import { insertIdentity } from '../mixer/insert-identity';
import { type ChainAddress } from './chain-address';

export interface ChainOwner {
  name: string;
  voice: boolean;
  /**
   * Pista del Mixer donde se oye lo que sale de la cadena: la que mira el
   * espectro de un efecto. En un canal es la EFECTIVA (`trackOfChannel`), no
   * `channel.mixerTrack`: un canal sin pista propia dentro de una carpeta con
   * bus suena en el bus, y con el campo crudo se mediría el Master.
   */
  track: number;
}

export function chainOwner(project: Project, at: ChainAddress): ChainOwner {
  if (at.chain === 'channel') {
    const track = trackOfChannel(project, at.channelId);
    const name = project.channels[at.channelId]?.name ?? '';
    return { name, voice: isVoiceName(name) || isVoiceName(project.mixer[track]?.name), track };
  }
  const { name } = insertIdentity(project, at.trackIndex);
  return { name, voice: isVoiceName(name) || isVoiceName(project.mixer[at.trackIndex]?.name), track: at.trackIndex };
}
