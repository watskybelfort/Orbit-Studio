/**
 * Lo que el panel del Autotune lee del proyecto y los comandos que despacha.
 * Módulo puro (sin React ni store): el `.tsx` solo pinta y llama a esto, y
 * `test/autotune-actions.test.ts` comprueba qué comando sale de cada gesto.
 *
 * El slot vive en tres sitios —los inserts de la pista, su cadena de entrada
 * (docs/AUTOTUNE.md §3) o los efectos propios de un canal—, cada uno con su
 * familia de comandos: la elige `fx-chain/chain-address.ts`.
 */

import {
  AUTOTUNE_PRESETS,
  EFFECT_PARAMS,
  UNSET,
  applyAutotunePreset,
  autotuneWarnings,
  slotParamRef,
  tr,
  formatSeconds,
  type AutotuneWarning,
  type Command,
  type EffectSlot,
  type Id,
  type ParamRef,
  type ParamSpec,
  type Project,
} from '@orbit/core';
import { paramCommand, readChain, type SlotAddress } from '../fx-chain/chain-address';

// La dirección del slot y sus comandos son los de cualquier efecto, en las tres
// cadenas: viven con la lista (`fx-chain/chain-address.ts`). El panel los usa
// desde aquí con el nombre que ya tenían.
export { paramCommand, slotMergeKey as paramMergeKey } from '../fx-chain/chain-address';
export type { ChannelSlotAddress, SlotAddress, TrackSlotAddress } from '../fx-chain/chain-address';

/** El slot del autotune, o null si ya no está (lo borraron, lo movieron, es otro efecto). */
export function readAutotuneSlot(project: Project, a: SlotAddress): EffectSlot | null {
  const slot = readChain(project, a)[a.slotIndex];
  return slot && slot.kind === 'autotune' ? slot : null;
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

/**
 * Destino de automatización de una perilla. La entrada no se automatiza (no se
 * reproduce, §3.1) y los params `static` tampoco; inserts y efectos de canal sí,
 * con el mismo ParamRef que usan el Mixer y la pestaña Efectos.
 */
export function automationRef(a: SlotAddress, slot: EffectSlot, spec: Pick<ParamSpec, 'key' | 'static'>): ParamRef | undefined {
  return spec.static ? undefined : (slotParamRef({ ...a, slot }, spec.key) ?? undefined);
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
  return { type: 'batch', label: `Orbit Tune: ${preset.label}`, commands };
}

/**
 * Canal del modo MIDI (`midiSource`); null lo quita. Va como patch del slot
 * en las tres cadenas (`patchChannelEffect` admite `midiSource` desde la
 * v3.20): no reescribe el slot entero, así que en la sala no pisa una perilla
 * que otra persona mueva a la vez.
 */
export function midiSourceCommand(a: SlotAddress, channelId: Id | null): Command {
  // `undefined` no viaja por la sala (JSON lo tira): para quitar, la marca.
  const midiSource = channelId ?? (UNSET as unknown as string);
  if (a.chain === 'channel') {
    return { type: 'patchChannelEffect', channelId: a.channelId, slotIndex: a.slotIndex, patch: { midiSource } };
  }
  return a.chain === 'input'
    ? { type: 'patchInputEffect', trackIndex: a.trackIndex, slotIndex: a.slotIndex, patch: { midiSource } }
    : { type: 'patchEffect', trackIndex: a.trackIndex, slotIndex: a.slotIndex, patch: { midiSource } };
}

/** Encender/apagar el modo MIDI y, si se enciende sin canal, elegir uno en el MISMO paso. */
export function midiToggleCommand(a: SlotAddress, slot: EffectSlot, on: boolean, fallbackChannel: Id | null): Command {
  const set = paramCommand(a, 'midi', on ? 1 : 0);
  if (on && slot.midiSource === undefined && fallbackChannel !== null) {
    return { type: 'batch', label: tr('Orbit Tune: modo MIDI', 'Orbit Tune: MIDI mode'), commands: [set, midiSourceCommand(a, fallbackChannel)] };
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
    { id: 'tune', label: tr('Afinación', 'Tuning'), keys: tune },
    { id: 'character', label: tr('Carácter', 'Character'), keys: character },
    { id: 'detection', label: tr('Detección', 'Tracking'), keys: [...detection, ...rest] },
    { id: 'midi', label: 'MIDI', keys: [] },
  ];
}

// ── Avisos de combinaciones ──────────────────────────────────────────────────

/**
 * Los avisos de `autotuneWarnings` (core) que tienen sentido en ESTE slot. El
 * de «Formantes no es para el monitor» (id `calidad-no-es-para-monitor`) solo se enseña en la cadena de entrada,
 * que es la que se oye al cantar; en un insert, Formantes es justo lo que se
 * quiere para mezclar.
 */
export function panelWarnings(slot: EffectSlot, chain: SlotAddress['chain']): AutotuneWarning[] {
  return autotuneWarnings(fullParams(slot)).filter((w) => w.id !== 'calidad-no-es-para-monitor' || chain === 'input');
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
      ? tr(
          'Latencia alta para cantar escuchándote: pon el modo Directo o una voz más aguda.',
          'Latency too high to sing while monitoring: switch to Direct mode or a higher voice.',
        )
      : tr(
          'Latencia alta para cantar escuchándote: elige una voz más aguda (Aguda o Media).',
          'Latency too high to sing while monitoring: pick a higher voice (High or Medium).',
        )
    : null;
  return { ms, high, hint };
}

/** «12 ms», «3,4 ms». */
export function formatLatency(ms: number): string {
  return formatSeconds(ms / 1000);
}
