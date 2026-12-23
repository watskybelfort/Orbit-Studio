/** Oír una lista de efectos con y sin ellos (PLG-17). */

import { describe, expect, it } from 'vitest';
import type { EffectSlot } from '@orbit/core';
import { chainSwitch } from '../src/editors/fx-chain/chain-compare';

describe('oír la cadena con y sin efectos', () => {
  const slot = (id: string, enabled: boolean): EffectSlot => ({ id, kind: 'eq', enabled, mix: 1, params: {} });

  it('al volver se encienden los que lo estaban, y no los que ya tenías apagados', () => {
    const off = chainSwitch([slot('a', true), null, slot('b', false), slot('c', true)], []);
    expect(off).toEqual({ on: false, ids: ['a', 'c'] });
    const quiet = [slot('a', false), null, slot('b', false), slot('c', false)];
    expect(chainSwitch(quiet, off.ids)).toEqual({ on: true, ids: ['a', 'c'] });
    // Si no hay nada que recordar, o ya no están, todos.
    expect(chainSwitch(quiet, ['otro']).ids).toEqual(['a', 'b', 'c']);
  });
});
