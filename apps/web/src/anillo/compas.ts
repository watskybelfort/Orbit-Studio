/**
 * Del proyecto de Orbit a lo que el anillo pinta, y del dedo a los comandos.
 * Un golpe del anillo es una nota de verdad: el mismo `addNotes` que manda la app.
 *
 * El anillo enseña un compás. Si el beat tiene más, enseña el que está sonando,
 * y un golpe puesto a mano entra en ese paso de todos.
 */

import type { Command, Note, Project } from '@orbit/core';
import { PASOS, type Hueco } from './geometria';

/** Qué piezas del kit van en cada carril; la primera es la que se pone. */
const PIEZAS: readonly (readonly number[])[] = [[36], [39, 38, 37], [42, 44, 46]];
const FUERZA = 0.85;
/** Lo que dura un compás, en beats. */
export const COMPAS = 4;

/** De dónde sale un carril del anillo: un canal en un patrón. Sin `teclas`, todas las suyas. */
export interface Fuente {
  canal: string;
  patron: string;
  teclas?: readonly number[];
}

/** Quién toca cada carril en este beat, de fuera adentro, y de quién es la cinta del centro. */
export interface Partes {
  golpes: readonly (Fuente | null)[];
  bajo: Fuente | null;
  /** Las que el anillo no enseña y la Playlist sí. Las plantillas de la app no las traen. */
  perc?: Fuente | null;
  acordes?: Fuente | null;
  melodia?: Fuente | null;
}

/** Las de una plantilla de la app: un canal con el kit entero y un 808, en el primer patrón. */
export function partesDe(proyecto: Project): Partes {
  const de = (kind: string): Fuente | null => {
    const canal = proyecto.channelOrder.find((id) => proyecto.channels[id]!.kind === kind);
    return canal ? { canal, patron: proyecto.patternOrder[0]! } : null;
  };
  const kit = de('drums');
  return { golpes: PIEZAS.map((teclas) => kit && { ...kit, teclas }), bajo: de('sub808') };
}

export interface Bajo {
  de: number;
  a: number;
  tono: number;
  /** Llega resbalando desde la nota anterior. */
  liga: boolean;
}

export interface Compas {
  /** Fuerza de cada golpe, de 0 (vacío) a 1. Un renglón por carril. */
  golpes: number[][];
  bajo: Bajo[];
}

const pasoDe = (start: number) => Math.floor((start % COMPAS) * (PASOS / COMPAS) + 1e-6);
export const notasDe = (proyecto: Project, f: Fuente | null): Note[] =>
  (f && proyecto.patterns[f.patron]?.notes[f.canal])?.filter((n) => !f?.teclas || f.teclas.includes(n.key)) ?? [];

/** El compás `cual` del beat, contando desde 0. */
export function leerCompas(proyecto: Project, partes: Partes = partesDe(proyecto), cual = 0): Compas {
  const de = cual * COMPAS;
  const golpes = partes.golpes.map((f) => {
    const fila = Array.from({ length: PASOS }, () => 0);
    for (const n of notasDe(proyecto, f)) {
      if (n.start >= de && n.start < de + COMPAS) fila[pasoDe(n.start)] = Math.max(fila[pasoDe(n.start)]!, n.velocity);
    }
    return fila;
  });
  const bajo: Bajo[] = [];
  for (const n of notasDe(proyecto, partes.bajo)) {
    const [desde, hasta] = [n.start - de, n.start + n.duration - de];
    if (desde < COMPAS && hasta > 0) bajo.push({ de: Math.max(0, desde), a: Math.min(COMPAS, hasta), tono: n.key, liga: n.slide && desde > 0 });
  }
  bajo.sort((x, y) => x.de - y.de);
  return { golpes, bajo };
}

/** La tecla que se pone a mano: la primera del carril, o la que más toca su canal. */
function suya(f: Fuente, notas: readonly Note[], carril: number): number {
  if (f.teclas) return f.teclas[0]!;
  const veces = new Map<number, number>();
  for (const n of notas) veces.set(n.key, (veces.get(n.key) ?? 0) + 1);
  return [...veces].sort((a, b) => b[1] - a[1])[0]?.[0] ?? PIEZAS[carril]![0]!;
}

/** El comando que pone o quita un golpe en ese paso de todos los compases, o null si ya están como se pide. */
export function comandoDeGolpe(proyecto: Project, partes: Partes, { carril, paso }: Hueco, poner: boolean, id: () => string): Command | null {
  const f = partes.golpes[carril];
  if (!f) return null;
  const { patron: patternId, canal: channelId } = f;
  const notas = notasDe(proyecto, f);
  const ahi = notas.filter((n) => pasoDe(n.start) === paso);
  if (!poner) return ahi.length ? { type: 'removeNotes', patternId, channelId, noteIds: ahi.map((n) => n.id) } : null;
  const nuevas: Note[] = [];
  for (let de = 0; de < proyecto.patterns[patternId]!.length; de += COMPAS) {
    if (ahi.some((n) => n.start >= de && n.start < de + COMPAS)) continue;
    nuevas.push({ id: id(), start: de + paso * (COMPAS / PASOS), duration: COMPAS / PASOS, key: suya(f, notas, carril), velocity: FUERZA, pan: 0, slide: false });
  }
  return nuevas.length ? { type: 'addNotes', patternId, channelId, notes: nuevas } : null;
}
