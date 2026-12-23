/**
 * Lo que se hizo, dicho con los nombres del proyecto: «Volumen de Bajo», «EQ en
 * Bombo», «Volumen de Bajo, automatizado». Se escribe ANTES de aplicar el comando,
 * que es cuando lo que se borra todavía tiene nombre.
 */

import { chainOfCommand, slotOfCommand, type SlotCommand } from './effect-chain';
import type { Command } from './commands';
import { tr } from './i18n';
import { mixParamLabel } from './model/paramref';
import { effectLabel, EFFECT_PARAMS, INSTRUMENT_PARAMS } from './model/params';
import { paramKeyLabel } from './model/param-text';
import { chainOf, type ChainRef } from './model/slot-ref';
import type { Project } from './model/types';

/** null = no hay nada mejor que la etiqueta de siempre. */
export function phraseOf(cmd: Command, project: Project): string | null {
  switch (cmd.type) {
    case 'removeChannel':
      return named(project.channels[cmd.channelId]?.name, (n) => tr(`Borrar canal "${n}"`, `Delete channel "${n}"`));
    case 'removePattern':
      return named(project.patterns[cmd.patternId]?.name, (n) => tr(`Borrar "${n}"`, `Delete "${n}"`));
    case 'patchChannel':
      return patched(cmd.patch, project.channels[cmd.channelId]?.name);
    case 'patchMixerTrack':
      return patched(cmd.patch, project.mixer[cmd.trackIndex]?.name);
    case 'setChannelParam':
      return named(project.channels[cmd.channelId]?.name, (n) => of(paramKeyLabel(INSTRUMENT_PARAMS, cmd.key), n));
    case 'addClips':
      return automated(cmd, project);
    case 'setEffect':
    case 'setInputEffect':
    case 'setChannelEffect': {
      const at = chainOfCommand(cmd);
      const kind = (cmd.slot ?? chainOf(project, at)[cmd.slotIndex])?.kind;
      return named(owner(at, project), (n) =>
        !kind ? null : cmd.slot ? on(short(kind), n) : tr(`Quitar ${short(kind)} de ${n}`, `Remove ${short(kind)} from ${n}`),
      );
    }
    case 'patchEffect':
    case 'patchInputEffect':
    case 'patchChannelEffect':
      return effect(cmd, project, (fx) => {
        const { enabled } = cmd.patch;
        if (enabled === undefined || Object.keys(cmd.patch).length > 1) return fx;
        return enabled ? tr(`Encender ${fx}`, `Turn on ${fx}`) : tr(`Apagar ${fx}`, `Turn off ${fx}`);
      });
    case 'setEffectParam':
    case 'setInputEffectParam':
    case 'setChannelEffectParam':
      return effect(cmd, project, (fx) => `${fx}: ${paramKeyLabel(EFFECT_PARAMS, cmd.key)}`);
    default:
      return null;
  }
}

/** «Orbit EQ» se dice «EQ»: el apellido lo llevan todos. */
const short = (kind: Parameters<typeof effectLabel>[0]): string => effectLabel(kind).replace(/^Orbit /, '');
const of = (what: string, who: string): string => tr(`${what} de ${who}`, `${what} of ${who}`);
const on = (what: string, who: string): string => tr(`${what} en ${who}`, `${what} on ${who}`);

function named(name: string | undefined, phrase: (name: string) => string | null): string | null {
  return name ? phrase(name) : null;
}

/** Un solo ajuste se dice por su nombre; varios a la vez, no. */
function patched(patch: object, name: string | undefined): string | null {
  const entries = Object.entries(patch);
  if (!name || entries.length !== 1) return null;
  const [key, value] = entries[0]!;
  switch (key) {
    case 'volume':
    case 'pan':
    case 'stereoWidth':
    case 'eqLow':
    case 'eqMid':
    case 'eqHigh':
      return of(mixParamLabel(key), name);
    case 'mute':
    case 'muted':
      return value ? tr(`Silenciar ${name}`, `Mute ${name}`) : tr(`Quitar el silencio a ${name}`, `Unmute ${name}`);
    case 'solo':
      return value ? tr(`Solo ${name}`, `Solo ${name}`) : tr(`Quitar el solo a ${name}`, `Unsolo ${name}`);
    case 'name':
      return tr(`Renombrar ${name} a «${String(value)}»`, `Rename ${name} to “${String(value)}”`);
    case 'color':
      return of(tr('Color', 'Color'), name);
    default:
      return null;
  }
}

function owner(at: ChainRef, project: Project): string | undefined {
  return at.chain === 'channel' ? project.channels[at.channelId]?.name : project.mixer[at.trackIndex]?.name;
}

function effect(cmd: SlotCommand, project: Project, phrase: (fx: string) => string): string | null {
  const place = slotOfCommand(project, cmd);
  return named(owner(chainOfCommand(cmd), project), (n) => (place ? phrase(on(short(place.slot.kind), n)) : null));
}

function automated(cmd: Extract<Command, { type: 'addClips' }>, project: Project): string | null {
  const [clip] = cmd.clips;
  if (cmd.clips.length !== 1 || clip?.kind !== 'automation' || !clip.target) return null;
  const { target } = clip;
  const what = (() => {
    switch (target.kind) {
      case 'transport':
        return mixParamLabel(target.param);
      case 'channelMix':
        return named(project.channels[target.channelId]?.name, (n) => of(mixParamLabel(target.param), n));
      case 'mixer':
        return named(project.mixer[target.trackIndex]?.name, (n) => of(mixParamLabel(target.param), n));
      case 'channel':
        return named(project.channels[target.channelId]?.name, (n) => of(paramKeyLabel(INSTRUMENT_PARAMS, target.param), n));
      case 'effect':
      case 'channelFx': {
        const at: ChainRef = target.kind === 'effect' ? { chain: 'insert', trackIndex: target.trackIndex } : { chain: 'channel', channelId: target.channelId };
        const slot = chainOf(project, at)[target.slotIndex];
        return named(owner(at, project), (n) => slot ? `${on(short(slot.kind), n)} (${paramKeyLabel(EFFECT_PARAMS, target.param)})` : null);
      }
    }
  })();
  return what && tr(`${what}, automatizado`, `${what}, automated`);
}
