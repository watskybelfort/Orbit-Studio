/**
 * Vista de carriles del Piano Roll para batería (C-12 del crítico externo).
 *
 * Con Orbit Drums o con un one-shot de batería el Piano Roll enseñaba un
 * teclado Do0–Do9 sin nombres: las piezas del kit son alturas MIDI sueltas
 * (`DRUM_MAP`) y un one-shot toca siempre la misma tecla, así que se escribía a
 * ciegas en una fila perdida entre 120. Aquí está la regla, sin React ni
 * canvas: qué carriles hay y cómo se mueve una nota entre ellos.
 *
 * Las filas se describen igual en los dos modos —una lista de teclas de
 * arriba abajo— y el teclado de siempre es solo el caso «las 120 teclas»
 * (`pianoRows`). Así el lienzo, el hit-test, el marco de selección y el
 * arrastre vertical son los mismos y solo cambia la lista.
 */

import { DRUM_MAP, midiNoteName, tr, type InstrumentKind } from '@orbit/core';

export interface DrumLane {
  key: number;
  label: string;
}

/** Nombre legible de cada pieza del kit (las claves de `DRUM_MAP`). */
export function drumPieceLabel(piece: string): string {
  switch (piece) {
    case 'kick': return tr('Bombo', 'Kick');
    case 'rim': return tr('Aro', 'Rim');
    case 'snare': return tr('Caja', 'Snare');
    case 'clap': return tr('Palmada', 'Clap');
    case 'hat': return tr('Hat cerrado', 'Closed hat');
    case 'openhat': return tr('Hat abierto', 'Open hat');
    case 'tom': return 'Tom';
    case 'conga': return 'Conga';
    case 'crash': return 'Crash';
    case 'shaker': return 'Shaker';
    default: return piece;
  }
}

/** Tecla en la que el Channel Rack pinta los pasos de un sampler (`rack/steps.ts`). */
const ONE_SHOT_KEY = 60;

/**
 * Los carriles de un canal, de arriba abajo (tecla descendente, como el
 * teclado), o `null` si el canal se edita con teclado.
 *
 * - **Orbit Drums** (`kind: 'drums'`): una fila por pieza del kit. Una nota en
 *   una tecla fuera del mapa suena a bombo (`voices.ts`: `DRUM_MAP[key] ??
 *   'kick'`) y tiene su carril con la tecla y lo que suena, para que no se
 *   pierda.
 * - **One-shot de batería** (un `sampler` de la familia de batería): un
 *   carril con el nombre del canal en la tecla del rack, más uno por cada otra
 *   tecla que tengan sus notas (el sampler la reproduce transpuesta).
 */
export function drumLanes(
  kind: InstrumentKind,
  channelName: string,
  isDrumFamily: boolean,
  usedKeys: Iterable<number>,
): DrumLane[] | null {
  const used = new Set(usedKeys);
  if (kind === 'drums') {
    const lanes = new Map<number, string>();
    for (const [k, piece] of Object.entries(DRUM_MAP)) lanes.set(Number(k), drumPieceLabel(piece));
    for (const k of used) {
      if (!lanes.has(k)) lanes.set(k, `${midiNoteName(k)} · ${drumPieceLabel('kick')}`);
    }
    return [...lanes].sort((a, b) => b[0] - a[0]).map(([key, label]) => ({ key, label }));
  }
  if (kind === 'sampler' && isDrumFamily) {
    used.add(ONE_SHOT_KEY);
    const keys = [...used].sort((a, b) => b - a);
    return keys.map((key) => ({
      key,
      label: keys.length === 1 || key === ONE_SHOT_KEY ? channelName : `${channelName} · ${midiNoteName(key)}`,
    }));
  }
  return null;
}

/**
 * Qué significa la tecla de las notas de un canal:
 * - `pitch`: una altura de verdad (instrumentos melódicos, el 808, un
 *   sampler que no es de batería).
 * - `drum-map`: una pieza del kit de Orbit Drums (`DRUM_MAP`).
 * - `one-shot`: nada; un one-shot de batería toca siempre su sonido y el
 *   rack lo escribe en la tecla 60 (Do5).
 */
export type KeySpace = 'pitch' | 'drum-map' | 'one-shot';

export function keySpace(kind: InstrumentKind, isDrumFamily: boolean): KeySpace {
  if (kind === 'drums') return 'drum-map';
  if (kind === 'sampler' && isDrumFamily) return 'one-shot';
  return 'pitch';
}

/**
 * ¿Se pinta como ghost note una nota de otro canal? Solo si su tecla quiere
 * decir lo mismo que las filas del canal que se edita (C-12 del crítico).
 * Antes el bombo, la palmada y los hats —one-shots, todos en la tecla 60—
 * salían apilados en la fila Do5 del Piano Roll del 808: tres fantasmas en una
 * altura que no tocan. Un one-shot no tiene fila útil en un teclado (su tecla
 * no es una altura) ni en los carriles de otro one-shot (cada uno tiene su
 * propio carril en la 60), así que no se pinta; las notas de Orbit Drums sí
 * caen en su carril en los carriles de otro Orbit Drums.
 */
export function ghostVisible(current: KeySpace, other: KeySpace): boolean {
  return current === other && current !== 'one-shot';
}

/** Las 120 teclas del teclado, de arriba (B9) abajo (C0). */
export function pianoRows(keys: number): number[] {
  const rows: number[] = [];
  for (let k = keys - 1; k >= 0; k--) rows.push(k);
  return rows;
}

/**
 * Cuántas filas puede bajar (dRow > 0) o subir (dRow < 0) un grupo de notas
 * sin que ninguna se salga: el grupo se frena en bloque, como en el arrastre.
 * Las notas en una tecla que no tiene fila no limitan (no se mueven).
 */
export function clampRowDelta(rowOf: ReadonlyMap<number, number>, rowCount: number, keys: Iterable<number>, dRow: number): number {
  let lo = Infinity;
  let hi = -Infinity;
  for (const k of keys) {
    const r = rowOf.get(k);
    if (r === undefined) continue;
    if (r < lo) lo = r;
    if (r > hi) hi = r;
  }
  if (!Number.isFinite(lo)) return 0;
  return Math.min(rowCount - 1 - hi, Math.max(-lo, dRow));
}

/** La tecla de `key` movida `dRow` filas (o la misma, si no tiene fila). */
export function keyByRows(rows: readonly number[], rowOf: ReadonlyMap<number, number>, key: number, dRow: number): number {
  const r = rowOf.get(key);
  if (r === undefined) return key;
  return rows[Math.min(rows.length - 1, Math.max(0, r + dRow))] ?? key;
}

/** Índice de fila de cada tecla. */
export function rowIndex(rows: readonly number[]): Map<number, number> {
  return new Map(rows.map((k, i) => [k, i]));
}

/**
 * Zoom para que un patrón corto llene la vista (C-12), o `null` si no hace
 * falta tocarlo: solo se acerca cuando el patrón entero ocupa menos de la
 * mitad del ancho. Deja un 4 % de margen para ver la raya de fin del patrón.
 */
export function fitPatternZoom(
  patternBeats: number,
  viewWidth: number,
  zoom: number,
  min: number,
  max: number,
): number | null {
  if (viewWidth <= 0 || patternBeats <= 0) return null;
  if (patternBeats * zoom >= viewWidth * 0.5) return null;
  const fit = Math.min(max, Math.max(min, viewWidth / (patternBeats * 1.04)));
  return fit > zoom ? fit : null;
}
