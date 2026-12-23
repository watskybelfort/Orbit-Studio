/** Los doce pads de Orbit Tiempo: qué pone cada uno. Solo datos y su comparación. */

import { tr } from '@orbit/core';

export interface TimePad {
  id: string;
  name: string;
  values: Readonly<Record<string, number>>;
}

const HALF = 0;
const REPEAT = 3;
const BRAKE = 4;
const START = 5;
const REVERSE = 6;
const GATE = 7;
/** Sitio en la lista de «Trozo». */
const T64 = 0;
const T32 = 2;
const T16T = 3;
const T16 = 4;
const T8 = 6;

export const TIME_PADS: readonly TimePad[] = [
  { id: 'half', name: tr('A la mitad', 'Half speed'), values: { mode: HALF, span: 3 } },
  { id: 'half-long', name: tr('Mitad larga', 'Long half'), values: { mode: HALF, span: 4 } },
  { id: 'brake', name: tr('Frenazo', 'Tape stop'), values: { mode: BRAKE } },
  { id: 'start', name: tr('Arranque', 'Spin up'), values: { mode: START } },
  { id: 'repeat-8', name: tr('Repetir 1/8', 'Stutter 1/8'), values: { mode: REPEAT, chunk: T8 } },
  { id: 'repeat-16', name: tr('Repetir 1/16', 'Stutter 1/16'), values: { mode: REPEAT, chunk: T16 } },
  { id: 'repeat-16t', name: tr('Repetir 1/16T', 'Stutter 1/16T'), values: { mode: REPEAT, chunk: T16T } },
  { id: 'repeat-32', name: tr('Repetir 1/32', 'Stutter 1/32'), values: { mode: REPEAT, chunk: T32 } },
  { id: 'repeat-64', name: tr('Repetir 1/64', 'Stutter 1/64'), values: { mode: REPEAT, chunk: T64 } },
  { id: 'reverse', name: tr('Al revés', 'Reverse'), values: { mode: REVERSE } },
  { id: 'gate-8', name: tr('Puerta 1/8', 'Gate 1/8'), values: { mode: GATE, chunk: T8 } },
  { id: 'gate-16', name: tr('Puerta 1/16', 'Gate 1/16'), values: { mode: GATE, chunk: T16 } },
];

export const isPad = (pad: TimePad, params: Readonly<Record<string, number>>): boolean =>
  Object.entries(pad.values).every(([key, value]) => Math.round(params[key] ?? -1) === value);
