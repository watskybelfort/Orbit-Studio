/**
 * Qué comandos del log conmutan: su orden relativo no cambia el proyecto.
 *
 * Con dos personas editando a la vez, los comandos se cruzan en la red y al
 * cliente le llega una entrada que en el log va ANTES de otra que él ya aplicó.
 * La salida general es re-derivar el proyecto entero desde el snapshot, y eso
 * cuesta el historial de undo local y una recompilación completa… por cada
 * comando cruzado. Medido con dos perillas distintas movidas a la vez durante
 * 5 s y 50 ms de red: 300 re-derivaciones y el undo de esa persona, vacío.
 *
 * Pero dos perillas DISTINTAS conmutan, y de la misma gana la última del log.
 * Aquí se dice, por comando, qué escribe; lo que no esté en la lista no conmuta
 * con nada y sigue por el camino general. La lista es corta a propósito: solo
 * escrituras que no leen el resto del proyecto ni lanzan según lo que haya en
 * él más allá de que exista su destino.
 */

import type { Command, Project } from '@orbit/core';

export interface CommandEffect {
  /** Lo que escribe, una clave por campo. */
  targets: string[];
  /**
   * 'set': deja un valor que no depende del anterior, así que una escritura
   * posterior de lo mismo la tapa entera. 'edit': modifica lo que haya (notas):
   * conmuta con lo que no la toca, pero nada la tapa.
   */
  kind: 'set' | 'edit';
}

const CHANNEL_FIELDS = new Set(['volume', 'pan', 'mute', 'solo', 'bend']);
const TRACK_FIELDS = new Set(['volume', 'pan', 'stereoWidth', 'eqLow', 'eqMid', 'eqHigh', 'mute', 'solo']);
const EFFECT_FIELDS = new Set(['enabled', 'mix']);

function patchTargets(prefix: string, patch: object, allowed: ReadonlySet<string> | null): string[] | null {
  const targets: string[] = [];
  for (const [key, value] of Object.entries(patch)) {
    // Un campo puesto a `undefined` se borra: eso no es «dejar un valor».
    if (value === undefined || (allowed !== null && !allowed.has(key))) return null;
    targets.push(`${prefix}|${key}`);
  }
  return targets.length > 0 ? targets : null;
}

function set(targets: string[] | null): CommandEffect | null {
  return targets === null ? null : { targets, kind: 'set' };
}

/** Lo que escribe `cmd`, o null si no se sabe (y entonces no conmuta). */
export function commandEffect(cmd: Command): CommandEffect | null {
  switch (cmd.type) {
    case 'setTempo':
      return set(['tempo']);
    case 'setSwing':
      return set(['swing']);
    case 'setChannelParam':
      return cmd.dropKey ? null : set([`ch|${cmd.channelId}|p|${cmd.key}`]);
    case 'setChannelEffectParam':
      return cmd.dropKey ? null : set([`chfx|${cmd.channelId}|${cmd.slotIndex}|p|${cmd.key}`]);
    case 'setEffectParam':
      return cmd.dropKey ? null : set([`fx|${cmd.trackIndex}|${cmd.slotIndex}|p|${cmd.key}`]);
    case 'patchChannel':
      return set(patchTargets(`ch|${cmd.channelId}`, cmd.patch, CHANNEL_FIELDS));
    case 'patchChannelEffect':
      return set(patchTargets(`chfx|${cmd.channelId}|${cmd.slotIndex}`, cmd.patch, EFFECT_FIELDS));
    case 'patchMixerTrack':
      return set(patchTargets(`mix|${cmd.trackIndex}`, cmd.patch, TRACK_FIELDS));
    case 'patchEffect':
      return set(patchTargets(`fx|${cmd.trackIndex}|${cmd.slotIndex}`, cmd.patch, EFFECT_FIELDS));
    case 'patchClips': {
      const targets: string[] = [];
      for (const { id, ...patch } of cmd.patches) {
        const part = patchTargets(`clip|${id}`, patch, null);
        if (part === null) return null;
        targets.push(...part);
      }
      return targets.length > 0 ? { targets, kind: 'set' } : null;
    }
    case 'addNotes':
    case 'removeNotes':
    case 'patchNotes':
      return { targets: [`notes|${cmd.patternId}|${cmd.channelId}`], kind: 'edit' };
    default:
      return null;
  }
}

/**
 * ¿Existe ya en el proyecto cada campo que `cmd` escribe? Crear uno fuera de
 * su orden lo dejaría en otro sitio del objeto: el mismo proyecto, pero no el
 * mismo texto que en los demás clientes. Ese caso (la primera vez que se toca
 * una perilla sin valor guardado) va por el camino general.
 */
export function writesExisting(project: Project, cmd: Command): boolean {
  const has = (obj: object | null | undefined, key: string): boolean => obj != null && Object.hasOwn(obj, key);
  const hasAll = (obj: object | null | undefined, patch: object): boolean =>
    Object.keys(patch).every((key) => key === 'id' || has(obj, key));
  switch (cmd.type) {
    case 'setTempo':
    case 'setSwing':
      return true;
    case 'setChannelParam':
      return has(project.channels[cmd.channelId]?.params, cmd.key);
    case 'setChannelEffectParam':
      return has(project.channels[cmd.channelId]?.fx?.[cmd.slotIndex]?.params, cmd.key);
    case 'setEffectParam':
      return has(project.mixer[cmd.trackIndex]?.slots[cmd.slotIndex]?.params, cmd.key);
    case 'patchChannel':
      return hasAll(project.channels[cmd.channelId], cmd.patch);
    case 'patchChannelEffect':
      return hasAll(project.channels[cmd.channelId]?.fx?.[cmd.slotIndex], cmd.patch);
    case 'patchMixerTrack':
      return hasAll(project.mixer[cmd.trackIndex], cmd.patch);
    case 'patchEffect':
      return hasAll(project.mixer[cmd.trackIndex]?.slots[cmd.slotIndex], cmd.patch);
    case 'patchClips':
      return cmd.patches.every((patch) => hasAll(project.clips[patch.id], patch));
    case 'addNotes':
    case 'removeNotes':
    case 'patchNotes':
      return has(project.patterns[cmd.patternId]?.notes, cmd.channelId);
    default:
      return false;
  }
}

/** ¿`b` escribe exactamente lo mismo que `a` (y por tanto lo tapa)? Solo con 'set'. */
export function sameWrite(a: CommandEffect, b: CommandEffect): boolean {
  return (
    a.kind === 'set' && b.kind === 'set' &&
    a.targets.length === b.targets.length && a.targets.every((t, i) => t === b.targets[i])
  );
}
