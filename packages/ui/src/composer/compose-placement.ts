/**
 * Dónde se monta un beat compuesto, y qué le cambió al proyecto.
 *
 * Crítico externo C-08: el arreglo se añadía junto al trabajo existente sin
 * preguntar, y el tempo y la tonalidad del tema cambiaban sin decirlo. Aquí,
 * en puro:
 *
 * - `placePlan`: los comandos del beat detrás de lo que hay (lo de siempre) o
 *   en un ARREGLO NUEVO, que se crea y se activa en el mismo `batch` (un solo
 *   deshacer). `planToCommands` solo lee el proyecto, así que se le pasa una
 *   vista con el arreglo nuevo ya activo: crea sus pistas allí y empieza en el
 *   compás 0.
 * - `projectChanges`: qué cambió de tempo y tonalidad, para decirlo en la
 *   línea de estado.
 */

import { newId, projectKeyLabel, tr, type Arrangement, type Project, type ProjectKey } from '@orbit/core';
import { planToCommands, type BeatPlan, type PlanCommands } from '@orbit/sound-library';
import type { PlacementChoice } from './composer-form';

/** Los comandos de un plan, colocados donde pidió el usuario. */
export function placePlan(
  project: Project,
  plan: BeatPlan,
  placement: PlacementChoice,
  hasContent: boolean,
  arrangementName: string,
  setGenre: boolean,
  older: boolean,
  makeId: () => string = newId,
): PlanCommands & { arrangement: Arrangement | null } {
  if (placement !== 'new-arrangement' || !hasContent) {
    return { ...planToCommands(project, plan, { setGenre, older }), arrangement: null };
  }
  const arrangement: Arrangement = { id: makeId(), name: arrangementName };
  const view: Project = {
    ...project,
    activeArrangementId: arrangement.id,
    arrangements: { ...project.arrangements, [arrangement.id]: arrangement },
    arrangementOrder: [...project.arrangementOrder, arrangement.id],
  };
  const placed = planToCommands(view, plan, { startBar: 0, setGenre, older });
  return {
    ...placed,
    commands: [
      { type: 'addArrangement', arrangement },
      { type: 'setActiveArrangement', arrangementId: arrangement.id },
      ...placed.commands,
    ],
    arrangement,
  };
}

/** Nombre del arreglo nuevo: «Arreglo N · Trap». */
export function newArrangementName(project: Pick<Project, 'arrangementOrder'>, genreName: string): string {
  const n = project.arrangementOrder.length + 1;
  return tr(`Arreglo ${n} · ${genreName}`, `Arrangement ${n} · ${genreName}`);
}

/** Lo que componer le cambió al proyecto (tempo, tonalidad), en frases, y si el beat quedó en otra. */
export function projectChanges(
  before: { tempo: number; key: ProjectKey | undefined },
  after: { tempo: number; key: ProjectKey | undefined },
  beat?: Pick<BeatPlan, 'keyRoot' | 'scaleName'>,
): string[] {
  const out: string[] = [];
  if (Math.abs(before.tempo - after.tempo) > 1e-6) {
    out.push(tr(`Tempo del proyecto: ${Math.round(before.tempo)} → ${Math.round(after.tempo)} BPM.`, `Project tempo: ${Math.round(before.tempo)} → ${Math.round(after.tempo)} BPM.`));
  }
  const b = before.key;
  const a = after.key;
  if (a && (!b || b.root !== a.root || b.scale !== a.scale)) {
    out.push(
      b
        ? tr(`Tonalidad del tema: ${projectKeyLabel(b)} → ${projectKeyLabel(a)}.`, `Song key: ${projectKeyLabel(b)} → ${projectKeyLabel(a)}.`)
        : tr(`Tonalidad del tema: ${projectKeyLabel(a)} (la fijó el compositor).`, `Song key: ${projectKeyLabel(a)} (set by the composer).`),
    );
  }
  if (a && beat && (a.root !== beat.keyRoot || a.scale !== beat.scaleName)) {
    const beatKey = projectKeyLabel({ root: beat.keyRoot, scale: beat.scaleName, source: 'composer' });
    out.push(tr(`El beat va en ${beatKey} y el tema sigue en ${projectKeyLabel(a)}.`, `The beat is in ${beatKey} and the song stays in ${projectKeyLabel(a)}.`));
  }
  return out;
}
