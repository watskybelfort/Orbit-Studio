/**
 * Cómo se lee un parámetro: su nombre en los dos idiomas y su valor en las
 * unidades en las que se piensa. Una sola tabla para las perillas, el editor de
 * automatización, el LFO, los mandos MIDI y el historial.
 *
 * `spec.label` no se traduce en `params.ts` porque es un dato: lo comparten el
 * motor, el puente de Claude y los plugins, y ya aparece en documentos y
 * preajustes. Aquí se traduce al pintarlo, y el nombre de siempre queda en el
 * globo (`paramTooltip`) para quien lo busque como en FL.
 */

import { getLocale, tr, trCount } from '../i18n';
import {
  formatDb,
  formatGain,
  formatHz,
  formatNumber,
  formatPercent,
  formatRatio,
  formatSeconds,
  formatTimes,
  formatUnit,
} from '../format-number';
import { midiNoteName, scaleLabel } from './notes';
import type { ParamSpec } from './params';
import { CHANNEL_SWING } from './swing';

type Names = readonly [es: string, en: string];

/**
 * Etiqueta de core → cómo se lee en cada idioma. Un término que se busca en
 * inglés también en español (Drive, Glide, Feedback…) va aquí igual en los dos:
 * así se ve que es a propósito y no un olvido.
 */
