/**
 * Un parámetro que ya existe no se toca (DSP-23).
 *
 * El rango, la curva y el número de opciones dicen por dónde pasa una automatización guardada: va de 0 a 1 entre `min` y
 * `max`. El valor de fábrica es lo que suena en los proyectos que no lo traen. Cambiar cualquiera de los cuatro cambia el
 * sonido de un tema viejo sin que nada falle. Lo nuevo va en una clave nueva cuyo valor de fábrica es el sonido de hoy.
 *
 * `params-v3.24.json` es la ficha de la v3.24.0, `[min, max, fábrica, curva, opciones]`, y no se regenera.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EFFECT_PARAMS, INSTRUMENT_PARAMS, type ParamSpec } from '../src/index';

type Row = [min: number, max: number, def: number, curve: string, options: number];
type Table = Record<string, Record<string, Row>>;
const old = JSON.parse(readFileSync(new URL('./params-v3.24.json', import.meta.url), 'utf8')) as { instruments: Table; effects: Table };

describe('los parámetros de la v3.24 siguen como estaban', () => {
  it.each([
    ['instrumentos', old.instruments, INSTRUMENT_PARAMS],
    ['efectos', old.effects, EFFECT_PARAMS],
  ] as [string, Table, Record<string, readonly ParamSpec[]>][])('%s', (_name, table, now) => {
    const today: Table = {};
    for (const [kind, keys] of Object.entries(table)) {
      today[kind] = {};
      for (const key of Object.keys(keys)) {
        const s = now[kind]?.find((spec) => spec.key === key);
        if (s) today[kind][key] = [s.min, s.max, s.default, s.curve ?? 'lin', s.options?.length ?? 0];
      }
    }
    expect(today).toEqual(table);
  });
});
