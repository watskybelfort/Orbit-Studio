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
 * - NO lleva `mode` (Formantes/Directo). El modo es de lo que se HACE, no del
 *   estilo: Directo para cantar y afinar (4-6 ms, y el que mejor trata la voz
 *   grave al corregir), Formantes para transponer o mover formantes. Los seis suenan a lo que dicen en los dos: con
 *   las correcciones de afinar (≤ 1 st) las formantes casi no se mueven en
 *   Directo, y la Ardilla arrastra las formantes en los dos modos (en Directo
 *   siempre; en Formantes por su `preserve = 0`). Forzarlo haría que elegir
 *   «Natural» mientras se graba subiera la latencia del monitor sin avisar.
 * - SÍ lleva todo lo demás, completo: aplicar un preset detrás de otro no deja
 *   restos del anterior (un `transpose` de la Ardilla no se queda pegado al
 *   pasar a Natural).
 */

import { tr } from '../i18n';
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
    tr('Trap duro', 'Hard trap'),
    tr('Salto instantáneo de nota a nota y notas rectas, sin el vibrato del cantante: el escalón audible del trap.', 'Instant jump from note to note and straight notes, without the singer\'s vibrato: the audible trap step.'),
    { speed: 0, vibrato: 0 },
  ),
  preset(
    'reggaeton',
    'Reggaetón',
    tr('Casi tan rápido como el trap, pero las notas largas respiran un poco: afinado y brillante sin sonar a robot.', 'Almost as fast as trap, but long notes breathe a little: in tune and bright without sounding robotic.'),
    { speed: 8, humanize: 0.35, vibrato: 0.4 },
  ),
  preset(
    'natural',
    'Natural',
    tr('Llega a la nota en unos 50 ms, deja el vibrato y no toca lo que ya está a menos de 20 cents: se oye afinado, no procesado.', 'Reaches the note in about 50 ms, keeps the vibrato and leaves alone anything already within 20 cents: it sounds in tune, not processed.'),
    { speed: 50, humanize: 0.5, flex: 0.2 },
  ),
  preset(
    'boom-bap-suave',
    tr('Boom bap suave', 'Soft boom bap'),
    tr('Corrección lenta y parcial para rap cantado: solo arregla lo que se va más de 35 cents y deja la voz casi intacta.', 'Slow, partial correction for sung rap: only fixes what drifts more than 35 cents and leaves the voice almost untouched.'),
    { speed: 120, amount: 0.8, humanize: 0.6, flex: 0.35 },
  ),
  preset(
    'robot-extremo',
    tr('Robot extremo', 'Extreme robot'),
    tr('Salto instantáneo, sin vibrato y detectando hasta la voz con aire: cada sílaba cae clavada en la escala.', 'Instant jump, no vibrato and tracking even breathy voice: every syllable lands right on the scale.'),
    { speed: 0, vibrato: 0, tracking: 0.85 },
  ),
  preset(
    'ardilla',
    tr('Ardilla (sin formantes)', 'Chipmunk (no formants)'),
    tr('Una octava arriba arrastrando las formantes: la voz de dibujo animado, como efecto buscado (igual en los dos modos).', 'One octave up dragging the formants: the cartoon voice, as a deliberate effect (same in both modes).'),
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

/** Un aviso para el panel del Autotune: qué pasa y qué hacer. */
export interface AutotuneWarning {
  id: 'directo-arrastra-formantes' | 'formante-solo-en-calidad' | 'calidad-no-es-para-monitor';
  text: string;
}

/**
 * Avisos de una combinación de parámetros que no hace lo que parece (puro;
 * los enseña el panel). Nace de la ronda 1 del crítico: en Directo, el modo de
 * fábrica, transponer arrastra las formantes (+5 st de `transpose` las mueve
 * +5,25 st) y `formant`/`preserve` no responden; arreglarlo en Directo no es
 * barato (conservar formantes pide el PSOLA del modo Formantes y su latencia), así que
 * se dice.
 */
export function autotuneWarnings(params: Readonly<Record<string, number>>): AutotuneWarning[] {
  const out: AutotuneWarning[] = [];
  const directo = (params['mode'] ?? 1) >= 0.5;
  const transpose = Math.abs(params['transpose'] ?? 0);
  const formant = Math.abs(params['formant'] ?? 0);
  const preserve = (params['preserve'] ?? 1) >= 0.5;
  if (directo && transpose >= 2) {
    out.push({
      id: 'directo-arrastra-formantes',
      text: tr('En Directo, transponer arrastra las formantes: la voz suena a ardilla o a ogro. Para transponer conservando la voz, usa el modo Formantes.', 'In Direct mode, transposing drags the formants: the voice sounds like a chipmunk or an ogre. To transpose while keeping the voice, use Formants mode.'),
    });
  }
  if (directo && (formant > 0 || !preserve)) {
    out.push({
      id: 'formante-solo-en-calidad',
      text: tr('Formante y Conservar formantes solo actúan en el modo Formantes. Directo es para cantar y afinar.', 'Formant and Preserve formants only work in Formants mode. Direct is for singing and tuning.'),
    });
  }
  if (!directo) {
    out.push({
      id: 'calidad-no-es-para-monitor',
      text: tr('El modo Formantes es para transponer y mover formantes, y añade latencia (17 ms en voz Media): para cantar escuchándote y afinar, usa Directo.', 'Formants mode is for transposing and moving formants, and it adds latency (17 ms on Medium voice): to sing while monitoring and to tune, use Direct.'),
    });
  }
  return out;
}
