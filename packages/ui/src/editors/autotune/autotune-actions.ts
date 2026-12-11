/**
 * Lo que el panel del Autotune lee del proyecto y los comandos que despacha.
 * Módulo puro (sin React ni store): el `.tsx` solo pinta y llama a esto, y
 * `test/autotune-actions.test.ts` comprueba qué comando sale de cada gesto.
 *
 * El slot vive en dos sitios (docs/AUTOTUNE.md §3): en los inserts de la pista
 * (`slots`) o en su cadena de entrada (`inputSlots`). Cada uno tiene su familia
 * de comandos —regla 1: todo pasa por el bus— y aquí se elige una u otra.
 */

import {
  AUTOTUNE_PRESETS,
  EFFECT_PARAMS,
  UNSET,
  applyAutotunePreset,
  type Command,
  type EffectSlot,
  type Id,
  type ParamSpec,
  type Project,
} from '@orbit/core';

export type AutotuneChain = 'insert' | 'input';

export interface SlotAddress {
  trackIndex: number;
  chain: AutotuneChain;
  slotIndex: number;
}

/** El slot del autotune, o null si ya no está (lo borraron, lo movieron, es otro efecto). */
export function readAutotuneSlot(project: Project, a: SlotAddress): EffectSlot | null {
  const track = project.mixer[a.trackIndex];
  if (!track) return null;
  const list = a.chain === 'input' ? track.inputSlots : track.slots;
  const slot = list?.[a.slotIndex] ?? null;
  return slot && slot.kind === 'autotune' ? slot : null;
}

/** Specs del autotune, siempre leídas del registro (nunca copiadas). */
export function autotuneSpecs(): readonly ParamSpec[] {
  return EFFECT_PARAMS.autotune;
}

export function specFor(key: string): ParamSpec | undefined {
  return EFFECT_PARAMS.autotune.find((s) => s.key === key);
}

/** Valor de un parámetro con su defecto del registro. */
export function paramValue(slot: Pick<EffectSlot, 'params'>, key: string): number {
  const v = slot.params[key];
  if (v !== undefined && Number.isFinite(v)) return v;
  return specFor(key)?.default ?? 0;
}

/** Los params completos (defectos rellenos) para presets y comparaciones. */
export function fullParams(slot: Pick<EffectSlot, 'params'>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of EFFECT_PARAMS.autotune) out[s.key] = paramValue(slot, s.key);
  return out;
}

// ── Comandos ────────────────────────────────────────────────────────────────

/** Mover un parámetro. */
export function paramCommand(a: SlotAddress, key: string, value: number): Command {
  return a.chain === 'input'
    ? { type: 'setInputEffectParam', trackIndex: a.trackIndex, slotIndex: a.slotIndex, key, value }
    : { type: 'setEffectParam', trackIndex: a.trackIndex, slotIndex: a.slotIndex, key, value };
}

/**
 * Clave de fusión del undo para el arrastre de una perilla. Los inserts usan la
 * misma que el Mixer (`fx:…`), así mover la perilla aquí o allí es el mismo
 * paso; la entrada tiene la suya.
 */
export function paramMergeKey(a: SlotAddress, key: string): string {
  return a.chain === 'input'
    ? `infx:${a.trackIndex}:${a.slotIndex}:${key}`
    : `fx:${a.trackIndex}:${a.slotIndex}:${key}`;
}

/**
 * Aplicar un preset: UN paso de undo. Solo viajan las claves que cambian; si
 * no cambia nada devuelve null (no ensuciar el historial). Un batch de
 * set*Param y no un patch de `params` entero, para que en la sala no pise un
 * parámetro de contexto (tónica, máscara) que otro esté moviendo a la vez.
 */
export function presetCommand(a: SlotAddress, slot: Pick<EffectSlot, 'params'>, presetId: string): Command | null {
  const preset = AUTOTUNE_PRESETS.find((p) => p.id === presetId);
  if (!preset) return null;
  const before = fullParams(slot);
  const after = applyAutotunePreset(before, presetId);
  const commands: Command[] = [];
  for (const s of EFFECT_PARAMS.autotune) {
    const v = after[s.key];
    if (v === undefined) continue;
    if (Math.abs(v - before[s.key]!) > 1e-9) commands.push(paramCommand(a, s.key, v));
  }
  if (commands.length === 0) return null;
  return { type: 'batch', label: `Autotune: ${preset.label}`, commands };
}

