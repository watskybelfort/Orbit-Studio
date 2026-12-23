/** Del proyecto a las siete filas de la Playlist de la página: qué notas toca cada una, en un trazo de SVG. */

import type { Project } from '@orbit/core';
import { COMPAS, type Fuente, notasDe, type Partes } from '../anillo/compas';

/** De arriba abajo. `orden`: en cuál se imprimen, que es como se construye un beat. */
export const FILAS = [
  { papel: 'bombo', orden: 0 },
  { papel: 'caja', orden: 2 },
  { papel: 'hats', orden: 3 },
  { papel: 'perc', orden: 4 },
  { papel: 'bajo', orden: 1 },
  { papel: 'acordes', orden: 5 },
  { papel: 'melodia', orden: 6 },
] as const;
export type Papel = (typeof FILAS)[number]['papel'];

/** Lo que enseña la Playlist: cuatro compases. Un beat más corto se repite. */
export const LARGO = 4 * COMPAS;
/** Lo que se dibuja de un golpe, en beats: lo que dura no dice nada. */
const GOLPE = 0.13;
/** Con menos tonos que estos, una melodía de dos notas ocuparía la fila entera. */
const TONOS = 7;

const fuenteDe = (p: Partes, papel: Papel): Fuente | null | undefined =>
  ({ bombo: p.golpes[0], caja: p.golpes[1], hats: p.golpes[2], bajo: p.bajo, perc: p.perc, acordes: p.acordes, melodia: p.melodia })[papel];

const n2 = (x: number) => Math.round(x * 100) / 100;

/** Las notas de una fila, en una caja de `LARGO` por 1. Vacío si no hay quien la toque. Los golpes crecen con su fuerza; las notas suben con su tono. */
export function trazoDe(proyecto: Project, partes: Partes, papel: Papel, largo: number): string {
  const notas = notasDe(proyecto, fuenteDe(partes, papel) ?? null).filter((n) => n.start < largo);
  if (!notas.length) return '';
  const golpes = papel === 'bombo' || papel === 'caja' || papel === 'hats' || papel === 'perc';
  const teclas = notas.map((n) => n.key);
  const alto = Math.max(TONOS, Math.max(...teclas) - Math.min(...teclas) + 1);
  const techo = (Math.max(...teclas) + Math.min(...teclas) + alto - 1) / 2;
  let d = '';
  for (let de = 0; de < LARGO; de += largo) {
    for (const n of notas) {
      const h = golpes ? 0.25 + 0.75 * n.velocity : 1 / alto;
      const y = golpes ? (1 - h) / 2 : (techo - n.key) / alto;
      const w = golpes ? GOLPE : Math.max(GOLPE, Math.min(n.duration, largo - n.start) - 0.04);
      d += `M${n2(de + n.start)} ${n2(y)}h${n2(w)}v${n2(h)}h${n2(-w)}z`;
    }
  }
  return d;
}
