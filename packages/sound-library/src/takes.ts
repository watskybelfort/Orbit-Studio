/**
 * Id y nombre de cada grabación (toma) de una entrada de la librería.
 *
 * Viven aquí y no en `index.ts` porque los usan también los que `index.ts`
 * reexporta —el índice de fábrica del compositor, `composer/factory-index.ts`,
 * que los llama al cargarse—: importarlos del índice sería un ciclo.
 *
 * El nombre importa porque el `SampleRef` del proyecto se queda con el del
 * PRIMERO que registra la toma, y la comparten a propósito el browser y el
 * compositor (mismo id): con dos nombres distintos («Piano Suave 48 (pp)» y
 * «Piano Suave C3 p»), buscarla por nombre (`set_keymap`, `learn_style`)
 * dependía de quién llegó antes (auditoría 2026-12-17, puente, hallazgo 18).
 */

import { midiNoteName } from '@orbit/core';
import type { SoundEntry, SoundSample } from './types';

/**
 * Id con el que se sube al kernel una grabación concreta de una entrada.
 *
 * La principal conserva el id de la entrada, y eso no es un detalle: los
 * proyectos guardados apuntan a ese id, y las audiciones y los clips de audio
 * lo usan tal cual. Solo las grabaciones ADICIONALES estrenan id, y para el
 * pack de fábrica es su ruta sin extensión — exactamente la convención de ids
 * que el manifest ya usaba.
 */
export function sampleIdFor(entry: Pick<SoundEntry, 'id' | 'file'>, file: string): string {
  if (file === entry.file) return entry.id;
  const stem = file.replace(/\.[a-z0-9]+$/i, '');
  // Los packs generados y las carpetas del usuario llevan su esquema en el id;
  // colgar de él conserva el esquema y no puede chocar con el pack de fábrica.
  return entry.id.startsWith('user:') || entry.id.startsWith('pack:')
    ? `${entry.id}#${stem}`
    : stem;
}

/**
 * Cómo se llama la capa de fuerza de una grabación: `p`, `mf` o `f`.
 *
 * En la lista de zonas del editor, seis filas que pongan "Piano Suave C4" no
 * dicen nada: hay dos por altura y hay que poder separarlas. Se nombra por el
 * CENTRO de la franja y con la notación de siempre, que la sabe leer
 * cualquiera que haya tocado un instrumento — y que sigue valiendo el día que
 * las capas sean tres y no dos.
 *
 * `undefined` cuando la grabación cubre la fuerza entera: entonces no es una
 * capa de nada y ponerle apellido solo estorbaría.
 */
export function dynamicLabel(sample: SoundSample): string | undefined {
  const bajo = sample.velLow ?? 0;
  const alto = sample.velHigh ?? 1;
  if (bajo <= 0 && alto >= 1) return undefined;
  const centro = (bajo + alto) / 2;
  if (centro < 1 / 3) return 'p';
  return centro < 2 / 3 ? 'mf' : 'f';
}

/**
 * Cómo se llama una grabación: la principal, con el nombre del sonido a secas;
 * las demás, con su nota y, si el instrumento trae capas de fuerza, su marca
 * de dinámica («Piano Suave Do4 p»). Seis filas que pusieran «Piano Suave» no
 * dicen nada, y seis que pusieran «Piano Suave Do4» dicen la mitad, porque hay
 * dos por nota. Es el nombre del browser; el compositor usa el mismo.
 */
export function takeName(entry: Pick<SoundEntry, 'id' | 'name' | 'file'>, sample: SoundSample): string {
  if (sampleIdFor(entry, sample.file) === entry.id) return entry.name;
  const nota = midiNoteName(sample.rootMidi);
  const capa = dynamicLabel(sample);
  return capa === undefined ? `${entry.name} ${nota}` : `${entry.name} ${nota} ${capa}`;
}
