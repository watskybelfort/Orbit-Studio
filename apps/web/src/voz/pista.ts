/**
 * La pista de voz de la página: el afinador en la entrada y la cadena vocal de
 * la app detrás. Va en la última pista de la mesa, que ningún beat usa, y se pone
 * y se quita con los comandos de siempre.
 */

import { autotuneKeyParams, type Command, defaultEffectParams, type EffectSlot, type Project, ProjectStore } from '@orbit/core';
import type { ToKernel } from '@orbit/engine';
import { STRENGTH_KEYS, strengthParams } from '../../../../packages/ui/src/editors/autotune/simple-model';
import { vocalChainPlan } from '../../../../packages/ui/src/editors/mixer/vocal-chain';
import type { Beat } from '../estudio/beat';

/** El id del afinador, siempre el mismo: al cambiar de beat, el motor sigue con el que ya está afinando. */
export const AFINADOR = 'afinador';

export interface Ajuste {
  /** La misma escala que la app: 0, casi nada; 100, robot. */
  fuerza: number;
  afinado: boolean;
}

export const pistaDeVoz = (proyecto: Project): number => proyecto.mixer.length - 1;

/** Las perillas del afinador. «Sin afinar» lo deja oyendo sin corregir: así se sigue viendo tu nota. */
export function perillas(proyecto: Pick<Project, 'key'>, { fuerza, afinado }: Ajuste): Record<string, number> {
  const p = { ...defaultEffectParams('autotune'), ...autotuneKeyParams(proyecto.key), ...strengthParams(fuerza) };
  return afinado ? p : { ...p, amount: 0 };
}

/** Cambia lo que corrige, sin tocar el tono: el comando y lo que hay que decirle al motor. */
export function comandoDeAjuste(proyecto: Project, ajuste: Ajuste): { comando: Command; valores: ToKernel[] } {
  const trackIndex = pistaDeVoz(proyecto);
  const p = perillas(proyecto, ajuste);
  const pares = STRENGTH_KEYS.map((key) => ({ trackIndex, slotIndex: 0, key, value: p[key]! }));
  return {
    comando: { type: 'batch', label: 'Voz', commands: pares.map((par): Command => ({ type: 'setInputEffectParam', ...par })) },
    valores: pares.map((par): ToKernel => ({ type: 'inputEffectParam', ...par })),
  };
}

/** Pone la pista: afinador en la entrada, y ecualizador, compresor, delay y reverb de la cadena «Trap» de la app. */
export function ponerVoz(proyecto: Project, ajuste: Ajuste): Command {
  const trackIndex = pistaDeVoz(proyecto);
  const slot: EffectSlot = { id: AFINADOR, kind: 'autotune', enabled: true, mix: 1, params: perillas(proyecto, ajuste) };
  const cadena = vocalChainPlan('trap', proyecto).items.filter((i) => i.kind !== 'autotune');
  return {
    type: 'batch',
    label: 'Voz',
    commands: [
      { type: 'setInputEffect', trackIndex, slotIndex: 0, slot },
      ...cadena.map(({ kind, params, mix }, slotIndex): Command => ({ type: 'setEffect', trackIndex, slotIndex, slot: { id: `voz-${kind}`, kind, enabled: true, mix, params } })),
    ],
  };
}

/** La deja como estaba: el beat no se queda con efectos de una voz que ya no está. */
export function quitarVoz(proyecto: Project): Command {
  const trackIndex = pistaDeVoz(proyecto);
  const puestos = proyecto.mixer[trackIndex]!.slots.flatMap((s, slotIndex): Command[] => (s ? [{ type: 'setEffect', trackIndex, slotIndex, slot: null }] : []));
  return { type: 'batch', label: 'Voz', commands: [{ type: 'setInputEffect', trackIndex, slotIndex: 0, slot: null }, ...puestos] };
}

/** Un beat que llega con el micro abierto trae ya su pista de voz, en su tonalidad. */
export function conVoz(beat: Beat, ajuste: Ajuste): Beat {
  const store = new ProjectStore(beat.proyecto);
  store.dispatch(ponerVoz(store.project, ajuste));
  return { ...beat, proyecto: store.project };
}