export const PARAM_NAMES: Readonly<Record<string, Names>> = {
  // Tono y forma
  Tune: ['Afinación', 'Tune'],
  Pitch: ['Afinación', 'Pitch'],
  Semis: ['Semitonos', 'Semitones'],
  Fino: ['Fino', 'Fine'],
  Octave: ['Octava', 'Octave'],
  Octava: ['Octava', 'Octave'],
  Glide: ['Glide', 'Glide'],
  Wave: ['Onda', 'Wave'],
  Unison: ['Unísono', 'Unison'],
  Detune: ['Desafinar', 'Detune'],
  'Uni Det': ['Desafinar unísono', 'Unison detune'],
  'Uni Width': ['Anchura unísono', 'Unison width'],
  Blend: ['Mezcla', 'Blend'],
  Ratio: ['Ratio', 'Ratio'],
  'FM Index': ['Índice FM', 'FM index'],
  'Idx Decay': ['Caída del índice', 'Index decay'],
  Vocal: ['Vocal', 'Vowel'],
  Aire: ['Aire', 'Breath'],
  Vibrato: ['Vibrato', 'Vibrato'],
  Kit: ['Kit', 'Kit'],
  Punch: ['Punch', 'Punch'],
  Drive: ['Drive', 'Drive'],
  Tone: ['Tono', 'Tone'],
  Trozos: ['Trozos', 'Slices'],
  Keytrack: ['Seguir la nota', 'Keytrack'],
  Vel: ['Fuerza', 'Velocity'],
  Modo: ['Modo', 'Mode'],
  Mode: ['Modo', 'Mode'],
  Type: ['Tipo', 'Type'],
  'Macro 1': ['Macro 1', 'Macro 1'],
  'Macro 2': ['Macro 2', 'Macro 2'],
  'Macro 3': ['Macro 3', 'Macro 3'],
  'Macro 4': ['Macro 4', 'Macro 4'],
  'Macro 5': ['Macro 5', 'Macro 5'],
  'Macro 6': ['Macro 6', 'Macro 6'],
  'Macro 7': ['Macro 7', 'Macro 7'],
  'Macro 8': ['Macro 8', 'Macro 8'],

  // Envolvente, filtro y movimiento
  Attack: ['Ataque', 'Attack'],
  Decay: ['Caída', 'Decay'],
  Sustain: ['Sostenido', 'Sustain'],
  Release: ['Relajación', 'Release'],
  Cutoff: ['Corte', 'Cutoff'],
  Reso: ['Resonancia', 'Resonance'],
  Filter: ['Filtro', 'Filter'],
  Filtro: ['Filtro', 'Filter'],
  'Env→Filt': ['Envolvente al filtro', 'Envelope to filter'],
  'Env Amt': ['Envolvente', 'Envelope'],
  'Mod Atk': ['Ataque mod.', 'Mod attack'],
  'Mod Dec': ['Caída mod.', 'Mod decay'],
  'Mod Sus': ['Sostenido mod.', 'Mod sustain'],
  'Mod Rel': ['Relajación mod.', 'Mod release'],
  'Mod Amt': ['Cantidad mod.', 'Mod amount'],
  'Mod →': ['Destino mod.', 'Mod target'],
  LFO: ['LFO', 'LFO'],
  'LFO Rate': ['Velocidad LFO', 'LFO rate'],
  'LFO Amt': ['Cantidad LFO', 'LFO amount'],
  'LFO →': ['Destino LFO', 'LFO target'],
  'LFO Delay': ['Retardo LFO', 'LFO delay'],

  // Muestra
  Start: ['Inicio', 'Start'],
  End: ['Final', 'End'],
  Reverse: ['Invertir', 'Reverse'],
  OneShot: ['Suena entero', 'One-shot'],
  CutGroup: ['Grupo de corte', 'Choke group'],
  HatGroup: ['Corte de los hats', 'Hat choke group'],
  RootKey: ['Nota original', 'Root note'],
  Slide: ['Slide', 'Slide'],
  'Fade In': ['Entrada suave', 'Fade in'],
  'Fade Out': ['Salida suave', 'Fade out'],
  Loop: ['Loop', 'Loop'],
  Fase: ['Fase', 'Phase'],

  // Nivel y ecualizador
  Gain: ['Ganancia', 'Gain'],
  Nivel: ['Nivel', 'Level'],
  Output: ['Salida', 'Output'],
  Anchura: ['Anchura', 'Width'],
  Graves: ['Graves', 'Bass'],
  Medios: ['Medios', 'Mids'],
  Agudos: ['Agudos', 'Treble'],
  LowF: ['Frec. graves', 'Low freq'],
  MidF: ['Frec. medios', 'Mid freq'],
  HighF: ['Frec. agudos', 'High freq'],
  HP: ['Corte grave', 'Low cut'],
  LP: ['Corte agudo', 'High cut'],
  Q: ['Q', 'Q'],
  Mid2: ['Medios 2', 'Mids 2'],
  Mid2F: ['Frec. medios 2', 'Mid 2 freq'],
  Q2: ['Q 2', 'Q 2'],
  Mid3: ['Medios 3', 'Mids 3'],
  Mid3F: ['Frec. medios 3', 'Mid 3 freq'],
  Q3: ['Q 3', 'Q 3'],
  HPSlope: ['Pendiente del corte grave', 'Low cut slope'],
  LPSlope: ['Pendiente del corte agudo', 'High cut slope'],
  MonoBelow: ['Mono por debajo de', 'Mono below'],

  // Dinámica
  Thresh: ['Umbral', 'Threshold'],
  Knee: ['Codo', 'Knee'],
  Makeup: ['Compensar', 'Makeup'],
  ScHp: ['El detector ignora por debajo de', 'Detector low cut'],
  AutoGain: ['Compensar solo', 'Auto makeup'],
  Ceiling: ['Techo', 'Ceiling'],
  'True peak': ['Pico real', 'True peak'],
  Push: ['Empuje', 'Push'],
  Length: ['Duración', 'Length'],
  Trigger: ['Disparo', 'Trigger'],
  Hold: ['Abajo', 'Hold'],
  Curve: ['Curva', 'Curve'],
  Lead: ['Adelanto', 'Lead'],
  Smoothing: ['Suavidad', 'Smoothing'],
  Split: ['Corte', 'Crossover'],
  Slice: ['Trozo', 'Slice'],
  Span: ['Tramo', 'Span'],
  When: ['Cuándo', 'When'],
  Fire: ['Disparar', 'Fire'],
  Open: ['Abierto', 'Open'],
  Brake: ['Frenada', 'Brake'],
  'Keep lows': ['Grave intacto', 'Keep lows'],
  Freq: ['Frecuencia', 'Frequency'],
  'Max cut': ['Reducción máxima', 'Max reduction'],
  Band: ['Zona', 'Band'],
  Match: ['Igualar volumen', 'Match level'],
  'Hear cut': ['Oír lo quitado', 'Hear the cut'],
  Quality: ['Calidad', 'Quality'],

  // Espacio, movimiento y carácter
  Size: ['Tamaño', 'Size'],
  Damp: ['Amortiguación', 'Damping'],
  PreDelay: ['Pre-delay', 'Pre-delay'],
  Time: ['Tiempo', 'Time'],
  Feedback: ['Feedback', 'Feedback'],
  PingPong: ['Ping-pong', 'Ping-pong'],
  'Stereo in': ['Entrada', 'Input'],
  Duck: ['Apartarse', 'Duck'],
  'Duck release': ['Volver', 'Duck release'],
  Feel: ['Figura', 'Feel'],
  'Time in': ['Tiempo en', 'Time in'],
  Milliseconds: ['Milisegundos', 'Milliseconds'],
  'Drop lows': ['Quitar graves', 'Low cut'],
  Rate: ['Velocidad', 'Rate'],
  Depth: ['Profundidad', 'Depth'],
  Voices: ['Voces', 'Voices'],
  Stages: ['Etapas', 'Stages'],
  Crackle: ['Chasquidos', 'Crackle'],
  Noise: ['Ruido', 'Noise'],
  Wow: ['Vaivén', 'Wow'],
  Flutter: ['Temblor', 'Flutter'],
  Bits: ['Bits', 'Bits'],
  Downsmp: ['Muestreo', 'Downsample'],

  // Orbit Autotune
  Tónica: ['Tónica', 'Root'],
  Escala: ['Escala', 'Scale'],
  Velocidad: ['Velocidad', 'Speed'],
  Cantidad: ['Cantidad', 'Amount'],
  Naturalidad: ['Naturalidad', 'Humanize'],
  Flex: ['Flex', 'Flex'],
  'Vibrato natural': ['Vibrato natural', 'Natural vibrato'],
  'Vibrato añadido': ['Vibrato añadido', 'Added vibrato'],
  'Velocidad vibrato': ['Velocidad vibrato', 'Vibrato rate'],
  Transponer: ['Transponer', 'Transpose'],
  Formante: ['Formante', 'Formant'],
  'Conservar formantes': ['Conservar formantes', 'Preserve formants'],
  Notas: ['Notas', 'Notes'],
  Voz: ['Voz', 'Voice'],
  Detección: ['Detección', 'Tracking'],
  'Modo MIDI': ['Modo MIDI', 'MIDI mode'],
};

