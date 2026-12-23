/** Alguien ha abierto el enlace de un beat: queda puesto, y suena al pulsar. */

import { abrirEnlace, leerEnlace } from '../compositor/enlace';
import type { Genero } from '../compositor/kits';
import type { Idioma } from '../datos/rutas';
import type { Beat } from '../estudio/beat';

/** Rechaza si no se entiende. Cada género se llama como en su botón de la página. */
export function beatDelEnlace(): Beat {
  const enlace = leerEnlace(location.hash);
  if (!enlace) throw new Error('El enlace no trae un beat.');
  const nombres = Object.fromEntries([...document.querySelectorAll<HTMLElement>('[data-genero]')].map((b) => [b.dataset.genero, b.textContent]));
  return abrirEnlace(enlace, nombres as Record<Genero, string>, document.documentElement.lang as Idioma);
}
