/**
 * Un beat de la página: el proyecto de Orbit y lo que hace falta para tocarlo y
 * para pintarlo. El de la portada sale de una plantilla de la app; los demás, del
 * compositor.
 */

import { type Command, createProjectFromTemplate, PROJECT_TEMPLATES, ProjectStore, type Project, type ProjectKey } from '@orbit/core';
import type { PlayMode } from '@orbit/engine';
import { COMPAS, type Partes, partesDe } from '../anillo/compas';

export const PLANTILLA = 'trap';

/** La plantilla no dice su tonalidad, y todas sus notas son de Fa menor. Sin decirla, el afinador iría a la nota más cercana de las doce. */
export const TONO: ProjectKey = { root: 5, scale: 'Menor natural', source: 'manual' };

/** Un sonido que el motor tiene que tener antes de que el beat suene. */
export interface Muestra {
  /** Con el que lo pide el proyecto. */
  id: string;
  url: string;
}

export interface Beat {
  nombre: string;
  proyecto: Project;
  modo: PlayMode;
  /** Lo que tarda en dar la vuelta, en beats. */
  largo: number;
  partes: Partes;
  muestras: readonly Muestra[];
}

/**
 * La misma mesa de mezclas para todos los beats de la página. El motor funde la
 * cadena de efectos de una pista cuando la reconoce por su id; si no, la corta, y
 * al cambiar de beat se oye un clic (test/estudio.test.ts). Se llama con el
 * proyecto recién hecho, antes de darlo a nadie.
 */
export function mesaComun(proyecto: Project): Project {
  proyecto.mixer.forEach((pista, i) => { pista.id = `mesa-${i}`; });
  return proyecto;
}

/** Con `vacio`, el mismo kit y el mismo tempo pero sin una nota: se llena a mano. */
export function beatDePortada(vacio = false): Beat {
  const store = new ProjectStore(mesaComun(createProjectFromTemplate(PLANTILLA)));
  store.dispatch({ type: 'setProjectKey', key: TONO });
  const proyecto = store.project;
  const patternId = proyecto.patternOrder[0]!;
  if (vacio) {
    for (const [channelId, notas] of Object.entries(proyecto.patterns[patternId]!.notes)) {
      if (notas.length) store.dispatch({ type: 'removeNotes', patternId, channelId, noteIds: notas.map((n) => n.id) });
    }
  }
  return {
    nombre: PROJECT_TEMPLATES.find((t) => t.id === PLANTILLA)!.name,
    proyecto,
    modo: { mode: 'pattern', patternId },
    largo: COMPAS,
    partes: partesDe(proyecto),
    muestras: [],
  };
}

/** Donde canta quien abre el micro: la última pista de la mesa, que ningún beat usa. Lo que lleva lo pone `voz/pista.ts`. */
export const pistaDeVoz = (proyecto: Project): number => proyecto.mixer.length - 1;

/** La deja como estaba: el beat no se queda con efectos de una voz que ya no está. */
export function quitarVoz(proyecto: Project): Command {
  const trackIndex = pistaDeVoz(proyecto);
  const puestos = proyecto.mixer[trackIndex]!.slots.flatMap((s, slotIndex): Command[] => (s ? [{ type: 'setEffect', trackIndex, slotIndex, slot: null }] : []));
  return { type: 'batch', label: 'Voz', commands: [{ type: 'setInputEffect', trackIndex, slotIndex: 0, slot: null }, ...puestos] };
}

/** Una copia del proyecto sin la pista de voz (el `store` escribe en el que se le da, y ese puede estar sonando): para guardarlo, o para volver a él con el micro ya cerrado. */
export function sinVoz(proyecto: Project): Project {
  const store = new ProjectStore(structuredClone(proyecto));
  store.dispatch(quitarVoz(proyecto));
  return store.project;
}
