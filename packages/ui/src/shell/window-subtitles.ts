/**
 * Subtítulos de las ventanas cuyo nombre no dice qué son.
 *
 * «Orbit Nova» y «Orbit Prisma» son nombres de marca: en el menú Ver, al lado
 * de «Channel Rack» y «Mixer», no explican que uno es un sintetizador y el otro
 * un instrumento de preajustes. El subtítulo sale al lado del nombre, más tenue,
 * donde se elige una ventana entre todas —el menú Ver y el de Crear, campo
 * `subtitle` de `MenuItem`— y en los textos que nombran la ventana de pasada
 * (`windowLabelWithSubtitle`). El NOMBRE sigue saliendo de `window-catalog.ts`
 * y es el mismo en todas partes (título de la ventana, paleta, atajos).
 *
 * Módulo puro: sin React ni stores.
 */

import { tr } from '@orbit/core';
import type { WindowId } from '../state/ui';
import { windowName } from './window-catalog';

export const WINDOW_SUBTITLES: Readonly<Partial<Record<WindowId, string>>> = {
  nova: tr('sintetizador', 'synthesizer'),
  prisma: tr('instrumento de preajustes', 'preset instrument'),
  liveView: tr('lanzar patrones en vivo', 'launch patterns live'),
};

/** «Orbit Nova · sintetizador»; el nombre solo si la ventana no lleva subtítulo. */
export function windowLabelWithSubtitle(id: WindowId): string {
  const subtitle = WINDOW_SUBTITLES[id];
  return subtitle ? `${windowName(id)} · ${subtitle}` : windowName(id);
}
