/**
 * Qué entiende cada versión de Orbit de lo que viaja por una sala (90 §8.2).
 *
 * En una sala puede haber gente con versiones distintas, y la vieja RECHAZA lo que
 * no conoce: un comando de un tipo nuevo, o un campo nuevo en un parche, que además
 * se lleva por delante el lote entero. El otro se queda sin el cambio y nadie se
 * entera. Por eso cada cliente y el servidor dicen su `COMMANDS_VERSION`, la sala
 * trabaja con la más baja, y aquí está lo que se hace con cada comando.
 *
 * Al añadir algo que una versión publicada no entiende: se sube `COMMANDS_VERSION`
 * (una vez por versión de Orbit) y se apunta en su tabla, y si es un comando se
 * escribe cómo se dice con los de antes. `command-version.test.ts` lo comprueba
 * contra la v3.24 de verdad. Y antes que nada: lo que quepa en `params`, en
 * `params`; eso lo aceptan y lo conservan todas.
 */

import { applyCommand, type Command } from './commands';
import { sameChain } from './effect-chain';
import { tr } from './i18n';
import { EFFECT_LABELS } from './model/params';
import { chainOf, type ChainRef } from './model/slot-ref';
import type { EffectSlot, Project } from './model/types';

/** La de este Orbit. 1 es la de las que no dicen cuál es la suya: hasta la 4.0.0. */
export const COMMANDS_VERSION = 2;

/** Comandos que no estaban en la 1. Cada uno necesita su traducción en `olderMove` o una como ella. */
const NEW_TYPES: Partial<Record<Command['type'], number>> = { moveEffect: 2 };

/** Campos de un parche que no estaban en la 1. Al hablar con ella se quedan fuera. */
const NEW_FIELDS: Partial<Record<Command['type'], Record<string, number>>> = { setMeta: { genre: 2 } };

/** Los efectos que conoce la 1. La v3.24 guarda uno de otro tipo, pero al abrirlo se le queda la app en blanco. */
const FIRST_EFFECTS: ReadonlySet<string> = new Set([
  'eq', 'compressor', 'limiter', 'reverb', 'convolver', 'vinyl', 'delay', 'chorus', 'flanger', 'phaser',
  'distortion', 'bitcrush', 'autofilter', 'gate', 'stereo', 'analyzer', 'autotune', 'plugin',
]);

/** Desde qué versión se puede usar un efecto en una sala. */
export const effectVersion = (kind: string): number => (FIRST_EFFECTS.has(kind) ? 1 : 2);

/** Los efectos que `cmd` mete en el proyecto. */
function effectsPut(cmd: Command): EffectSlot[] {
  switch (cmd.type) {
    case 'setEffect':
    case 'setInputEffect':
    case 'setChannelEffect':
      return cmd.slot ? [cmd.slot] : [];
    case 'addChannel':
    case 'restoreChannel':
      return (cmd.channel.fx ?? []).filter((slot) => slot !== null);
    case 'patchChannel':
      return (cmd.patch.fx ?? []).filter((slot) => slot !== null);
    case 'batch':
      return cmd.commands.flatMap(effectsPut);
    default:
      return [];
  }
}

/** Los campos de `cmd` que una sala de esa versión no conoce. */
const unknownFields = (cmd: Command, version: number): string[] =>
  Object.entries(NEW_FIELDS[cmd.type] ?? {})
    .filter(([field, since]) => since > version && 'patch' in cmd && Object.hasOwn(cmd.patch, field))
    .map(([field]) => field);

/** ¿Lo entiende tal cual una sala de esa versión? */
export function understood(cmd: Command, version: number): boolean {
  if (cmd.type === 'batch') return cmd.commands.every((sub) => understood(sub, version));
  if ((NEW_TYPES[cmd.type] ?? 1) > version || unknownFields(cmd, version).length > 0) return false;
  return effectsPut(cmd).every((slot) => effectVersion(slot.kind) <= version);
}

/** Por qué `cmd` no se puede usar en una sala de esa versión, para decirlo. null = se puede, tal cual o traducido. */
export function roomRefusal(cmd: Command, version: number): string | null {
  const slot = effectsPut(cmd).find(({ kind }) => effectVersion(kind) > version);
  if (!slot) return null;
  const name = EFFECT_LABELS[slot.kind] ?? slot.kind;
  return tr(
    `Alguien de la sala tiene una versión anterior de Orbit y no puede usar «${name}».`,
    `Someone in the room has an older version of Orbit and can't use “${name}”.`,
  );
}

