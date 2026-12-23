/**
 * Con cuánta mezcla entra un efecto, y qué pista es un retorno (PLG-03).
 *
 * Una reverb o un delay a 1 no se suman al sonido: lo sustituyen. Recién puestos
 * sobre una caja, la caja desaparecía. Sobre un sonido entran al 25 %.
 *
 * En un RETORNO —una pista a la que solo se llega por envíos— van a 1, porque el
 * sonido limpio ya se oye en su propia pista. Se decide en los dos órdenes en que
 * se monta uno: al poner el efecto donde ya llega un envío (`effectMixAt`) y al
 * crear el envío hacia donde ya estaba el efecto (`addSendCommand`).
 */

import type { Command } from '../commands';
import { busTracks } from './groups';
import { hasInputEffects } from './printed-take';
import { routingEdges } from './routing';
import { DEFAULT_SEND_LEVEL } from './sends';
import type { ChainRef } from './slot-ref';
import type { EffectKind, Project } from './types';

/** Los que se suman al sonido en vez de transformarlo. */
const ADDED_TO_SOUND: Partial<Record<EffectKind, number>> = {
  reverb: 0.25,
  convolver: 0.25,
  delay: 0.25,
  chorus: 0.5,
};

/** La mezcla de fábrica de un efecto puesto sobre un sonido. */
export function defaultEffectMix(kind: EffectKind): number {
  return ADDED_TO_SOUND[kind] ?? 1;
}

/** La mezcla con la que entra un efecto en esa cadena, y a la que vuelve su perilla. */
export function effectMixAt(project: Project, at: ChainRef, kind: EffectKind): number {
  const mix = defaultEffectMix(kind);
  return mix < 1 && at.chain === 'insert' && isReturnTrack(project, at.trackIndex) ? 1 : mix;
}

/** ¿Es un retorno? Solo le llega sonido por envíos. */
export function isReturnTrack(project: Project, trackIndex: number): boolean {
  const { own, sends } = signalInto(project, trackIndex);
  return sends && !own;
}

/**
 * Crear un envío. Si es el que convierte a su destino en un retorno, los efectos
 * que allí sigan con su mezcla de fábrica suben a 1 en el mismo paso: quien monta
 * un retorno pone antes la reverb que el envío. La que alguien haya movido no se
 * toca.
 */
export function addSendCommand(project: Project, trackIndex: number, target: number): Command {
  const send: Command = { type: 'setSend', trackIndex, target, level: DEFAULT_SEND_LEVEL };
  const { own, sends } = signalInto(project, target);
  if (own || sends) return send;
  const wet = (project.mixer[target]?.slots ?? []).flatMap<Command>((slot, slotIndex) =>
    slot && slot.mix < 1 && slot.mix === defaultEffectMix(slot.kind)
      ? [{ type: 'patchEffect', trackIndex: target, slotIndex, patch: { mix: 1 } }]
      : [],
  );
  return wet.length === 0 ? send : { type: 'batch', commands: [send, ...wet] };
}

/**
 * Por dónde le llega el sonido a una pista: `own`, lo suyo —un canal, una pista
 * de la Playlist, el micro u otra pista que desemboca en ella, como en un bus—, y
 * `sends`, los envíos.
 */
function signalInto(project: Project, trackIndex: number): { own: boolean; sends: boolean } {
  const track = project.mixer[trackIndex];
  if (!track) return { own: false, sends: false };
  const into = routingEdges(project).filter((edge) => edge.to === trackIndex);
  return {
    own:
      into.some((edge) => edge.kind !== 'send') ||
      // El bus de una carpeta, aunque la carpeta esté vacía todavía.
      busTracks(project).has(trackIndex) ||
      hasInputEffects(track) ||
      Object.values(project.inputRoutes).some((route) => route.mixerTrack === trackIndex),
    sends: into.some((edge) => edge.kind === 'send'),
  };
}
