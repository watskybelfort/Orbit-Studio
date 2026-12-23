/**
 * Del proyecto de Orbit a lo que el anillo pinta, y del dedo a los comandos.
 * Un golpe del anillo es una nota de verdad: el mismo `addNotes` que manda la app.
 */

import type { Command, Note, Project } from '@orbit/core';
import { PASOS, type Hueco } from './geometria';

/** Qué piezas del kit van en cada carril; la primera es la que se pone. */
const PIEZAS: readonly (readonly number[])[] = [[36], [39, 38, 37], [42, 44, 46]];
const FUERZA = 0.85;
const LARGO = 4;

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

const pasoDe = (n: Note) => Math.floor(n.start * (PASOS / LARGO) + 1e-6);

export function leerCompas(proyecto: Project): Compas {
  const patron = proyecto.patterns[proyecto.patternOrder[0]!]!;
  const golpes = PIEZAS.map(() => Array.from({ length: PASOS }, () => 0));
  const bajo: Bajo[] = [];
  for (const id of proyecto.channelOrder) {
    const canal = proyecto.channels[id]!;
    for (const n of patron.notes[id] ?? []) {
      if (n.start >= LARGO) continue;
      if (canal.kind === 'drums') {
        const fila = golpes[PIEZAS.findIndex((p) => p.includes(n.key))];
        if (fila) fila[pasoDe(n)] = Math.max(fila[pasoDe(n)]!, n.velocity);
      } else if (canal.kind === 'sub808') {
        bajo.push({ de: n.start, a: Math.min(LARGO, n.start + n.duration), tono: n.key, liga: n.slide });
      }
    }
  }
  bajo.sort((x, y) => x.de - y.de);
  return { golpes, bajo };
}

/** El comando que pone o quita un golpe, o null si ya está como se pide. */
export function comandoDeGolpe(proyecto: Project, { carril, paso }: Hueco, poner: boolean, id: () => string): Command | null {
  const patternId = proyecto.patternOrder[0]!;
  const channelId = proyecto.channelOrder.find((c) => proyecto.channels[c]!.kind === 'drums');
  const piezas = PIEZAS[carril]!;
  if (!channelId) return null;
  const hay = (proyecto.patterns[patternId]!.notes[channelId] ?? []).filter((n) => piezas.includes(n.key) && pasoDe(n) === paso);
  if (poner === hay.length > 0) return null;
  if (!poner) return { type: 'removeNotes', patternId, channelId, noteIds: hay.map((n) => n.id) };
  const nota: Note = { id: id(), start: paso * (LARGO / PASOS), duration: LARGO / PASOS, key: piezas[0]!, velocity: FUERZA, pan: 0, slide: false };
  return { type: 'addNotes', patternId, channelId, notes: [nota] };
}