/**
 * Los que no caben debajo de una perilla (56 px de columna, unas doce letras).
 * Un nombre cortado con «…» no dice nada; el corto sí, y el entero está en el globo.
 */
const SHORT_NAMES: Readonly<Record<string, Names>> = {
  'Uni Det': ['Desafinar', 'Detune'],
  'Uni Width': ['Ancho voces', 'Uni width'],
  'Idx Decay': ['Caída índice', 'Index decay'],
  Keytrack: ['Seguir nota', 'Keytrack'],
  'Env→Filt': ['Env. filtro', 'Env filter'],
  'Mod Sus': ['Sost. mod.', 'Mod sustain'],
  'Mod Rel': ['Relaj. mod.', 'Mod release'],
  'Mod Amt': ['Cant. mod.', 'Mod amount'],
  'LFO Rate': ['Vel. LFO', 'LFO rate'],
  'LFO Amt': ['Cant. LFO', 'LFO amount'],
  'Fade In': ['Fade in', 'Fade in'],
  'Fade Out': ['Fade out', 'Fade out'],
  MonoBelow: ['Mono hasta', 'Mono below'],
  Damp: ['Amortiguar', 'Damping'],
  Mid2F: ['Frec. med. 2', 'Mid 2 freq'],
  Mid3F: ['Frec. med. 3', 'Mid 3 freq'],
  HPSlope: ['Pend. grave', 'Low slope'],
  LPSlope: ['Pend. agudo', 'High slope'],
  ScHp: ['Detector HP', 'Detector HP'],
  AutoGain: ['Comp. solo', 'Auto makeup'],
  CutGroup: ['Grupo corte', 'Choke group'],
  HatGroup: ['Corte hats', 'Hat choke'],
  RootKey: ['Nota orig.', 'Root note'],
  Match: ['Igualar', 'Match'],
  'Keep lows': ['Grave fijo', 'Keep lows'],
  'Max cut': ['Reducción', 'Reduction'],
  'Drop lows': ['Sin graves', 'Low cut'],
};

