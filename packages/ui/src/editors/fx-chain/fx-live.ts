/**
 * El dato corto que cada efecto enseña en su fila: qué está haciendo, de un
 * vistazo y sin abrirlo. Uno por tipo de efecto; el resto de sus perillas se
 * ven al abrirlo.
 *
 * En la dinámica lo que de verdad se quiere ver es cuánto está bajando, y eso
 * solo lo sabe el motor: hasta que lo mande, la fila enseña el umbral, que es
 * lo que decide cuándo entra.
 */

import {
  EFFECT_PARAMS,
  effectSpecs,
  formatDb,
  formatHz,
  formatParamValue,
  formatPercent,
  formatUnit,
  isKnownEffect,
  matchAutotunePreset,
  paramOptionLabel,
  tr,
  type EffectKind,
  type EffectSlot,
} from '@orbit/core';
import { eqActiveBands } from '../mixer/eq-response';

type LiveSlot = Pick<EffectSlot, 'kind' | 'mix' | 'params'>;

function param(slot: LiveSlot, key: string): number {
  return slot.params[key] ?? effectSpecs(slot.kind).find((s) => s.key === key)?.default ?? 0;
}

function bands(slot: LiveSlot): string {
  const n = eqActiveBands(slot.params);
  if (n === 0) return tr('Plano', 'Flat');
  return formatUnit(n, n === 1 ? tr('banda', 'band') : tr('bandas', 'bands'));
}

function width(slot: LiveSlot): string {
  const w = param(slot, 'width');
  return w === 0 ? 'Mono' : formatPercent(w);
}

function division(slot: LiveSlot): string {
  if (param(slot, 'unit') >= 0.5) return formatUnit(param(slot, 'ms'), 'ms');
  const options = EFFECT_PARAMS.delay.find((s) => s.key === 'time')?.options ?? [];
  const i = Math.min(options.length - 1, Math.max(0, Math.round(param(slot, 'time'))));
  const name = paramOptionLabel(options[i] ?? '');
  return param(slot, 'triplet') >= 0.5 ? `${name}T` : name;
}

function tuning(slot: LiveSlot): string {
  return matchAutotunePreset(slot.params)?.label ?? formatUnit(param(slot, 'speed'), 'ms');
}

/** Sin ceros de relleno: en la fila el dato es corto, «−18 dB». */
const decibels = (key: string) => (slot: LiveSlot) => formatDb(param(slot, key), { trim: true });
const mix = (slot: LiveSlot): string => formatPercent(slot.mix);
const rate = (slot: LiveSlot): string => formatHz(param(slot, 'rate'));

const LIVE: Readonly<Record<EffectKind, (slot: LiveSlot) => string>> = {
  eq: bands,
  compressor: decibels('threshold'),
  limiter: decibels('ceiling'),
  clipper: (s) => formatDb(param(s, 'push'), { trim: true, signed: true }),
  deesser: (s) => formatHz(param(s, 'freq')),
  pump: (s) => formatParamValue(EFFECT_PARAMS.pump[0]!, param(s, 'amount')),
  timefx: (s) => paramOptionLabel(EFFECT_PARAMS.timefx[0]!.options![Math.round(param(s, 'mode'))] ?? ''),
  gate: decibels('threshold'),
  reverb: mix,
  convolver: mix,
  vinyl: mix,
  delay: division,
  chorus: rate,
  flanger: rate,
  phaser: rate,
  distortion: (s) => formatPercent(param(s, 'drive')),
  bitcrush: (s) => formatUnit(param(s, 'bits'), 'bits'),
  autofilter: (s) => formatHz(param(s, 'cutoff')),
  stereo: width,
  autotune: tuning,
  // Un medidor no cambia el sonido, y un plugin del usuario no dice cuál de sus
  // perillas manda: ahí solo se enseña la mezcla, y solo si no está entera.
  analyzer: () => '',
  plugin: (s) => (s.mix < 1 ? mix(s) : ''),
};

/** El dato de la fila, o '' si ese efecto no tiene ninguno que contar (o es de una versión más nueva). */
export function slotLive(slot: LiveSlot): string {
  return isKnownEffect(slot.kind) ? LIVE[slot.kind](slot) : '';
}
