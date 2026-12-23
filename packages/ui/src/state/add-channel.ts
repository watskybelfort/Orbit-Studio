/**
 * Añadir un canal de un instrumento desde donde haga falta: el Channel Rack, y las
 * ventanas que se quedan vacías sin uno.
 */

import { createChannel, freshInstrumentParams, tr, type Id, type InstrumentKind } from '@orbit/core';
import { routeNewChannel } from '../editors/mixer/auto-route';
import { store } from './app';
import { useUiStore } from './ui';

/** Qué canal queda elegido: el suyo, y el panel de presets de los que tienen uno. */
export function selectionFor(kind: InstrumentKind, id: Id): { pianoRollChannelId: Id; novaChannelId?: Id; prismaChannelId?: Id } {
  return {
    pianoRollChannelId: id,
    ...(kind === 'nova' ? { novaChannelId: id } : null),
    ...(kind === 'prisma' ? { prismaChannelId: id } : null),
  };
}

export function addInstrumentChannel(kind: InstrumentKind): void {
  const channel = createChannel(kind, store.project.channelOrder.length);
  Object.assign(channel.params, freshInstrumentParams(kind));
  // A su insert libre (si la preferencia está encendida), en el MISMO
  // comando: un paso de undo, y el Mixer enseña el canal con su nombre.
  routeNewChannel(store.project, channel);
  store.dispatch({ type: 'addChannel', channel }, { label: tr(`Añadir canal "${channel.name}"`, `Add channel “${channel.name}”`) });
  useUiStore.setState(selectionFor(channel.kind, channel.id));
}
