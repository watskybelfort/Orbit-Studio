/** La lista de preajustes de un efecto y los que guarda cada uno (PLG-16). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyProject, defaultEffectParams, effectPresets, presetFromSlot, presetValues, type EffectKind, type EffectSlot } from '@orbit/core';
import { newEffectSlot } from '../src/editors/fx-chain/new-slot';
import { findPresets, hasPresets, presetOn, presetRows } from '../src/editors/fx-chain/preset-list';
import { effectMenu } from '../src/editors/mixer/effect-groups';

const slot = (kind: EffectKind, over: Partial<EffectSlot> = {}): EffectSlot => ({ id: 'fx', kind, enabled: true, mix: 1, params: defaultEffectParams(kind), ...over });
const [first, second] = effectPresets('compressor');
const wearing = (preset: typeof first): EffectSlot => slot('compressor', presetValues(slot('compressor'), preset!));

describe('la lista', () => {
  it('los tuyos delante, solo los de ese efecto, y se buscan por su nombre o por para qué sirven', () => {
    const mine = [presetFromSlot(slot('compressor'), 'Mi voz'), presetFromSlot(slot('eq'), 'Otro')];
    const rows = presetRows(slot('compressor'), mine);
    expect(rows.map((r) => r.label)).toEqual(['Mi voz', ...effectPresets('compressor').map((p) => p.name)]);
    const found = findPresets(rows, 'voz').flatMap((g) => g.rows.map((r) => r.item.label));
    expect(found).toContain('Mi voz');
    expect(found).not.toContain('Batería con golpe');
  });

  it('dice cuál suena y, si se ha tocado, de cuál se partió', () => {
    const rows = presetRows(slot('compressor'), []);
    expect(presetOn(slot('compressor'), rows, undefined)).toBeNull();
    expect(presetOn(wearing(first), rows, undefined)).toMatchObject({ row: { id: first!.id }, changed: false });
    const touched = wearing(first);
    touched.params = { ...touched.params, ratio: 7 };
    expect(presetOn(touched, rows, first!.id)).toMatchObject({ row: { id: first!.id }, changed: true });
    // Se partió de uno y se ha acabado en otro: manda lo que suena.
    expect(presetOn(wearing(second), rows, first!.id)).toMatchObject({ row: { id: second!.id }, changed: false });
  });

  it('el Autotune trae los suyos en su panel', () => {
    expect(['compressor', 'plugin', 'autotune', 'analyzer'].map((kind) => hasPresets(slot(kind as EffectKind)))).toEqual([true, true, false, false]);
    expect(hasPresets(slot('del-futuro' as EffectKind))).toBe(false);
  });
});

describe('en «+»', () => {
  const labels = (query: string) => effectMenu({ query }).flatMap((g) => g.rows.map((r) => r.item));

  it('sin escribir no salen; buscándolo, el efecto entra ya ajustado', () => {
    expect(labels('').some((row) => row.preset)).toBe(false);
    const row = labels('voz clara')[0]!;
    expect(row).toMatchObject({ kind: 'eq', preset: { id: 'eq-voz-clara' } });
    const project = createEmptyProject();
    const at = { chain: 'insert', trackIndex: 1 } as const;
    expect(newEffectSlot('eq', project, at, row.preset).params).toMatchObject({ hpFreq: 90, midQ: 1 });
    expect(newEffectSlot('reverb', project, at, effectPresets('reverb')[0]).mix).toBe(effectPresets('reverb')[0]!.mix);
  });

  it('el nombre de un efecto sigue dando el efecto primero', () => {
    for (const name of ['reverb', 'delay', 'comp', 'eq', 'drive', 'limiter', 'wah']) expect(labels(name)[0]!.preset, name).toBeUndefined();
    const rows = effectMenu({ query: 'wah' }).flatMap((g) => g.rows);
    expect(rows.map((r) => r.at)).toEqual(rows.map((_, i) => i));
    expect(labels('wah').at(-1)!.preset?.id).toBe('filter-wah');
  });
});

describe('guardarlos y borrarlos', () => {
  let disk: Record<string, unknown>;
  let user: typeof import('../src/editors/fx-chain/user-presets');
  const names = () => user.useUserPresets.getState().presets.map((p) => p.name);

  beforeEach(async () => {
    disk = { effectPresets: [{ ...presetFromSlot(slot('eq'), 'De antes'), id: 'a' }, { id: 'a', roto: true }, 7] };
    vi.resetModules();
    vi.stubGlobal('window', {
      orbit: { settings: { get: () => Promise.resolve(structuredClone(disk)), set: (patch: object) => Promise.resolve(Object.assign(disk, structuredClone(patch))) } },
    });
    user = await import('../src/editors/fx-chain/user-presets');
  });

  it('guardar antes de haber leído no borra los que ya había', async () => {
    await user.saveUserPreset(slot('compressor'), 'Nuevo');
    expect(names()).toEqual(['De antes', 'Nuevo']);
    expect((disk['effectPresets'] as { name: string }[]).map((p) => p.name)).toEqual(['De antes', 'Nuevo']);
  });

  it('con el nombre de otro del mismo efecto, lo cambia; con el de otro efecto, no', async () => {
    const one = await user.saveUserPreset(slot('compressor'), 'Voz');
    const two = await user.saveUserPreset(slot('compressor', { mix: 0.5 }), ' voz ');
    expect(two.id).toBe(one.id);
    await user.saveUserPreset(slot('eq'), 'Voz');
    expect(user.useUserPresets.getState().presets.map((p) => [p.kind, p.mix])).toEqual([['eq', 1], ['compressor', 0.5], ['eq', 1]]);
  });

  it('borrado, se puede recuperar en su sitio', async () => {
    await user.saveUserPreset(slot('compressor'), 'Dos');
    const undo = await user.deleteUserPreset('a');
    expect(names()).toEqual(['Dos']);
    await undo();
    expect(names()).toEqual(['De antes', 'Dos']);
    expect((disk['effectPresets'] as unknown[]).length).toBe(2);
  });
});
