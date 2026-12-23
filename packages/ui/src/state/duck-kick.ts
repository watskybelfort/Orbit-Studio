/**
 * «Agacharse con el kick» en un clic (PRO-09), desde el menú de un canal o de una pista.
 *
 * Va con Bombeo, que oye las NOTAS del bombo: baja 6 dB suene fuerte o flojo. Si en la
 * sala hay alguien con un Orbit que no lo tiene, va con el compresor de siempre,
 * escuchando la pista del bombo.
 */

import {
  addEffectCommand,
  chainOf,
  defaultEffectParams,
  duckCommand,
  freeSlots,
  kickChannel,
  newId,
  tr,
  trackOfChannel,
  type ChainRef,
  type Command,
  type Project,
} from '@orbit/core';
import { roomHasEffect } from '../collab/room-accepts';
import { store } from './app';
import { notifyBanner } from './bounce';

export interface DuckOffer {
  label: string;
  command: Command;
}

/** Los del 808 de los beats de fábrica: 6:1, 2 ms de ataque y vuelta en 70. */
const COMPRESSOR = { threshold: -26, ratio: 6, attack: 0.002, release: 0.07, knee: 3, makeup: 0 };

/**
 * null = no sale en el menú: no hay ningún canal que se llame Kick o Bombo, es él mismo
 * (o su pista), no queda sitio en la cadena, o la sala pide el compresor y el kick no
 * tiene pista propia que escuchar.
 */
export function duckOffer(project: Project, at: ChainRef, hasPump: boolean): DuckOffer | null {
  const kick = kickChannel(project);
  if (!kick) return null;
  const kickTrack = trackOfChannel(project, kick.id);
  if (at.chain === 'channel' ? at.channelId === kick.id : at.trackIndex === kickTrack || at.trackIndex === 0) return null;
  const label = tr(`Agacharse con «${kick.name}»`, `Duck with “${kick.name}”`);
  if (hasPump) {
    const command = duckCommand(project, at, kick.id);
    return command && { label, command };
  }
  if (kickTrack === 0 || freeSlots(project, at) === 0) return null;
  const slots = chainOf(project, at);
  const free = slots.findIndex((slot) => !slot);
  const slot = {
    id: newId(),
    kind: 'compressor' as const,
    enabled: true,
    mix: 1,
    sidechainSource: kickTrack,
    params: { ...defaultEffectParams('compressor'), ...COMPRESSOR },
  };
  return { label, command: { type: 'batch', label, commands: [addEffectCommand(project, at, free < 0 ? slots.length : free, slot)] } };
}

export const duckOfferNow = (at: ChainRef): DuckOffer | null => duckOffer(store.project, at, roomHasEffect('pump'));

export function runDuck({ label, command }: DuckOffer): void {
  try {
    store.dispatch(command, { label });
  } catch (error) {
    notifyBanner(error instanceof Error ? error.message : String(error));
  }
}
