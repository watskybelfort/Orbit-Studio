/**
 * Poner un preajuste, reconocer cuál está puesto y guardar los de cada uno (PLG-16).
 *
 * Uno de fábrica dice solo lo que cambia; lo demás vuelve a lo de fábrica, y por eso
 * suena igual venga de donde venga. Ninguno toca el contexto: el encendido, a qué pista
 * escucha ni las claves de `EFFECT_CONTEXT_KEYS`.
 *
 * Los de cada uno vienen de un archivo, así que se leen con `readEffectPreset`: lo que
 * no entiende se queda fuera.
 */

import { applyEffectValuesCommand, type EffectValues } from './chain-commands';
import type { Command } from './commands';
import { newId } from './ids';
import { EFFECT_CONTEXT_KEYS, type EffectPreset } from './model/effect-presets';
import { completeEffectParams, effectSpecs, isKnownEffect } from './model/params';
import { findSlot } from './model/slot-ref';
import type { EffectKind, EffectSlot, Id, Project } from './model/types';

/** Un preajuste que ha guardado quien usa la app. El de un plugin dice de cuál es. */
export interface UserEffectPreset extends Omit<EffectPreset, 'why'> {
  why?: string;
  pluginId?: string;
}

type AnyPreset = Pick<UserEffectPreset, 'kind' | 'pluginId' | 'params' | 'mix'>;

/** ¿Es para este efecto? */
export const presetFits = (preset: Pick<AnyPreset, 'kind' | 'pluginId'>, slot: Pick<EffectSlot, 'kind' | 'pluginId'>): boolean =>
  preset.kind === slot.kind && preset.pluginId === slot.pluginId;

/** Todos los valores con los que queda ese efecto: los del preajuste, los de fábrica y, los de contexto, como los tenía. */
export function presetValues(slot: Pick<EffectSlot, 'kind' | 'pluginId' | 'params'>, preset: AnyPreset): EffectValues {
  const { kind, pluginId } = slot;
  const base = { kind, ...(pluginId === undefined ? null : { pluginId }), ...(preset.mix === undefined ? null : { mix: preset.mix }) };
  if (kind === 'plugin') return { ...base, params: { ...preset.params } };
  const all = completeEffectParams(kind, preset.params);
  const now = completeEffectParams(kind, slot.params);
  const keep = EFFECT_CONTEXT_KEYS[kind] ?? [];
  return { ...base, params: Object.fromEntries(effectSpecs(kind).map(({ key }) => [key, keep.includes(key) ? now[key]! : all[key]!])) };
}

/** Ponérselo a un efecto, en un solo paso y mandando solo lo que cambia. null = ya está así. */
export function applyEffectPresetCommand(project: Project, slotId: Id, preset: AnyPreset): Command | null {
  const slot = findSlot(project, slotId)?.slot;
  return slot && presetFits(preset, slot) ? applyEffectValuesCommand(project, slotId, presetValues(slot, preset)) : null;
}

/** Con cuánta diferencia dos valores suenan igual. */
const same = (a: number | undefined, b: number): boolean => a !== undefined && Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));

/** El que está puesto, si hay uno que diga justo eso. */
export function matchEffectPreset<P extends AnyPreset>(slot: EffectSlot, presets: readonly P[]): P | null {
  const now = slot.kind === 'plugin' ? slot.params : completeEffectParams(slot.kind, slot.params);
  return (
    presets.find((preset) => {
      if (!presetFits(preset, slot) || (preset.mix !== undefined && !same(slot.mix, preset.mix))) return false;
      return Object.entries(presetValues(slot, preset).params).every(([key, value]) => same(now[key], value));
    }) ?? null
  );
}

/** Los ajustes de un efecto, para guardarlos con ese nombre. La mezcla va con ellos: es parte de cómo suena. */
export function presetFromSlot(slot: EffectSlot, name: string): UserEffectPreset {
  const { kind, pluginId, mix } = slot;
  const skip = EFFECT_CONTEXT_KEYS[kind] ?? [];
  const params = kind === 'plugin' ? slot.params : completeEffectParams(kind, slot.params);
  return {
    id: newId(),
    kind,
    ...(pluginId === undefined ? null : { pluginId }),
    name,
    params: Object.fromEntries(Object.entries(params).filter(([key]) => !skip.includes(key))),
    mix,
  };
}

/** Lo que admite un nombre o una clave de un archivo. */
const NAME_MAX = 80;
const PLUGIN_PARAMS_MAX = 128;

const text = (raw: unknown): string => (typeof raw === 'string' ? raw.trim().slice(0, NAME_MAX) : '');

/**
 * Uno leído de un archivo. null = no se entiende: le falta el nombre, o es de un efecto
 * que esta versión no conoce. Las claves que el efecto no tiene y lo que no es un número
 * se quedan fuera; un valor fuera de la perilla, no (ver `soundParam`).
 */
export function readEffectPreset(raw: unknown): UserEffectPreset | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { id, kind, name, pluginId, params, mix } = raw as Record<string, unknown>;
  if (typeof kind !== 'string' || !isKnownEffect(kind) || text(name) === '' || text(id) === '') return null;
  if ((kind === 'plugin') !== (text(pluginId) !== '') || typeof params !== 'object' || params === null) return null;
  const known = kind === 'plugin' ? null : new Set(effectSpecs(kind).map((spec) => spec.key));
  const values = Object.entries(params)
    .filter((entry): entry is [string, number] => (known?.has(entry[0]) ?? entry[0] !== '__proto__') && Number.isFinite(entry[1]))
    .slice(0, PLUGIN_PARAMS_MAX);
  return {
    id: text(id),
    kind: kind as EffectKind,
    ...(kind === 'plugin' ? { pluginId: text(pluginId) } : null),
    name: text(name),
    params: Object.fromEntries(values),
    ...(typeof mix === 'number' && mix >= 0 && mix <= 1 ? { mix } : null),
  };
}
