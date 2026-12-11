/**
 * Presets del Orbit Autotune (docs/AUTOTUNE.md §2.3). Módulo puro: la cadena
 * vocal y el panel del Autotune los leen de aquí, y la UI no duplica valores.
 *
 * Un preset es CARÁCTER, no tonalidad ni contexto:
 *
 * - NO lleva `root`/`scale` (y tampoco `noteMask`): esos los da la tonalidad
 *   del tema (`autotuneKeyParams`) o el usuario.
 * - NO lleva `range` (el tipo de voz es del cantante, no del estilo; además
 *   cambiarlo mueve la latencia del efecto) ni `midi` (depende de que haya un
 *   canal que mande notas).
 * - NO lleva `mode` (Calidad/Directo). El modo es de la SITUACIÓN, no del
 *   estilo: Directo para grabar escuchándose (4-6 ms), Calidad para mezclar o
 *   para correcciones grandes. Los seis suenan a lo que dicen en los dos: con
 *   las correcciones de afinar (≤ 1 st) las formantes casi no se mueven en
 *   Directo, y la Ardilla arrastra las formantes en los dos modos (en Directo
 *   siempre; en Calidad por su `preserve = 0`). Forzarlo haría que elegir
 *   «Natural» mientras se graba subiera la latencia del monitor sin avisar.
 * - SÍ lleva todo lo demás, completo: aplicar un preset detrás de otro no deja
 *   restos del anterior (un `transpose` de la Ardilla no se queda pegado al
 *   pasar a Natural).
 */

import { EFFECT_PARAMS } from './params';

export interface AutotunePreset {
  /** Estable: lo guardan la cadena vocal y las herramientas de Claude. */
  id: string;
  label: string;
  /** Por qué suena así, en una frase (se enseña en el panel). */
  why: string;
  params: Readonly<Record<string, number>>;
}

/** Los parámetros que fija un preset (todos los del autotune menos los de contexto). */
export const AUTOTUNE_PRESET_KEYS: readonly string[] = [
  'speed',
  'amount',
  'humanize',
  'flex',
  'vibrato',
  'vibDepth',
  'vibRate',
  'transpose',
  'formant',
  'preserve',
  'tracking',
];

/** Los que un preset nunca toca. */
export const AUTOTUNE_CONTEXT_KEYS: readonly string[] = ['root', 'scale', 'noteMask', 'range', 'midi', 'mode'];

const preset = (
  id: string,
  label: string,
  why: string,
  p: {
    speed: number;
    amount?: number;
    humanize?: number;
    flex?: number;
    vibrato?: number;
    vibDepth?: number;
    vibRate?: number;
    transpose?: number;
    formant?: number;
    preserve?: number;
    tracking?: number;
  },
): AutotunePreset => ({
  id,
  label,
  why,
  params: Object.freeze({
    speed: p.speed,
    amount: p.amount ?? 1,
    humanize: p.humanize ?? 0,
    flex: p.flex ?? 0,
    vibrato: p.vibrato ?? 1,
    vibDepth: p.vibDepth ?? 0,
    vibRate: p.vibRate ?? 5.5,
    transpose: p.transpose ?? 0,
    formant: p.formant ?? 0,
    preserve: p.preserve ?? 1,
    tracking: p.tracking ?? 0.5,
  }),
});

export const AUTOTUNE_PRESETS: readonly AutotunePreset[] = Object.freeze([
  preset(
    'trap-duro',
    'Trap duro',
    'Salto instantáneo de nota a nota y notas rectas, sin el vibrato del cantante: el escalón audible del trap.',
    { speed: 0, vibrato: 0 },
  ),
  preset(
    'reggaeton',
    'Reggaetón',
    'Casi tan rápido como el trap, pero las notas largas respiran un poco: afinado y brillante sin sonar a robot.',
    { speed: 8, humanize: 0.35, vibrato: 0.4 },
  ),
  preset(
    'natural',
    'Natural',
    'Llega a la nota en unos 50 ms, deja el vibrato y no toca lo que ya está a menos de 20 cents: se oye afinado, no procesado.',
    { speed: 50, humanize: 0.5, flex: 0.2 },
  ),
  preset(
    'boom-bap-suave',
    'Boom bap suave',
    'Corrección lenta y parcial para rap cantado: solo arregla lo que se va más de 35 cents y deja la voz casi intacta.',
    { speed: 120, amount: 0.8, humanize: 0.6, flex: 0.35 },
  ),
  preset(
    'robot-extremo',
    'Robot extremo',
    'Salto instantáneo, sin vibrato y detectando hasta la voz con aire: cada sílaba cae clavada en la escala.',
    { speed: 0, vibrato: 0, tracking: 0.85 },
  ),
  preset(
    'ardilla',
    'Ardilla (sin formantes)',
    'Una octava arriba arrastrando las formantes: la voz de dibujo animado, como efecto buscado.',
    { speed: 0, vibrato: 0, transpose: 12, preserve: 0 },
  ),
]);

export function findAutotunePreset(id: string): AutotunePreset | undefined {
  return AUTOTUNE_PRESETS.find((p) => p.id === id);
}

/**
 * Los params de un autotune con un preset aplicado: los del preset encima de
 * los que ya tiene, y los de contexto (`root`, `scale`, `noteMask`, `range`,
 * `midi`) como estaban. Devuelve un objeto nuevo; preset desconocido = copia.
 */
export function applyAutotunePreset(params: Readonly<Record<string, number>>, id: string): Record<string, number> {
  const out: Record<string, number> = { ...params };
  const found = findAutotunePreset(id);
  if (!found) return out;
  for (const key of AUTOTUNE_PRESET_KEYS) {
    const value = found.params[key];
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/**
 * El preset cuyos valores coinciden con estos params (o null). Para que el
 * panel marque cuál está puesto sin guardar el id en el proyecto.
 */
export function matchAutotunePreset(params: Readonly<Record<string, number>>): AutotunePreset | null {
  const defaults: Record<string, number> = {};
  for (const spec of EFFECT_PARAMS.autotune) defaults[spec.key] = spec.default;
  for (const p of AUTOTUNE_PRESETS) {
    let same = true;
    for (const key of AUTOTUNE_PRESET_KEYS) {
      const have = params[key] ?? defaults[key];
      if (have === undefined || Math.abs(have - p.params[key]!) > 1e-9) {
        same = false;
        break;
      }
    }
    if (same) return p;
  }
  return null;
}