/** Opciones de un selector → cómo se leen. Lo que no está se lee igual en los dos. */
const OPTION_NAMES: Readonly<Record<string, Names>> = {
  Off: ['No', 'Off'],
  On: ['Sí', 'On'],
  No: ['No', 'No'],
  Sí: ['Sí', 'Yes'],
  Saw: ['Sierra', 'Saw'],
  Square: ['Cuadrada', 'Square'],
  Cuad: ['Cuadrada', 'Square'],
  Triangle: ['Triángulo', 'Triangle'],
  Tri: ['Triángulo', 'Triangle'],
  Sine: ['Seno', 'Sine'],
  Seno: ['Seno', 'Sine'],
  Latin: ['Latino', 'Latin'],
  Invertida: ['Invertida', 'Inverted'],
  Poly: ['Polifónico', 'Poly'],
  LP: ['Paso bajo', 'Low-pass'],
  HP: ['Paso alto', 'High-pass'],
  BP: ['Paso banda', 'Band-pass'],
  Pitch: ['Afinación', 'Pitch'],
  Cutoff: ['Corte', 'Cutoff'],
  Nivel: ['Nivel', 'Level'],
  Wave: ['Onda', 'Wave'],
  Soft: ['Suave', 'Soft'],
  Hard: ['Dura', 'Hard'],
  Fold: ['Plegada', 'Fold'],
  Notes: ['Notas de un canal', 'Notes of a channel'],
  Audio: ['Audio de una pista', 'Audio of a track'],
  '1 bar': ['1 compás', '1 bar'],
  '2 bars': ['2 compases', '2 bars'],
  '4 bars': ['4 compases', '4 bars'],
  Half: ['A la mitad', 'Half speed'],
  'Two thirds': ['A dos tercios', 'Two thirds'],
  Quarter: ['A un cuarto', 'Quarter speed'],
  Stutter: ['Repetir', 'Stutter'],
  'Tape stop': ['Frenazo', 'Tape stop'],
  'Spin up': ['Arranque', 'Spin up'],
  Reverse: ['Al revés', 'Reverse'],
  Gate: ['Puerta', 'Gate'],
  Always: ['Siempre', 'Always'],
  'End of 1 bar': ['Final de 1 compás', 'End of 1 bar'],
  'End of 2 bars': ['Final de 2 compases', 'End of 2 bars'],
  'End of 4 bars': ['Final de 4 compases', 'End of 4 bars'],
  'End of 8 bars': ['Final de 8 compases', 'End of 8 bars'],
  'End of 16 bars': ['Final de 16 compases', 'End of 16 bars'],
  'By hand': ['A mano', 'By hand'],
  Sum: ['Suma', 'Sum'],
  Stereo: ['Estéreo', 'Stereo'],
  Straight: ['Recta', 'Straight'],
  Triplet: ['Tresillo', 'Triplet'],
  Bar: ['Compás', 'Bar'],
  Classic: ['Clásico', 'Classic'],
  Smooth: ['Suave', 'Smooth'],
  Esses: ['Solo las eses', 'Only the esses'],
  'Whole voice': ['Toda la voz', 'Whole voice'],
  Aguda: ['Aguda', 'High'],
  Media: ['Media', 'Medium'],
  Grave: ['Grave', 'Low'],
  Instrumento: ['Instrumento', 'Instrument'],
  Formantes: ['Formantes', 'Formants'],
  Directo: ['Directo', 'Direct'],
  Nota: ['Según la nota', 'By note'],
  Glide: ['Según el glide', 'By glide'],
};

const pick = (names: Names): string => names[getLocale() === 'en' ? 1 : 0];

/** El nombre de un parámetro en el idioma en uso. Uno que no conoce sale igual. */
export function paramLabel(label: string): string {
  const names = PARAM_NAMES[label];
  return names ? pick(names) : label;
}

/** El nombre que cabe debajo de una perilla. Donde haya sitio, `paramLabel`. */
export function paramShortLabel(label: string): string {
  const names = SHORT_NAMES[label];
  return names ? pick(names) : paramLabel(label);
}

/**
 * El nombre a partir de la clave, que es lo que guarda un comando: «cutoff» →
 * «Corte». `table` es la de instrumentos o la de efectos; dentro de cada una, una
 * clave se llama igual en todos (lo fija una prueba).
 */
