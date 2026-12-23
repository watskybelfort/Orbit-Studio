/**
 * El beat de la portada, tal como sale de la app: la plantilla «Trap» de
 * `core`. Se lee al pintar la página, así que el anillo ya sabe qué dibujar
 * antes de que llegue el motor.
 */

import { createProjectFromTemplate, PROJECT_TEMPLATES } from '@orbit/core';
import { leerCompas } from '../anillo/compas';

export const PLANTILLA = 'trap';

const proyecto = createProjectFromTemplate(PLANTILLA);

export const BEAT = {
  nombre: PROJECT_TEMPLATES.find((t) => t.id === PLANTILLA)!.name,
  tempo: proyecto.tempo,
  compas: leerCompas(proyecto),
};
