/** Cómo es la ventana de cada efecto: su tamaño y su perilla grande. Solo datos. */

import { type EffectKind, type ParamSpec } from '@orbit/core';
import type { Size } from '../widgets/floating-place';

export interface FxLook {
  size: Size;
  /** El parámetro que manda, en grande, en los que no llevan gráfica. */
  hero?: string;
}

const S: Size = { w: 420, h: 360 };
const M: Size = { w: 580, h: 400 };
const L: Size = { w: 780, h: 500 };

/** Los que no están van a la pequeña, con su primer parámetro en grande. */
const LOOKS: Partial<Record<EffectKind, FxLook>> = {
  eq: { size: L },
  analyzer: { size: L },
  autotune: { size: { w: 680, h: 660 } },
  // Siete perillas en el pie: en la mediana no caben.
  compressor: { size: { w: 660, h: 420 } },
  limiter: { size: M },
  gate: { size: M },
  clipper: { size: M },
  reverb: { size: M },
  deesser: { size: M },
  pump: { size: { w: 600, h: 450 } },
  timefx: { size: { w: 620, h: 560 } },
  convolver: { size: S, hero: 'decay' },
  vinyl: { size: S, hero: 'crackle' },
  delay: { size: { w: 660, h: 450 } },
  chorus: { size: S, hero: 'depth' },
  flanger: { size: S, hero: 'depth' },
  phaser: { size: S, hero: 'depth' },
  // Con «Más» son tres filas de botones debajo de la grande.
  distortion: { size: { w: 420, h: 430 }, hero: 'drive' },
  bitcrush: { size: S, hero: 'bits' },
  autofilter: { size: M },
  stereo: { size: S, hero: 'width' },
  plugin: { size: M },
};

/** Los que bajan el nivel, y los que no tienen nada que medir. */
export const REDUCES: ReadonlySet<string> = new Set(['compressor', 'limiter', 'clipper', 'deesser', 'pump', 'gate']);
export const UNMETERED: ReadonlySet<string> = new Set(['autotune', 'analyzer']);

export function fxLook(kind: string, specs: readonly ParamSpec[]): FxLook {
  const known = Object.hasOwn(LOOKS, kind) ? LOOKS[kind as EffectKind] : undefined;
  return known ?? { size: S, hero: specs.find((s) => !s.options)?.key };
}

/**
 * Los mandos a la vista: los de «Más», solo con `all`; y ninguno que ahora no haga nada. Un delay en milisegundos no mira
 * el compás, y al revés.
 */
export function shownSpecs(kind: string, specs: readonly ParamSpec[], params: Readonly<Record<string, number>>, all: boolean): readonly ParamSpec[] {
  const free = kind === 'delay' && (params['unit'] ?? 0) >= 0.5;
  return specs.filter((s) => {
    if (kind === 'delay' && s.key === 'ms') return free;
    if (free && (s.key === 'time' || s.key === 'triplet')) return false;
    return all || !s.more;
  });
}

/** Por debajo de este ancho, A/B se va a «más» y la mezcla es la última perilla. */
export const NARROW = 560;
/** Y desde este, la mezcla lleva su nombre: antes, el que se cortaba era el del efecto. */
export const ROOMY = 640;
