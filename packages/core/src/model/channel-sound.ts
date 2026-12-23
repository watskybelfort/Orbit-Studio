/**
 * Cambiar el sonido de un canal sin tocar lo demás, y duplicarlo (PRO-07).
 *
 * Se programa primero y el bombo se elige después. El canal es el sitio —sus
 * pasos, su volumen, su paneo, su pista, sus efectos y su color— y el sonido es
 * lo que se pone en él: cambiarlo no puede costar ni una nota.
 *
 * Aquí solo se decide QUÉ comandos hacen falta. Leer el archivo y subirlo al
 * motor es de quien llama.
 */

import type { Command } from '../commands';
import { newId } from '../ids';
import { tr } from '../i18n';
import type { KeymapZone } from './keymap';
import { findNovaPreset } from './nova';
import { defaultInstrumentParams, INSTRUMENT_LABELS } from './params';
import { findPrismaPreset } from './prisma';
import type { Channel, Id, Lfo, ParamRef, Project } from './types';
import { UNSET } from './unset';

/** Un sonido ya cargado, listo para entrar en un canal. */
export interface ChannelSound {
  sampleId: Id;
  name: string;
  /** Las zonas de un instrumento con varias grabaciones. */
  keymap?: KeymapZone[];
  /** Con qué perillas suena si estrena canal: entero, a una voz, y a qué nota está grabado. */
  params?: Readonly<Record<string, number>>;
}

/**
 * ¿El nombre del canal lo puso su sonido? Entonces lo cambia el siguiente. Uno
 * escrito a mano, o el papel que le dio el compositor («Bombo»), se queda.
 */
export function namedAfterSound(project: Project, channel: Channel): boolean {
  if (channel.name === INSTRUMENT_LABELS[channel.kind]) return true;
  const source =
    channel.kind === 'nova' ? findNovaPreset(channel.novaPreset)
      : channel.kind === 'prisma' ? findPrismaPreset(channel.prismaPreset)
        : channel.sampleId ? project.samples[channel.sampleId] : undefined;
  return source !== undefined && channel.name === source.name;
}

/** El recorte: posiciones DENTRO del sample de antes, que en el nuevo no significan nada. */
const CROP: readonly (readonly [key: string, whole: number])[] = [['start', 0], ['end', 1]];
/** La nota de un sample que no la dice: en el do central suena tal cual. */
const NO_ROOT = 60;

/**
 * Los comandos que ponen `sound` en el canal. Vacío si el canal ya no existe.
 *
 * Un sampler y un Slicer siguen siéndolo; cualquier otro instrumento pasa a
 * sampler. Si era una caja de ritmos, sin seguir la tecla: allí cada una era una
 * pieza y no una altura, y su bombo (Do3) sonaría dos octavas abajo.
 *
 * El sonido, su nombre y sus zonas van SIEMPRE en el parche, cambien o no. Una
 * ráfaga de pruebas se funde en un paso de historial que se deshace con el
 * inverso de la primera: lo que esa no nombrara, no volvería.
 */
export function swapSoundCommands(project: Project, channelId: Id, sound: ChannelSound): Command[] {
  const channel = project.channels[channelId];
  if (!channel) return [];
  const isPlugin = channel.instrumentPluginId !== undefined;
  const slicer = channel.kind === 'slicer' && !isPlugin;
  const sampler = channel.kind === 'sampler' && !isPlugin;
  const patch: Record<string, unknown> = {
    sampleId: sound.sampleId,
    name: namedAfterSound(project, channel) ? sound.name : channel.name,
    keymap: slicer ? UNSET : (sound.keymap ?? UNSET),
  };
  if (channel.slicePoints) patch.slicePoints = UNSET;
  if (!sampler && !slicer) {
    patch.kind = 'sampler';
    patch.params = { ...defaultInstrumentParams('sampler'), ...sound.params, ...(channel.kind === 'drums' ? { keytrack: 0 } : null) };
    for (const key of ['novaPreset', 'prismaPreset', 'instrumentPluginId'] as const) {
      if (channel[key] !== undefined) patch[key] = UNSET;
    }
  }

  const commands: Command[] = [{ type: 'patchChannel', channelId, patch: patch as Partial<Omit<Channel, 'id'>> }];
  if (sampler) {
    for (const [key, value] of CROP) {
      if ((channel.params[key] ?? value) !== value) commands.push({ type: 'setChannelParam', channelId, key, value });
    }
    // La nota original es del sonido y no del canal: va siempre, como su nombre.
    commands.push({ type: 'setChannelParam', channelId, key: 'root', value: sound.params?.root ?? NO_ROOT });
  }
  return commands;
}

/** El destino de un LFO del canal, apuntando a su copia; null si no es de ese canal. */
function retargeted(ref: ParamRef, from: Id, to: Id, slotIds: ReadonlyMap<Id, Id>): ParamRef | null {
  if (!('channelId' in ref) || ref.channelId !== from) return null;
  if (ref.kind !== 'channelFx' || ref.slotId === undefined) return { ...ref, channelId: to };
  const slotId = slotIds.get(ref.slotId);
  // El efecto ya no está en el canal: en la copia no hay a quién mover.
  return slotId === undefined ? null : { ...ref, channelId: to, slotId };
}

/**
 * Una copia del canal justo debajo del original: mismo sonido, mezcla, pista,
 * carpeta, efectos y LFO. Con sus notas en todos los patrones, o vacía.
 *
 * Los efectos y las notas estrenan id: el de un efecto es a lo que apuntan sus
 * curvas (`model/slot-ref.ts`), y con dos iguales moverían los dos.
 */
export function duplicateChannelCommands(
  project: Project,
  channelId: Id,
  withNotes: boolean,
): { channelId: Id; commands: Command[] } | null {
  const channel = project.channels[channelId];
  if (!channel) return null;
  const copy = structuredClone(channel);
  copy.id = newId();
  copy.name = `${channel.name} ${tr('(copia)', '(copy)')}`;
  const slotIds = new Map<Id, Id>();
  for (const slot of copy.fx ?? []) {
    if (!slot) continue;
    const id = newId();
    slotIds.set(slot.id, id);
    slot.id = id;
  }

  const at = project.channelOrder.indexOf(channelId);
  const commands: Command[] = [{ type: 'addChannel', channel: copy, ...(at >= 0 ? { index: at + 1 } : null) }];

  if (withNotes) {
    for (const patternId of project.patternOrder) {
      const notes = project.patterns[patternId]?.notes[channelId];
      if (!notes?.length) continue;
      commands.push({
        type: 'addNotes',
        patternId,
        channelId: copy.id,
        notes: notes.map((n) => ({ ...structuredClone(n), id: newId() })),
      });
    }
  }

  const lfos: Lfo[] = [];
  for (const lfo of Object.values(project.lfos)) {
    const target = retargeted(lfo.target, channelId, copy.id, slotIds);
    if (target) lfos.push({ ...lfo, id: newId(), target });
  }
  if (lfos.length > 0) commands.push({ type: 'addLfos', lfos });

  return { channelId: copy.id, commands };
}
