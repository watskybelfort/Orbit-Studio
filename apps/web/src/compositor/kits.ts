/**
 * Las baterías grabadas de los géneros urbanos: qué golpes puede pedir el
 * compositor y dónde los sirve la web. Salen de los mismos preajustes que usa la
 * app; al construir se hornean en FLAC (herramientas/sonidos.ts), que no mueve ni
 * una muestra y pesa la mitad que el WAV.
 */

import { takesOf } from '../../../../packages/sound-library/src/composer/drum-takes';
import { factorySound } from '../../../../packages/sound-library/src/composer/factory-index';
import { resolvePreset } from '../../../../packages/sound-library/src/composer/genres';

/** Los seis de la página, en su orden. */
export const GENEROS = ['trap', 'reggaeton', 'neoperreo', 'boombap', 'techno', 'rave'] as const;
export type Genero = (typeof GENEROS)[number];

export const urlDeSonido = (id: string): string => `/sonidos/${id}.flac`;

/** Todos los golpes que puede llegar a pedir un beat de la página, y su archivo en la fábrica. */
export function golpesDeFabrica(): { id: string; archivo: string }[] {
  const ids = new Set<string>();
  for (const genero of GENEROS) {
    const { drumKit, drums } = resolvePreset(genero);
    for (const id of [...Object.values(drumKit ?? {}).flatMap((x) => x ?? []), ...(drums.kickLayer ? [drums.kickLayer] : [])]) {
      ids.add(id);
      for (const toma of takesOf(id)) ids.add(toma.id);
    }
  }
  return [...ids].map((id) => ({ id, archivo: factorySound(id)!.file }));
}