/** Canal del modo MIDI (`midiSource`); null lo quita. */
export function midiSourceCommand(a: SlotAddress, channelId: Id | null): Command {
  // `undefined` no viaja por la sala (JSON lo tira): para quitar, la marca.
  const midiSource = channelId ?? (UNSET as unknown as string);
  return a.chain === 'input'
    ? { type: 'patchInputEffect', trackIndex: a.trackIndex, slotIndex: a.slotIndex, patch: { midiSource } }
    : { type: 'patchEffect', trackIndex: a.trackIndex, slotIndex: a.slotIndex, patch: { midiSource } };
}

/** Encender/apagar el modo MIDI y, si se enciende sin canal, elegir uno en el MISMO paso. */
export function midiToggleCommand(a: SlotAddress, slot: EffectSlot, on: boolean, fallbackChannel: Id | null): Command {
  const set = paramCommand(a, 'midi', on ? 1 : 0);
  if (on && slot.midiSource === undefined && fallbackChannel !== null) {
    return { type: 'batch', label: 'Autotune: modo MIDI', commands: [set, midiSourceCommand(a, fallbackChannel)] };
  }
  return set;
}

/** Volver a la escala: `noteMask = 0`. */
export function resetMaskCommand(a: SlotAddress): Command {
  return paramCommand(a, 'noteMask', 0);
}

// ── Grupos de perillas ──────────────────────────────────────────────────────

export interface ParamGroup {
  id: 'tune' | 'character' | 'detection' | 'midi';
  label: string;
  keys: string[];
}

/**
 * Qué perilla va en qué grupo. Lo que el registro tenga y no esté aquí (un
 * parámetro nuevo, como `mode`) cae en Detección: el panel nunca esconde un
 * parámetro que exista. `noteMask` lo pinta el teclado y `midi` el grupo MIDI.
 */
const GROUP_KEYS: Record<ParamGroup['id'], string[]> = {
  tune: ['root', 'scale', 'speed', 'amount', 'humanize', 'flex'],
  character: ['vibrato', 'vibDepth', 'vibRate', 'transpose', 'formant', 'preserve'],
  detection: ['range', 'mode', 'tracking'],
  midi: [],
};

const OWN_WIDGET = new Set(['noteMask', 'midi']);

export function paramGroups(specs: readonly ParamSpec[] = EFFECT_PARAMS.autotune): ParamGroup[] {
  const known = new Set(specs.map((s) => s.key));
  const placed = new Set<string>([...OWN_WIDGET]);
  const take = (keys: string[]) =>
    keys.filter((k) => {
      if (!known.has(k) || placed.has(k)) return false;
      placed.add(k);
      return true;
    });
  const tune = take(GROUP_KEYS.tune);
  const character = take(GROUP_KEYS.character);
  const detection = take(GROUP_KEYS.detection);
  const rest = specs.map((s) => s.key).filter((k) => !placed.has(k));
  return [
    { id: 'tune', label: 'Afinación', keys: tune },
    { id: 'character', label: 'Carácter', keys: character },
    { id: 'detection', label: 'Detección', keys: [...detection, ...rest] },
    { id: 'midi', label: 'MIDI', keys: [] },
  ];
}

// ── Latencia ────────────────────────────────────────────────────────────────

/**
 * Por encima de esto, cantar escuchándose a través del efecto se nota (ms). El
 * oído tolera ~10 ms de retardo propio sin incomodidad; con el búfer de la
 * interfaz encima, 20 ms del efecto ya descoloca al cantante.
 */
export const HIGH_MONITOR_LATENCY_MS = 20;

export interface LatencyInfo {
  ms: number;
  high: boolean;
  /** Consejo para bajarla (si es alta), o null. */
  hint: string | null;
}

export function latencyInfo(samples: number | null | undefined, sampleRate: number, hasModeParam: boolean): LatencyInfo | null {
  if (samples === null || samples === undefined || !Number.isFinite(samples) || sampleRate <= 0) return null;
  const ms = (samples / sampleRate) * 1000;
  const high = ms > HIGH_MONITOR_LATENCY_MS;
  const hint = high
    ? hasModeParam
      ? 'Latencia alta para cantar escuchándote: pon el modo Directo o una voz más aguda.'
      : 'Latencia alta para cantar escuchándote: elige una voz más aguda (Aguda o Media).'
    : null;
  return { ms, high, hint };
}

/** «12 ms», «3.4 ms». */
export function formatLatency(ms: number): string {
  return ms < 10 ? `${ms.toFixed(1)} ms` : `${Math.round(ms)} ms`;
}
