/**
 * Un beat dentro de una dirección: `#beat=techno.1k9x2f..000000000000.000000000000`.
 *
 * El género, la semilla del beat, la de su melodía si se pidió otra, y qué golpes
 * del anillo se han puesto y quitado (48 pasos, 48 bits). El navegador no manda
 * al servidor lo que va detrás de la almohadilla.
 *
 * Es una entrada que escribe cualquiera: solo vale si casa entera, de ella solo
 * salen un género de la lista y números, y nada llega nunca al HTML.
 */

import { newId, type Project, ProjectStore } from '@orbit/core';
import { COMPAS, comandoDeGolpe, notasDe, type Partes } from '../anillo/compas';
import { PASOS } from '../anillo/geometria';
import type { Idioma } from '../datos/rutas';
import { type Beat, beatDePortada } from '../estudio/beat';
import { componer, compuestoDe, otraMelodia } from './componer';
import { GENEROS, type Genero } from './kits';

const CLAVE = '#beat=';
/** El de la portada, que no sale del compositor. */
const PORTADA = 'orbit';
const HUECOS = 3 * PASOS;
const SEMILLA = '([0-9a-z]{1,6})';
const FORMA = new RegExp(`^${CLAVE}(${[PORTADA, ...GENEROS].join('|')})\\.${SEMILLA}\\.${SEMILLA}?\\.([0-9a-f]{12})\\.([0-9a-f]{12})$`);
const TOPE = 2 ** 31;

export interface Enlace {
  genero: Genero | null;
  semilla: number;
  melodia: number | null;
  puestos: bigint;
  quitados: bigint;
}

export function leerEnlace(hash: string): Enlace | null {
  const m = FORMA.exec(hash);
  if (!m) return null;
  const [, genero, semilla, melodia, puestos, quitados] = m;
  const e: Enlace = {
    genero: genero === PORTADA ? null : (genero as Genero),
    semilla: parseInt(semilla!, 36),
    melodia: melodia ? parseInt(melodia, 36) : null,
    puestos: BigInt(`0x${puestos}`),
    quitados: BigInt(`0x${quitados}`),
  };
  return e.semilla < TOPE && (e.melodia ?? 0) < TOPE && !(e.puestos & e.quitados) ? e : null;
}

/** En cuántos compases suena cada hueco del anillo, y cuántos hay. */
function cuenta(proyecto: Project, partes: Partes): { veces: number; de: number }[] {
  return partes.golpes.flatMap((f) => {
    const de = f ? proyecto.patterns[f.patron]!.length / COMPAS : 0;
    const compases = Array.from({ length: PASOS }, () => new Set<number>());
    for (const n of notasDe(proyecto, f)) compases[Math.floor((n.start % COMPAS) * (PASOS / COMPAS) + 1e-6)]!.add(Math.floor(n.start / COMPAS));
    return compases.map((c) => ({ veces: c.size, de }));
  });
}

/** El mismo beat, recién hecho. */
function rehacer({ genero, semilla, melodia }: Pick<Enlace, 'genero' | 'semilla' | 'melodia'>, nombre: string, idioma: Idioma): Beat {
  if (!genero) return beatDePortada();
  const c = componer(genero, semilla, nombre, idioma);
  const comando = melodia === null ? null : otraMelodia(c, c.beat.proyecto, melodia);
  if (comando) new ProjectStore(c.beat.proyecto).dispatch(comando);
  return c.beat;
}

export function escribirEnlace(beat: Beat, proyecto: Project): string {
  const c = compuestoDe(beat);
  const de = { genero: c?.genero ?? null, semilla: c?.plan.seed ?? 0, melodia: c?.melodia ?? null };
  const nuevo = rehacer(de, '', 'es');
  const antes = cuenta(nuevo.proyecto, nuevo.partes);
  let puestos = 0n;
  let quitados = 0n;
  cuenta(proyecto, beat.partes).forEach(({ veces, de: compases }, i) => {
    if (veces === antes[i]!.veces) return;
    // El anillo pone y quita en todos los compases a la vez.
    if (veces === compases) puestos |= 1n << BigInt(i);
    else if (veces === 0) quitados |= 1n << BigInt(i);
  });
  const bits = (b: bigint) => b.toString(16).padStart(HUECOS / 4, '0');
  return `${CLAVE}${de.genero ?? PORTADA}.${de.semilla.toString(36)}.${de.melodia?.toString(36) ?? ''}.${bits(puestos)}.${bits(quitados)}`;
}

/** Los nombres llegan de la página: el enlace no trae ningún texto. */
export function abrirEnlace(e: Enlace, nombres: Record<Genero, string>, idioma: Idioma): Beat {
  const beat = rehacer(e, e.genero ? nombres[e.genero] : '', idioma);
  const store = new ProjectStore(beat.proyecto);
  for (let i = 0; i < HUECOS; i++) {
    const bit = 1n << BigInt(i);
    if (!((e.puestos | e.quitados) & bit)) continue;
    const comando = comandoDeGolpe(store.project, beat.partes, { carril: Math.floor(i / PASOS), paso: i % PASOS }, (e.puestos & bit) > 0n, newId);
    if (comando) store.dispatch(comando);
  }
  return { ...beat, proyecto: store.project };
}
