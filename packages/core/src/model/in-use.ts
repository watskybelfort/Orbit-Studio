/**
 * El patrón y el canal en uso: LA regla, para todos.
 *
 * Qué patrón o qué canal se eligió es estado de la interfaz, no del proyecto, y
 * nadie lo limpia cuando deja de valer: al borrarlo, al abrir otro proyecto o
 * cuando lo borra alguien en la sala. Quien lo lea tiene que decidir qué hacer
 * con un id muerto, y once sitios lo decidían cada uno por su cuenta.
 *
 * La respuesta es siempre la misma: lo elegido si sigue existiendo y, si no, lo
 * primero de la lista que exista. No «lo primero con notas»: qué patrón enseñar
 * después de componer lo dice quien compone, eligiéndolo.
 *
 * Las dos admiten varias elecciones, de más a menos concreta: Exportar mira la
 * suya y luego la del rack; el Editor de canal, igual.
 */

import type { Id, Project } from './types';

type Chosen = Id | null | undefined;

function firstAlive(pool: Record<Id, unknown>, ids: Chosen[]): Id | undefined {
  return ids.find((id): id is Id => !!id && pool[id] !== undefined);
}

/** Patrón sobre el que se trabaja; `undefined` solo si el proyecto no tiene ninguno. */
export function patternInUse(
  project: Pick<Project, 'patterns' | 'patternOrder'>,
  ...chosen: Chosen[]
): Id | undefined {
  return firstAlive(project.patterns, [...chosen, ...project.patternOrder]);
}

/** Canal sobre el que se trabaja; `undefined` solo si el proyecto no tiene ninguno. */
export function channelInUse(
  project: Pick<Project, 'channels' | 'channelOrder'>,
  ...chosen: Chosen[]
): Id | undefined {
  return firstAlive(project.channels, [...chosen, ...project.channelOrder]);
}