export function paramKeyLabel(table: Readonly<Record<string, readonly ParamSpec[]>>, key: string): string {
  for (const specs of Object.values(table)) {
    const spec = specs.find((s) => s.key === key);
    if (spec) return paramLabel(spec.label);
  }
  return key === CHANNEL_SWING ? 'Swing' : key;
}

/** Para el globo: el nombre de siempre cuando el que se ve es otro. */
export function paramTooltip(label: string): string | undefined {
  if (getLocale() === 'en') return undefined;
  const shown = paramLabel(label);
  return shown.toLocaleLowerCase('es') === label.toLocaleLowerCase('es') ? undefined : `${shown} (${label})`;
}

/** Texto de una opción de selector. Los nombres de escala los traduce `scaleLabel`. */
export function paramOptionLabel(option: string): string {
  const names = OPTION_NAMES[option];
  return names ? pick(names) : scaleLabel(option);
}

/** Ganancias lineales guardadas sin unidad (0 a 2, 1 = sin tocar). */
const LINEAR_GAINS: ReadonlySet<string> = new Set(['gain', 'output', 'level']);
/** Lo que se cuenta de uno en uno. */
const COUNTED: ReadonlySet<string> = new Set([
  'octave', 'semi', 'unison', 'voices', 'stages', 'slices', 'bits', 'downsample', 'root',
]);

/** Paso de un parámetro que se cuenta (octavas, voces, bits); lo demás es continuo. */
export function paramStep(spec: ParamSpec): number | undefined {
  return COUNTED.has(spec.key) ? 1 : undefined;
}

/**
 * El valor en el que un parámetro no hace nada: ahí nace el arco de su perilla y
 * ahí tira el imán. El 0 de lo que va a los dos lados; el 1 (0 dB, 100 %) de lo
 * que multiplica de 0 a 2. Los demás no tienen.
 */
export function paramNeutral(spec: ParamSpec): number | undefined {
  if (spec.options) return undefined;
  if (spec.min < 0 && spec.max > 0) return 0;
  return spec.min === 0 && spec.max === 2 && !spec.unit ? 1 : undefined;
}

/** El valor de un parámetro como se lee en su perilla. */
export function formatParamValue(spec: ParamSpec, value: number): string {
  if (spec.options) {
    const i = Math.min(spec.options.length - 1, Math.max(0, Math.round(value)));
    return paramOptionLabel(spec.options[i] ?? '');
  }
  if (spec.off && value === spec[spec.off]) return tr('No', 'Off');
  if (spec.unit === 'key') return midiNoteName(value);
  if (spec.cuts) return value > 0.999 ? formatDb(-Infinity) : formatGain(1 - Math.max(0, value));
  const signed = spec.min < 0 && spec.max > 0;
  const whole = COUNTED.has(spec.key);
  switch (spec.unit) {
    case 'Hz':
      return formatHz(value);
    case 's':
      return formatSeconds(value);
    case 'dB':
      return formatDb(value, { signed });
    case 'st':
      return formatUnit(value, 'st', whole && Number.isInteger(value) ? 0 : 1, { signed });
    case 'ms':
    case 'ct':
    case 'cents':
      return formatUnit(value, spec.unit === 'cents' ? 'ct' : spec.unit, 0, { signed });
    case undefined:
    case '':
      break;
    default:
      return formatUnit(value, spec.unit, digitsFor(value), { signed });
  }
  if (spec.key === 'unison') return trCount(Math.round(value), 'voz', 'voces', 'voice', 'voices');
  if (whole) return formatNumber(value, Number.isInteger(value) ? 0 : 1, { signed });
  if (LINEAR_GAINS.has(spec.key) && spec.max === 2) return formatGain(value);
  if (spec.key === 'ratio') return spec.min >= 1 ? formatRatio(value) : formatTimes(value);
  if (spec.min >= -1 && spec.max <= 2) return formatPercent(value, { signed });
  return formatNumber(value, digitsFor(value), { signed });
}

/** Tres cifras que dicen algo, sea grande o pequeño el valor. */
function digitsFor(value: number): number {
  const size = Math.abs(value);
  return size >= 100 ? 0 : size >= 10 ? 1 : 2;
}
