/**
 * Qué enseñar de un beat recién montado (V24-01).
 *
 * Un beat son unos treinta patrones y en pantalla se ve uno. Si nadie lo elige,
 * la interfaz se queda en el primero de la lista y el beat ni se ve ni suena.
 *
 * Cada patrón del compositor lleva UN canal, así que el patrón y el canal se
 * eligen juntos: la melodía del hook (o del drop) y, si el beat no lleva
 * melodía, el bajo o la parte con más notas. Elegirlos por separado —el patrón
 * con más notas, que casi siempre es el de los hats, y el canal de la melodía—
 * abriría el Piano Roll vacío.
 */

import type { Id, Project } from '@orbit/core';
import type { SectionKind } from '../pack-structure';
import { BEATS_PER_BAR, type BeatPlan, type PlanPart, type PlanPattern } from './compose';
import type { ComposerRole } from './genres';
import type { AppliedBeat } from './plan-commands';

/** Un patrón del beat con notas y el canal que las toca. */
export interface PartFocus {
  patternId: Id;
  channelId: Id;
}

export interface ComposeFocus extends PartFocus {
  /** Beat del proyecto donde empieza a sonar lo compuesto. */
  startBeat: number;
}

/** El que más notas tiene; `undefined` si ninguno tiene. */
function busiest(patterns: readonly PlanPattern[]): PlanPattern | undefined {
  return patterns.reduce<PlanPattern | undefined>(
    (best, p) => (p.notes.length > (best?.notes.length ?? 0) ? p : best),
    undefined,
  );
}

/**
 * El patrón que mejor cuenta una parte: el del primer hook (el último suele ser
 * una vuelta más cargada), el del primer drop o el que más notas tenga.
 */
function mainPattern(plan: BeatPlan, part: PlanPart): PlanPattern | undefined {
  const playingIn = (kind: SectionKind): PlanPattern | undefined => {
    for (const s of plan.sections) {
      if (s.kind !== kind) continue;
      const heard = part.clips.filter((c) => c.startBar < s.startBar + s.bars && c.startBar + c.bars > s.startBar);
      const found = busiest(part.patterns.filter((p) => heard.some((c) => c.patternId === p.id)));
      if (found) return found;
    }
    return undefined;
  };
  return playingIn('hook') ?? playingIn('drop') ?? busiest(part.patterns);
}

/** Dónde mirar una parte del beat; `null` si no tiene notas o ya no se montó. */
export function focusOnPart(plan: BeatPlan, applied: AppliedBeat, role: ComposerRole): PartFocus | null {
  const part = plan.parts.find((p) => p.role === role);
  const mounted = applied.parts.find((p) => p.role === role);
  const pattern = part && mainPattern(plan, part);
  const patternId = pattern && mounted?.patterns[pattern.id];
  return patternId ? { patternId, channelId: mounted!.channelId } : null;
}

/** Dónde mirar el beat entero, y desde qué beat suena. */
export function focusAfterCompose(
  project: Pick<Project, 'timeSig'>,
  plan: BeatPlan,
  applied: AppliedBeat,
): ComposeFocus | null {
  const notes = (part: PlanPart): number => mainPattern(plan, part)?.notes.length ?? 0;
  const byNotes = [...plan.parts].sort((a, b) => notes(b) - notes(a)).map((p) => p.role);
  for (const role of ['melody', 'bass', ...byNotes] as ComposerRole[]) {
    const focus = focusOnPart(plan, applied, role);
    if (focus) return { ...focus, startBeat: applied.startBar * (project.timeSig?.num ?? BEATS_PER_BAR) };
  }
  return null;
}
