import { describe, expect, it } from 'vitest';
import { createEmptyProject, type EffectSlot } from '@orbit/core';
import { stripTags } from '../src/editors/mixer/strip-tags';

const mixer = createEmptyProject().mixer;
const voz = { name: 'Voz', color: '#aabbcc' };
const tags = (over: Partial<Parameters<typeof stripTags>[0]>, more: Omit<Parameters<typeof stripTags>[2], 'mixer'> = {}, name = 'Voz') =>
  stripTags({ inputSlots: [], routeTo: 0, ...over }, { name }, { ...more, mixer }).map((t) => t.kind);

describe('las chapas de una tira', () => {
  it('lo normal no lleva ninguna: va al Master y se llama como lo que le llega', () => {
    expect(tags({}, { sources: [voz] })).toEqual([]);
    expect(tags({}, { bus: voz })).toEqual([]);
  });

  it('con otro nombre, se dice qué entra', () => {
    expect(tags({}, { sources: [voz] }, 'Coros')).toEqual(['source']);
    expect(tags({}, { sources: [voz, { name: 'Doblaje', color: '#fff' }] })).toEqual(['source']);
    expect(tags({}, { bus: voz }, 'Grupo')).toEqual(['bus']);
  });

  it('la que graba con un efecto encendido en la entrada lo dice', () => {
    const tune: EffectSlot = { id: 'a', kind: 'autotune', enabled: true, mix: 1, params: {} };
    expect(tags({ inputSlots: [tune] })).toEqual(['printed']);
    expect(tags({ inputSlots: [{ ...tune, enabled: false }] })).toEqual([]);
  });

  it('la salida, solo si no va al Master; el Master no tiene', () => {
    expect(tags({ routeTo: 3 })).toEqual(['route']);
    expect(tags({ routeTo: null })).toEqual([]);
  });
});
