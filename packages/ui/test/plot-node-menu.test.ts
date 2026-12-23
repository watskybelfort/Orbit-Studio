/** El clic derecho de un nodo nombra lo que mueve y ofrece cada cosa por separado. */
import { expect, it } from 'vitest';
import { effectSpecs, type ParamRef } from '@orbit/core';
import { nodeTargets } from '../src/plugin-window/plot/Plot';

const specs = effectSpecs('autofilter');
const controls = {
  spec: (key: string) => specs.find((s) => s.key === key),
  ref: (key: string): ParamRef => ({ kind: 'effect', trackIndex: 1, slotIndex: 0, param: key }),
};

it('el punto del filtro ofrece Corte y Resonancia, cada una con su destino', () => {
  expect(nodeTargets(controls, ['cutoff', 'resonance']).map((t) => [t.name, 'param' in t.target && t.target.param])).toEqual([
    ['Corte', 'cutoff'],
    ['Resonancia', 'resonance'],
  ]);
});

it('el que solo mueve uno lo nombra igual; un plugin, que no se automatiza, no ofrece nada', () => {
  expect(nodeTargets(controls, [undefined, 'resonance']).map((t) => t.name)).toEqual(['Resonancia']);
  expect(nodeTargets({ ...controls, ref: () => undefined }, ['cutoff', 'resonance'])).toEqual([]);
});
