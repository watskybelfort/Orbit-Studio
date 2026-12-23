/**
 * Los efectos cambian de sitio, y lo que apunta a ellos los sigue (PLG-06).
 */

import type { Command } from './commands';
import { staleSlotRefs } from './model/slot-ref';
import type { ParamRef, Project } from './model/types';

/**
 * ¿`cmd` cambia de sitio algún efecto (`moves`), o trae destinos que apuntan a
 * uno (`refs`)? null = ni lo uno ni lo otro, que es casi siempre.
 */
export function touchesSlots(cmd: Command): 'moves' | 'refs' | null {
  const points = (ref: ParamRef | undefined): boolean => ref?.kind === 'effect' || ref?.kind === 'channelFx';
  switch (cmd.type) {
    case 'setEffect':
    case 'setChannelEffect':
    case 'setInputEffect':
    case 'moveEffectToInput':
    case 'moveInputToEffect':
    case 'usePrintedTake':
      return 'moves';
    case 'patchChannel':
      return cmd.patch.fx === undefined ? null : 'moves';
    case 'addClips':
    case 'restoreClips':
      return cmd.clips.some((clip) => points(clip.target)) ? 'refs' : null;
    case 'patchClips':
      return cmd.patches.some((patch) => points(patch.target)) ? 'refs' : null;
    case 'addLfos':
    case 'restoreLfos':
      return cmd.lfos.some((lfo) => points(lfo.target)) ? 'refs' : null;
    case 'patchLfo':
      return points(cmd.patch.target) ? 'refs' : null;
    case 'batch': {
      const found = cmd.commands.map(touchesSlots);
      return found.includes('moves') ? 'moves' : found.includes('refs') ? 'refs' : null;
    }
    default:
      return null;
  }
}

/** Los comandos que ponen al día las curvas y los LFO: el id de su efecto y el hueco en el que está. */
export function slotRefCommands(project: Project): Command[] {
  const { clips, lfos } = staleSlotRefs(project);
  return [
    ...(clips.length > 0 ? [{ type: 'patchClips', patches: clips } as const] : []),
    ...lfos.map(({ id, target }) => ({ type: 'patchLfo', lfoId: id, patch: { target } }) as const),
  ];
}