/** Lo que se manda a una sala vieja, y su inverso. */
export interface OlderCommand {
  cmd: Command;
  inverse: Command;
}

/**
 * `cmd` dicho con lo que entiende una sala de esa versión, con el mismo resultado.
 * null = no queda nada que mandar. `project` es el de DESPUÉS de aplicarlo, e
 * `inverse` lo que devolvió: es como lo tiene quien escucha al store.
 */
export function forVersion(cmd: Command, inverse: Command, project: Project, version: number): OlderCommand | null {
  if (understood(cmd, version)) return { cmd, inverse };
  const plain = withoutUnknownFields(cmd, version);
  if (plain === null) return null;
  if (understood(plain, version)) return { cmd: plain, inverse };
  // Con un comando que no conoce hay que volver a antes y rehacerlo paso a paso: los
  // de un lote pueden ir a lo que dejó el anterior.
  const work = structuredClone(project);
  applyCommand(work, structuredClone(inverse));
  const undo: Command[] = [];
  const apply = (sub: Command): Command => {
    undo.unshift(applyCommand(work, structuredClone(sub)));
    return sub;
  };
  const steps = (sub: Command): Command[] => {
    if (sub.type === 'batch') return sub.commands.flatMap(steps);
    return sub.type === 'moveEffect' ? olderMove(work, sub).map(apply) : [apply(sub)];
  };
  const commands = steps(plain);
  const label = plain.type === 'batch' && plain.label !== undefined ? { label: plain.label } : null;
  return { cmd: { type: 'batch', ...label, commands }, inverse: { type: 'batch', ...label, commands: undo } };
}

function withoutUnknownFields(cmd: Command, version: number): Command | null {
  if (cmd.type === 'batch') {
    const commands = cmd.commands.map((sub) => withoutUnknownFields(sub, version)).filter((sub) => sub !== null);
    return commands.length > 0 ? { ...cmd, commands } : null;
  }
  const gone = unknownFields(cmd, version);
  if (gone.length === 0) return cmd;
  const patch = Object.fromEntries(Object.entries((cmd as { patch: object }).patch).filter(([field]) => !gone.includes(field)));
  return Object.keys(patch).length > 0 ? ({ ...cmd, patch } as Command) : null;
}

const SET = { insert: 'setEffect', input: 'setInputEffect', channel: 'setChannelEffect' } as const;

/**
 * Mover un efecto, dicho con «pon» y «quita»: primero se vacían los huecos que
 * cambian y luego se llenan, así que nunca hay dos efectos con el mismo id. Por
 * número de hueco, sin id: es como lo lee la versión 1.
 */
function olderMove(project: Project, cmd: Extract<Command, { type: 'moveEffect' }>): Command[] {
  const chains: ChainRef[] = cmd.into && !sameChain(cmd.at, cmd.into) ? [cmd.at, cmd.into] : [cmd.at];
  const before = chains.map((at) => [...chainOf(project, at)]);
  const back = applyCommand(project, structuredClone(cmd));
  const after = chains.map((at) => [...chainOf(project, at)]);
  applyCommand(project, back);
  const empty: Command[] = [];
  const fill: Command[] = [];
  chains.forEach((at, c) => {
    const size = Math.max(before[c]!.length, after[c]!.length);
    // La cadena desaparece del proyecto si quien la vacía lo dice (`dropFx`, `dropInputs`).
    const gone = after[c]!.length === 0 && at.chain !== 'insert' ? { [at.chain === 'channel' ? 'dropFx' : 'dropInputs']: true } : null;
    const owner = at.chain === 'channel' ? { channelId: at.channelId } : { trackIndex: at.trackIndex };
    for (let slotIndex = 0; slotIndex < size; slotIndex++) {
      const was = before[c]![slotIndex] ?? null;
      const is = after[c]![slotIndex] ?? null;
      if (was?.id === is?.id) continue;
      const put = (slot: EffectSlot | null): Command =>
        ({ type: SET[at.chain], ...owner, slotIndex, slot: structuredClone(slot), ...(slot ? null : gone) }) as Command;
      if (was) empty.push(put(null));
      if (is) fill.push(put(is));
    }
  });
  return [...empty, ...fill];
}
