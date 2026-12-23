/** Qué preajustes tiene un efecto, cuál lleva puesto y en qué orden salen. Sin React. */

import {
  effectPresets,
  isKnownEffect,
  matchEffectPreset,
  presetFits,
  tr,
  type EffectPreset,
  type EffectSlot,
  type Id,
  type UserEffectPreset,
} from '@orbit/core';
import { create } from 'zustand';
import type { Group } from '../../kit/rank';
import { searchRows, type SearchRow } from '../../kit/search';

export interface PresetRow extends SearchRow {
  preset: EffectPreset | UserEffectPreset;
  mine: boolean;
}

export const MINE = tr('Tuyos', 'Yours');
export const FACTORY = tr('De fábrica', 'Factory');

/** El Autotune trae los suyos en su panel, y el analizador no cambia el sonido. */
export const hasPresets = (slot: EffectSlot): boolean => isKnownEffect(slot.kind) && slot.kind !== 'autotune' && slot.kind !== 'analyzer';

export function presetRows(slot: EffectSlot, mine: readonly UserEffectPreset[]): PresetRow[] {
  return [
    ...mine.filter((preset) => presetFits(preset, slot)).map((preset) => ({ id: preset.id, label: preset.name, group: MINE, preset, mine: true })),
    ...effectPresets(slot.kind).map((preset) => ({ id: preset.id, label: preset.name, detail: preset.why, group: FACTORY, preset, mine: false })),
  ];
}

export const findPresets = (rows: readonly PresetRow[], query: string): Group<string, PresetRow>[] => searchRows(rows, query);

/** El último que se puso en cada efecto, para decir de cuál se partió. Dura lo que la sesión. */
export const useLastPreset = create<{ byId: Readonly<Record<Id, string>> }>(() => ({ byId: {} }));

export const rememberPreset = (slotId: Id, presetId: string): void =>
  useLastPreset.setState((s) => ({ byId: { ...s.byId, [slotId]: presetId } }));

/** El que suena, o del que se partió y ya se ha tocado. */
export function presetOn(slot: EffectSlot, rows: readonly PresetRow[], last: string | undefined): { row: PresetRow; changed: boolean } | null {
  const from = rows.find((row) => row.id === last);
  const exact = matchEffectPreset(slot, from ? [from.preset, ...rows.map((row) => row.preset)] : rows.map((row) => row.preset));
  const row = exact ? rows.find((r) => r.preset === exact) : from;
  return row ? { row, changed: exact === null } : null;
}
