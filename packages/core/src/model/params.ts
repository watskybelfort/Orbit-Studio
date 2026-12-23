/**
 * Registro central de parámetros de instrumentos y efectos.
 * UI (perillas), motor (DSP), automatización y MCP leen de aquí:
 * un parámetro se define una sola vez.
 */

import { AUTOTUNE_SCALES, type EffectKind, type InstrumentKind } from './types';
import { KEY_ROOT_NAMES } from './notes';
import { tr } from '../i18n';

export interface ParamSpec {
  /** Clave en `params`. */
  key: string;
  /** Nombre visible. */
  label: string;
  min: number;
  max: number;
  default: number;
  /** Curva de la perilla: lin | exp (frecuencias/tiempos). */
  curve?: 'lin' | 'exp';
  unit?: string;
  /** Valores discretos con etiqueta (selector en vez de perilla). */
  options?: string[];
  /**
   * El parámetro existe y se puede mover, pero NO se automatiza ni se le pone
   * un LFO. El caso que obligó a distinguirlo: `size`/`decay`/`damp` del
   * convolver reconstruyen la IR entera (FFT de toda la cola, ~11 ms y cientos
   * de KB) y hacerlo una vez por bloque en el hilo de audio es un glitch
   * garantizado. No es una limitación de la UI: es que el motor no puede
   * permitirse ese cambio con el transporte rodando.
   */
  static?: boolean;
  /** El extremo en el que el parámetro no hace nada, y así se lee: «No» en vez de «8 s». */
  off?: 'min' | 'max';
  /**
   * El valor va de 0 a 1 y se LEE en decibelios: cuánto quita, `20·log10(1 − v)`. Un «0,6» no dice nada; «−8 dB», sí.
   */
  cuts?: true;
  /**
   * De los que se tocan una vez: va detrás de «Más». A la vista, cuatro como mucho (91 §5). Sin ninguno marcado, se ven
   * todos.
   */
  more?: true;
  /**
   * Con qué nace el efecto que alguien PONE, si no es `default`. Así se mejora uno sin cambiar cómo suena un proyecto que ya
   * lo tenía: a ese le falta la clave y se lee con `default`, que no se toca nunca.
   */
  fresh?: number;
}

const p = (
  key: string,
  label: string,
  min: number,
  max: number,
  def: number,
  extra: Partial<ParamSpec> = {},
): ParamSpec => ({ key, label, min, max, default: def, ...extra });

/** Lo que cae un corte del ecualizador, por octava. */
const SLOPES: Partial<ParamSpec> = { options: ['12 dB/oct', '24 dB/oct', '36 dB/oct', '48 dB/oct'] };

/** Los grupos de corte (PRO-02): dos canales con el mismo número se callan el uno al otro. */
const CUT_GROUPS: Partial<ParamSpec> = { options: ['Off', '1', '2', '3', '4', '5', '6', '7', '8'], static: true };
const VOICE_MODES: Partial<ParamSpec> = { options: ['Poly', 'Mono', 'Legato'], static: true };
const WHOLE: Partial<ParamSpec> = { options: ['Off', 'On'], static: true };

// ── Instrumentos ─────────────────────────────────────────────────────────────

export const INSTRUMENT_PARAMS: Record<InstrumentKind, ParamSpec[]> = {
  sub808: [
    p('tune', 'Tune', -12, 12, 0, { unit: 'st' }),
    p('decay', 'Decay', 0.1, 4, 1.2, { unit: 's', curve: 'exp' }),
    p('drive', 'Drive', 0, 1, 0.45),
    p('glide', 'Glide', 0, 0.5, 0.06, { unit: 's' }),
    p('punch', 'Punch', 0, 1, 0.5),
    p('tone', 'Tone', 200, 4000, 900, { unit: 'Hz', curve: 'exp' }),
    p('voiceMode', 'Modo', 0, 2, 0, VOICE_MODES),
    p('slideLen', 'Slide', 0, 1, 0, { options: ['Glide', 'Nota'], static: true }),
  ],
  synth: [
    p('wave', 'Wave', 0, 3, 0, { options: ['Saw', 'Square', 'Triangle', 'Sine'] }),
    p('cutoff', 'Cutoff', 40, 18000, 4000, { unit: 'Hz', curve: 'exp' }),
    p('resonance', 'Reso', 0, 1, 0.2),
    p('envAmount', 'Env→Filt', 0, 1, 0.4),
    p('attack', 'Attack', 0.001, 2, 0.005, { unit: 's', curve: 'exp' }),
    p('decay', 'Decay', 0.01, 3, 0.3, { unit: 's', curve: 'exp' }),
    p('sustain', 'Sustain', 0, 1, 0.7),
    p('release', 'Release', 0.01, 4, 0.25, { unit: 's', curve: 'exp' }),
    p('unison', 'Unison', 1, 5, 1),
    p('detune', 'Detune', 0, 0.5, 0.1),
    p('octave', 'Octave', -2, 2, 0),
  ],
  supersaw: [
    p('detune', 'Detune', 0, 1, 0.4),
    p('blend', 'Blend', 0, 1, 0.7),
    p('cutoff', 'Cutoff', 200, 18000, 8000, { unit: 'Hz', curve: 'exp' }),
    p('attack', 'Attack', 0.001, 2, 0.01, { unit: 's', curve: 'exp' }),
    p('release', 'Release', 0.01, 4, 0.4, { unit: 's', curve: 'exp' }),
    p('width', 'Anchura', 0, 1, 0.8),
    p('octave', 'Octave', -2, 2, 0),
  ],
  fm: [
    p('ratio', 'Ratio', 0.5, 12, 2),
    p('index', 'FM Index', 0, 10, 3),
    p('indexDecay', 'Idx Decay', 0.01, 3, 0.4, { unit: 's', curve: 'exp' }),
    p('attack', 'Attack', 0.001, 2, 0.002, { unit: 's', curve: 'exp' }),
    p('decay', 'Decay', 0.01, 4, 1.2, { unit: 's', curve: 'exp' }),
    p('sustain', 'Sustain', 0, 1, 0.0),
    p('release', 'Release', 0.01, 4, 0.4, { unit: 's', curve: 'exp' }),
    p('octave', 'Octave', -2, 2, 0),
  ],
  drums: [
    p('kit', 'Kit', 0, 2, 0, { options: ['Trap', 'Boom Bap', 'Latin'] }),
    p('tone', 'Tone', 0, 1, 0.5),
    p('decay', 'Decay', 0.2, 2, 1),
    p('punch', 'Punch', 0, 1, 0.5),
    // Solo sus hats: un kit entero en un grupo se cortaría a sí mismo.
    p('hatGroup', 'HatGroup', 0, 8, 0, CUT_GROUPS),
  ],
  // Orbit Nova: perillas FIJAS que valen para cualquier preset. Las dos
  // macros toman su etiqueta del preset cargado (la UI la lee de ahí).
  nova: [
    p('octave', 'Octave', -2, 2, 0),
    p('filter', 'Filter', 0, 1, 0.5),
    p('attack', 'Attack', 0, 1, 0.5),
    p('release', 'Release', 0, 1, 0.5),
    p('drive', 'Drive', 0, 1, 0),
    p('width', 'Anchura', 0, 1, 0.5),
    p('macro1', 'Macro 1', 0, 1, 0.5),
    p('macro2', 'Macro 2', 0, 1, 0.5),
  ],
  // Orbit Vox: síntesis de formantes (vocal sintética por vocal).
  vox: [
    p('vowel', 'Vocal', 0, 4, 0, { options: ['A', 'E', 'I', 'O', 'U'] }),
    p('breath', 'Aire', 0, 1, 0.25),
    p('vibrato', 'Vibrato', 0, 1, 0.3),
    p('attack', 'Attack', 0.001, 2, 0.08, { unit: 's', curve: 'exp' }),
    p('release', 'Release', 0.01, 4, 0.4, { unit: 's', curve: 'exp' }),
    p('octave', 'Octave', -2, 2, 0),
  ],
  // Orbit Slicer: trocea un sample y dispara un trozo por nota.
  slicer: [
    p('slices', 'Trozos', 2, 32, 8),
    p('attack', 'Attack', 0.0005, 0.5, 0.002, { unit: 's', curve: 'exp' }),
    p('release', 'Release', 0.005, 2, 0.06, { unit: 's', curve: 'exp' }),
    p('pitch', 'Pitch', -24, 24, 0, { unit: 'st' }),
    p('reverse', 'Reverse', 0, 1, 0, { options: ['Off', 'On'] }),
    p('oneShot', 'OneShot', 0, 1, 0, WHOLE),
    p('voiceMode', 'Modo', 0, 2, 0, VOICE_MODES),
    p('cutGroup', 'CutGroup', 0, 8, 0, CUT_GROUPS),
  ],
  sampler: [
    // Que suene entero aunque la nota sea de un paso: lo normal en un 808, un bombo o un clap.
    p('oneShot', 'OneShot', 0, 1, 0, WHOLE),
    p('voiceMode', 'Modo', 0, 2, 0, VOICE_MODES),
    p('cutGroup', 'CutGroup', 0, 8, 0, CUT_GROUPS),
    // La nota a la que está grabado: en esa tecla suena tal cual.
    p('root', 'RootKey', 0, 127, 60, { unit: 'key', static: true }),
    p('pitch', 'Pitch', -24, 24, 0, { unit: 'st' }),
    p('attack', 'Attack', 0.001, 2, 0.001, { unit: 's', curve: 'exp' }),
    p('decay', 'Decay', 0.02, 8, 8, { unit: 's', curve: 'exp', off: 'max' }),
    p('release', 'Release', 0.005, 4, 0.05, { unit: 's', curve: 'exp' }),
    p('glide', 'Glide', 0, 0.5, 0.06, { unit: 's' }),
    p('start', 'Start', 0, 1, 0),
    // `end` cierra la lectura antes del final del archivo: es el "acortar" del
    // sonido, y con `start` deja recortado cualquier sample sin destruirlo.
    p('end', 'End', 0, 1, 1),
    p('fadeIn', 'Fade In', 0, 2, 0, { unit: 's' }),
    p('fadeOut', 'Fade Out', 0, 2, 0, { unit: 's' }),
    p('gain', 'Gain', 0, 2, 1),
    p('reverse', 'Reverse', 0, 1, 0, { options: ['Off', 'On'] }),
    // Invertir la FASE (no el tiempo): lo que hace falta cuando dos capas se
    // cancelan entre sí. El "invertir el tiempo" es `reverse`.
    p('polarity', 'Fase', 0, 1, 0, { options: ['Normal', 'Invertida'] }),
    p('loop', 'Loop', 0, 1, 0, { options: ['Off', 'On'] }),
    p('keytrack', 'Keytrack', 0, 1, 1, { options: ['Off', 'On'] }),
  ],
  // Orbit Prisma: el instrumento grande de presets (ver model/prisma.ts). A
  // diferencia de Nova, sus perillas son ABSOLUTAS: el preset carga sus
  // valores en el canal y a partir de ahí todo se toca a mano.
  prisma: [
    // Mezcla y afinación
    p('level', 'Nivel', 0, 2, 1),
    p('octave', 'Octava', -3, 3, 0),
    p('semi', 'Semis', -12, 12, 0, { unit: 'st' }),
    p('fine', 'Fino', -100, 100, 0, { unit: 'ct' }),
    p('glide', 'Glide', 0, 1, 0, { unit: 's' }),
    p('voiceMode', 'Modo', 0, 2, 0, { options: ['Poly', 'Mono', 'Legato'] }),
    p('unison', 'Unison', 1, 8, 1),
    p('uniDetune', 'Uni Det', 0, 1, 0.25),
    p('uniWidth', 'Uni Width', 0, 1, 0.6),
    // Filtro
    p('filterType', 'Filtro', 0, 3, 0, { options: ['LP', 'HP', 'BP', 'Notch'] }),
    p('cutoff', 'Cutoff', 30, 20000, 20000, { unit: 'Hz', curve: 'exp' }),
    p('resonance', 'Reso', 0, 1, 0.15),
    p('filterEnv', 'Env→Filt', -1, 1, 0),
    p('keytrack', 'Keytrack', 0, 1, 0),
    // Envolvente de amplitud
    p('attack', 'Attack', 0.001, 4, 0.005, { unit: 's', curve: 'exp' }),
    p('decay', 'Decay', 0.005, 8, 0.6, { unit: 's', curve: 'exp' }),
    p('sustain', 'Sustain', 0, 1, 0.8),
    p('release', 'Release', 0.005, 8, 0.3, { unit: 's', curve: 'exp' }),
    // Envolvente de modulación (destino elegible)
    p('modAttack', 'Mod Atk', 0.001, 4, 0.005, { unit: 's', curve: 'exp' }),
    p('modDecay', 'Mod Dec', 0.005, 8, 0.4, { unit: 's', curve: 'exp' }),
    p('modSustain', 'Mod Sus', 0, 1, 0),
    p('modRelease', 'Mod Rel', 0.005, 8, 0.3, { unit: 's', curve: 'exp' }),
    p('modAmount', 'Mod Amt', -1, 1, 0),
    p('modTarget', 'Mod →', 0, 4, 1, {
      options: ['Pitch', 'Cutoff', 'Nivel', 'Wave', 'Pan'],
    }),
    // LFO propio del instrumento (por voz, distinto de los LFOs del proyecto)
    p('lfoShape', 'LFO', 0, 4, 0, { options: ['Seno', 'Tri', 'Saw', 'Cuad', 'S&H'] }),
    p('lfoRate', 'LFO Rate', 0.05, 20, 5, { unit: 'Hz', curve: 'exp' }),
    p('lfoAmount', 'LFO Amt', 0, 1, 0),
    p('lfoTarget', 'LFO →', 0, 4, 0, {
      options: ['Pitch', 'Cutoff', 'Nivel', 'Wave', 'Pan'],
    }),
    p('lfoDelay', 'LFO Delay', 0, 3, 0, { unit: 's' }),
    // Carácter
    p('wave', 'Wave', 0, 1, 0.5),
    p('drive', 'Drive', 0, 1, 0),
    p('bass', 'Graves', -12, 12, 0, { unit: 'dB' }),
    p('treble', 'Agudos', -12, 12, 0, { unit: 'dB' }),
    p('width', 'Anchura', 0, 2, 1),
    p('velSens', 'Vel', 0, 1, 0.6),
    // Macros del preset (la etiqueta la pone el preset cargado)
    p('macro1', 'Macro 1', 0, 1, 0.5),
    p('macro2', 'Macro 2', 0, 1, 0.5),
    p('macro3', 'Macro 3', 0, 1, 0.5),
    p('macro4', 'Macro 4', 0, 1, 0.5),
    p('macro5', 'Macro 5', 0, 1, 0.5),
    p('macro6', 'Macro 6', 0, 1, 0.5),
    p('macro7', 'Macro 7', 0, 1, 0.5),
    p('macro8', 'Macro 8', 0, 1, 0.5),
  ],
};

/** Número de macros que expone un preset de Prisma. */
export const PRISMA_MACROS = 8;

/**
 * Mapa de piezas del kit de drums (canal kind='drums'):
 * la altura MIDI elige la pieza, estilo drum map.
 */
export const DRUM_MAP: Record<number, string> = {
  36: 'kick', // C3
  37: 'rim',
  38: 'snare',
  39: 'clap',
  42: 'hat',
  46: 'openhat',
  45: 'tom',
  48: 'conga',
  49: 'crash',
  70: 'shaker',
};

// ── Efectos ──────────────────────────────────────────────────────────────────

export const EFFECT_PARAMS: Record<EffectKind, ParamSpec[]> = {
  eq: [
    p('hpFreq', 'HP', 20, 1000, 20, { unit: 'Hz', curve: 'exp' }),
    p('lowGain', 'Graves', -18, 18, 0, { unit: 'dB' }),
    p('lowFreq', 'LowF', 40, 600, 120, { unit: 'Hz', curve: 'exp' }),
    p('midGain', 'Medios', -18, 18, 0, { unit: 'dB' }),
    p('midFreq', 'MidF', 200, 8000, 1000, { unit: 'Hz', curve: 'exp' }),
    p('midQ', 'Q', 0.3, 8, 1),
    p('highGain', 'Agudos', -18, 18, 0, { unit: 'dB' }),
    p('highFreq', 'HighF', 1500, 16000, 6000, { unit: 'Hz', curve: 'exp' }),
    p('lpFreq', 'LP', 1000, 20000, 20000, { unit: 'Hz', curve: 'exp' }),
    // Las bandas 6 y 7 (DSP-20): con recorrido entero, de una resonancia de sub a una silbante, y Q de quirófano.
    p('mid2Gain', 'Mid2', -18, 18, 0, { unit: 'dB' }),
    p('mid2Freq', 'Mid2F', 40, 18000, 300, { unit: 'Hz', curve: 'exp' }),
    p('mid2Q', 'Q2', 0.2, 18, 1, { curve: 'exp' }),
    p('mid3Gain', 'Mid3', -18, 18, 0, { unit: 'dB' }),
    p('mid3Freq', 'Mid3F', 40, 18000, 3000, { unit: 'Hz', curve: 'exp' }),
    p('mid3Q', 'Q3', 0.2, 18, 1, { curve: 'exp' }),
    p('hpSlope', 'HPSlope', 0, 3, 0, SLOPES),
    p('lpSlope', 'LPSlope', 0, 3, 0, SLOPES),
  ],
  compressor: [
    p('threshold', 'Thresh', -60, 0, -18, { unit: 'dB' }),
    p('ratio', 'Ratio', 1, 20, 4),
    p('attack', 'Attack', 0.0005, 0.2, 0.01, { unit: 's', curve: 'exp' }),
    p('release', 'Release', 0.02, 1, 0.15, { unit: 's', curve: 'exp' }),
    p('knee', 'Knee', 0, 24, 6, { unit: 'dB' }),
    p('makeup', 'Makeup', 0, 24, 0, { unit: 'dB' }),
    // Lo que el detector no oye por debajo: que el 808 no le baje el volumen a todo el tema (DSP-21).
    p('scHp', 'ScHp', 20, 500, 20, { unit: 'Hz', curve: 'exp', off: 'min' }),
    p('autoGain', 'AutoGain', 0, 1, 0, { options: ['Off', 'On'] }),
  ],
  limiter: [
    p('gain', 'Gain', 0, 24, 0, { unit: 'dB' }),
    p('ceiling', 'Ceiling', -6, 0, -0.3, { unit: 'dB' }),
    p('release', 'Release', 0.01, 0.5, 0.05, { unit: 's', curve: 'exp' }),
    // True peak (BS.1770-4): mira también el pico ENTRE muestras (×4). Apagado
    // por defecto para que los proyectos y el golden suenen exactamente igual.
    p('truePeak', 'True peak', 0, 1, 0, { options: ['Off', 'On'] }),
    // Suave baja en rampa y no deforma un 808 (dsp/smooth-limiter.ts). Cambia la latencia: no se automatiza.
    p('mode', 'Mode', 0, 1, 0, { options: ['Classic', 'Smooth'], static: true, fresh: 1 }),
  ],
  // Recorte con techo exacto (dsp/clip.ts). `knee` dice cuánto antes del techo empieza a doblar: 0,25 son 2,5 dB.
  clipper: [
    p('push', 'Push', -12, 24, 0, { unit: 'dB' }),
    p('ceiling', 'Ceiling', -12, 0, -0.3, { unit: 'dB' }),
    p('knee', 'Knee', 0, 1, 0.25, { cuts: true }),
    p('listen', 'Hear cut', 0, 1, 0, { options: ['Off', 'On'] }),
    p('match', 'Match', 0, 1, 0, { options: ['Off', 'On'], more: true }),
    p('output', 'Output', -12, 12, 0, { unit: 'dB', more: true }),
    // Cambia la latencia: no se automatiza.
    p('quality', 'Quality', 0, 3, 1, { options: ['1x', '2x', '4x', '8x'], static: true, more: true }),
  ],
  // Las eses (dsp/deesser.ts). El umbral compara los agudos con el total: vale igual para una voz floja y una gritada.
  deesser: [
    p('freq', 'Freq', 2000, 12000, 5500, { unit: 'Hz', curve: 'exp' }),
    p('cut', 'Max cut', 0, 18, 8, { unit: 'dB' }),
    p('threshold', 'Thresh', -30, 0, -12, { unit: 'dB' }),
    p('listen', 'Hear cut', 0, 1, 0, { options: ['Off', 'On'] }),
    p('band', 'Band', 0, 1, 0, { options: ['Esses', 'Whole voice'], more: true }),
    p('attack', 'Attack', 0.0002, 0.01, 0.001, { unit: 's', curve: 'exp', more: true }),
    p('release', 'Release', 0.01, 0.2, 0.04, { unit: 's', curve: 'exp', more: true }),
  ],
  // El volumen baja y vuelve a cada golpe (dsp/pump.ts). «Cantidad» se lee en lo que baja: 0,6 son −8 dB.
  pump: [
    p('amount', 'Cantidad', 0, 1, 0.6, { cuts: true }),
    p('length', 'Length', 0, 5, 3, { options: ['1/16', '1/8', '1/8.', '1/4', '1/2', '1 bar'] }),
    p('trigger', 'Trigger', 0, 2, 0, { options: ['Tempo', 'Notes', 'Audio'] }),
    p('highs', 'Agudos', 0, 1, 1),
    p('hold', 'Hold', 0, 0.5, 0.05, { more: true }),
    p('curve', 'Curve', -1, 1, 0, { more: true }),
    p('lead', 'Lead', 0, 0.02, 0.003, { unit: 's', more: true }),
    p('smooth', 'Smoothing', 0.0005, 0.08, 0.002, { unit: 's', curve: 'exp', more: true }),
    p('threshold', 'Thresh', -60, 0, -24, { unit: 'dB', more: true }),
    p('split', 'Split', 60, 400, 150, { unit: 'Hz', curve: 'exp', more: true }),
  ],
  // A la mitad, repetir, frenazo… (dsp/time-fx.ts). Las listas no se pueden ampliar: la automatización guarda de 0 a 1.
  timefx: [
    p('mode', 'Mode', 0, 7, 0, { options: ['Half', 'Two thirds', 'Quarter', 'Stutter', 'Tape stop', 'Spin up', 'Reverse', 'Gate'] }),
    p('chunk', 'Slice', 0, 7, 4, { options: ['1/64', '1/32T', '1/32', '1/16T', '1/16', '1/8T', '1/8', '1/4'] }),
    p('span', 'Span', 0, 5, 3, { options: ['1/8', '1/4', '1/2', '1 bar', '2 bars', '4 bars'] }),
    p('when', 'When', 0, 6, 0, { options: ['Always', 'End of 1 bar', 'End of 2 bars', 'End of 4 bars', 'End of 8 bars', 'End of 16 bars', 'By hand'] }),
    p('fire', 'Fire', 0, 1, 0, { options: ['Off', 'On'], more: true }),
    p('open', 'Open', 0.1, 0.9, 0.5, { more: true }),
    p('brake', 'Brake', 0.5, 3, 1, { more: true }),
    p('lowKeep', 'Keep lows', 20, 300, 20, { unit: 'Hz', curve: 'exp', more: true }),
    p('smooth', 'Smoothing', 0.001, 0.08, 0.012, { unit: 's', curve: 'exp', more: true }),
  ],
  reverb: [
    p('size', 'Size', 0, 1, 0.6),
    p('damp', 'Damp', 0, 1, 0.4),
    p('width', 'Anchura', 0, 1, 1),
    p('predelay', 'PreDelay', 0, 0.2, 0.02, { unit: 's' }),
    // En «Suma», lo que está solo en los lados desaparece (DSP-19).
    p('stereoIn', 'Stereo in', 0, 1, 0, { options: ['Sum', 'Stereo'], more: true, fresh: 1 }),
  ],
  // Reverb por convolución: la IR es sintética y se regenera al cambiar
  // size/decay/damp (predelay y width no la tocan).
  convolver: [
    p('size', 'Size', 0.05, 1, 0.6, { static: true }),
    p('decay', 'Decay', 0.2, 8, 1.8, { unit: 's', curve: 'exp', static: true }),
    p('damp', 'Damp', 0, 1, 0.45, { static: true }),
    p('predelay', 'PreDelay', 0, 0.25, 0.02, { unit: 's' }),
    p('width', 'Anchura', 0, 1, 1),
  ],
  vinyl: [
    p('crackle', 'Crackle', 0, 1, 0.35),
    p('noise', 'Noise', 0, 1, 0.3),
    p('wow', 'Wow', 0, 1, 0.3),
    p('flutter', 'Flutter', 0, 1, 0.25),
    p('tone', 'Tone', 1000, 18000, 8000, { unit: 'Hz', curve: 'exp' }),
  ],
  delay: [
    p('time', 'Time', 0, 7, 4, {
      options: ['1/32', '1/16', '1/16.', '1/8', '1/8.', '1/4', '1/4.', '1/2'],
    }),
    p('feedback', 'Feedback', 0, 0.95, 0.4),
    p('pingpong', 'PingPong', 0, 1, 1, { options: ['Off', 'On'] }),
    p('filter', 'Filter', 200, 12000, 3500, { unit: 'Hz', curve: 'exp' }),
    // Baja mientras suena lo que entra y sale en los huecos: el eco no tapa la letra (DSP-18).
    p('duck', 'Duck', 0, 24, 0, { unit: 'dB', more: true }),
    p('duckRelease', 'Duck release', 0.05, 0.8, 0.25, { unit: 's', curve: 'exp', more: true }),
    // No son más opciones de `time`: con otra lista, una curva ya dibujada caería en otra división.
    p('triplet', 'Feel', 0, 1, 0, { options: ['Straight', 'Triplet'], more: true }),
    p('unit', 'Time in', 0, 1, 0, { options: ['Bar', 'ms'], more: true }),
    p('ms', 'Milliseconds', 1, 1000, 250, { unit: 'ms', curve: 'exp', more: true }),
    p('lowCut', 'Drop lows', 20, 1000, 20, { unit: 'Hz', curve: 'exp', off: 'min', more: true }),
    p('stereoIn', 'Stereo in', 0, 1, 0, { options: ['Sum', 'Stereo'], more: true, fresh: 1 }),
  ],
  chorus: [
    p('rate', 'Rate', 0.05, 8, 0.8, { unit: 'Hz', curve: 'exp' }),
    p('depth', 'Depth', 0, 1, 0.5),
    p('voices', 'Voices', 2, 6, 3),
    p('stereoIn', 'Stereo in', 0, 1, 0, { options: ['Sum', 'Stereo'], more: true, fresh: 1 }),
  ],
  flanger: [
    p('rate', 'Rate', 0.05, 8, 0.3, { unit: 'Hz', curve: 'exp' }),
    p('depth', 'Depth', 0, 1, 0.6),
    p('feedback', 'Feedback', 0, 0.9, 0.5),
  ],
  phaser: [
    p('rate', 'Rate', 0.05, 8, 0.4, { unit: 'Hz', curve: 'exp' }),
    p('depth', 'Depth', 0, 1, 0.7),
    p('stages', 'Stages', 2, 8, 4),
    p('feedback', 'Feedback', 0, 0.9, 0.3),
  ],
  distortion: [
    p('drive', 'Drive', 0, 1, 0.4),
    p('tone', 'Tone', 500, 12000, 4000, { unit: 'Hz', curve: 'exp' }),
    p('mode', 'Mode', 0, 2, 0, { options: ['Soft', 'Hard', 'Fold'] }),
    p('output', 'Output', 0, 2, 1),
    // Con Drive a 0, Suave subía 6,2 dB y Dura bajaba 12: ganaba el que más fuerte suena (DSP-17).
    p('match', 'Match', 0, 1, 0, { options: ['Off', 'On'], more: true, fresh: 1 }),
    // A 1x, la saturación inventa notas (alias). Cambia la latencia: no se automatiza.
    p('quality', 'Quality', 0, 2, 0, { options: ['1x', '2x', '4x'], static: true, more: true, fresh: 2 }),
  ],
  bitcrush: [
    p('bits', 'Bits', 2, 16, 8),
    p('downsample', 'Downsmp', 1, 40, 4),
  ],
  autofilter: [
    p('type', 'Type', 0, 2, 0, { options: ['LP', 'HP', 'BP'] }),
    p('cutoff', 'Cutoff', 40, 18000, 1200, { unit: 'Hz', curve: 'exp' }),
    p('resonance', 'Reso', 0, 1, 0.4),
    p('lfoRate', 'LFO Rate', 0.05, 16, 2, { unit: 'Hz', curve: 'exp' }),
    p('lfoAmount', 'LFO Amt', 0, 1, 0),
    p('envAmount', 'Env Amt', 0, 1, 0),
  ],
  gate: [
    p('threshold', 'Thresh', -70, 0, -40, { unit: 'dB' }),
    p('attack', 'Attack', 0.0005, 0.05, 0.002, { unit: 's', curve: 'exp' }),
    p('release', 'Release', 0.01, 1, 0.1, { unit: 's', curve: 'exp' }),
  ],
  stereo: [
    p('width', 'Anchura', 0, 2, 1),
    p('gain', 'Gain', 0, 2, 1),
    p('monoBelow', 'MonoBelow', 0, 500, 110, { unit: 'Hz' }),
  ],
  analyzer: [],
  // Afinación en tiempo real (dsp/autotune.ts, contrato en docs/AUTOTUNE.md
  // §2.3): detector de tono + corrector TD-PSOLA que conserva las formantes.
  // `speed` 0 ms es el salto duro del trap; 40-80 ms, natural. Los cuatro
  // primeros son los de la v3.19, con el mismo id, defecto y significado.
  autotune: [
    p('root', 'Tónica', 0, 11, 9, { options: [...KEY_ROOT_NAMES] }),
    p('scale', 'Escala', 0, AUTOTUNE_SCALES.length - 1, 2, { options: [...AUTOTUNE_SCALES] }),
    p('speed', 'Velocidad', 0, 400, 0, { unit: 'ms' }),
    p('amount', 'Cantidad', 0, 1, 1),
    p('humanize', 'Naturalidad', 0, 1, 0),
    p('flex', 'Flex', 0, 1, 0),
    p('vibrato', 'Vibrato natural', 0, 1, 1),
    p('vibDepth', 'Vibrato añadido', 0, 100, 0, { unit: 'cents' }),
    p('vibRate', 'Velocidad vibrato', 3, 8, 5.5, { unit: 'Hz' }),
    p('transpose', 'Transponer', -24, 24, 0, { unit: 'st' }),
    p('formant', 'Formante', -12, 12, 0, { unit: 'st' }),
    p('preserve', 'Conservar formantes', 0, 1, 1, { options: ['No', 'Sí'] }),
    // Bit k = clase de altura RELATIVA A LA TÓNICA k activa; 0 = usa la escala.
    p('noteMask', 'Notas', 0, 4095, 0, { static: true }),
    // Aguda 110-1100 Hz · Media 60-800 (la de fábrica: baja hasta el rap grave)
    // · Grave 55-500 · Instrumento 50-1500. Cambiar el rango cambia la
    // latencia del efecto: no se automatiza.
    p('range', 'Voz', 0, 3, 1, { options: ['Aguda', 'Media', 'Grave', 'Instrumento'], static: true }),
    p('tracking', 'Detección', 0, 1, 0.5),
    p('midi', 'Modo MIDI', 0, 1, 0, { options: ['No', 'Sí'] }),
    // Para qué sirve cada modo (crítico, ronda 3). DIRECTO (1, el de fábrica):
    // para cantar y afinar; desplazador de dos cabezas, 4-6 ms, el que menos
    // daña la voz grave real al corregir. EN DIRECTO TRANSPONER ARRASTRA LAS
    // FORMANTES (+5 st de `transpose` las sube +5 st: ardilla u ogro) y
    // `formant`/`preserve` no hacen nada. FORMANTES (0): para transponer y
    // mover formantes; TD-PSOLA, exacto en eso, latencia ≈ 1 periodo del tono
    // más grave del rango (17,3 ms en voz Media), así que no es para el
    // monitor. La opción 0 se llamaba «Calidad» (mismo valor; solo cambia la
    // etiqueta). La UI avisa con `autotuneWarnings` (model/autotune-presets.ts).
    // Directo es el defecto: es como sonaba un .orbit de la v3.19 y lo que
    // pide el monitor en vivo. Cambia la latencia del efecto: no se automatiza.
    p('mode', 'Modo', 0, 1, 1, { options: ['Formantes', 'Directo'], static: true }),
  ],
  // Los plugins JS declaran sus perillas en su propio archivo; la UI las lee
  // del registro de plugins, no de aquí.
  plugin: [],
};

export const EFFECT_LABELS: Record<EffectKind, string> = {
  eq: 'Orbit EQ',
  compressor: 'Orbit Comp',
  limiter: 'Orbit Limiter',
  clipper: 'Orbit Clip',
  deesser: 'Orbit De-esser',
  pump: 'Orbit Bombeo',
  timefx: 'Orbit Tiempo',
  reverb: 'Orbit Reverb',
  convolver: 'Orbit Convolver',
  vinyl: 'Orbit Vinyl',
  delay: 'Orbit Delay',
  chorus: 'Orbit Chorus',
  flanger: 'Orbit Flanger',
  phaser: 'Orbit Phaser',
  distortion: 'Orbit Drive',
  bitcrush: 'Orbit Crush',
  autofilter: 'Orbit Filter',
  gate: 'Orbit Gate',
  stereo: 'Orbit Stereo',
  analyzer: tr('Orbit Analizador', 'Orbit Scope'),
  autotune: 'Orbit Tune',
  plugin: 'Plugin JS',
};

/*
 * Efectos de una versión más nueva.
 *
 * El `kind` de un efecto o de un canal viene de fuera —un archivo, una sala— y
 * puede ser de una Orbit más nueva que esta. El modelo lo guarda tal cual y el motor deja
 * pasar el audio. Quien lo tiene que pintar o nombrar pregunta aquí y no a las
 * tablas: `EFFECT_PARAMS[kind]` de uno desconocido es `undefined`, y leerle
 * `.length` dejaba la app en blanco.
 */

/** ¿Esta versión sabe qué es ese efecto? */
export function isKnownEffect(kind: string): kind is EffectKind {
  return Object.hasOwn(EFFECT_PARAMS, kind);
}

/** Los parámetros de un efecto que ya está en el proyecto; ninguno si no se conoce. */
export function effectSpecs(kind: string): readonly ParamSpec[] {
  return isKnownEffect(kind) ? EFFECT_PARAMS[kind] : [];
}

/** El nombre en pantalla de un efecto que ya está en el proyecto. */
export function effectLabel(kind: string): string {
  return isKnownEffect(kind) ? EFFECT_LABELS[kind] : tr('Efecto de una versión más nueva', 'Effect from a newer version');
}

export const INSTRUMENT_LABELS: Record<InstrumentKind, string> = {
  sub808: 'Orbit Sub',
  synth: 'Orbit Synth',
  supersaw: 'Orbit Saw',
  fm: 'Orbit FM',
  drums: 'Orbit Drums',
  sampler: 'Orbit Sampler',
  nova: 'Orbit Nova',
  prisma: 'Orbit Prisma',
  vox: 'Orbit Vox',
  slicer: 'Orbit Slicer',
};

/** ¿Esta versión sabe qué es ese instrumento? */
export function isKnownInstrument(kind: string): kind is InstrumentKind {
  return Object.hasOwn(INSTRUMENT_PARAMS, kind);
}

/** Los parámetros del instrumento de un canal que ya está en el proyecto; ninguno si no se conoce. */
export function instrumentSpecs(kind: string): readonly ParamSpec[] {
  return isKnownInstrument(kind) ? INSTRUMENT_PARAMS[kind] : [];
}

/** El nombre en pantalla del instrumento de un canal que ya está en el proyecto. */
export function instrumentLabel(kind: string): string {
  return isKnownInstrument(kind) ? INSTRUMENT_LABELS[kind] : tr('Instrumento de una versión más nueva', 'Instrument from a newer version');
}

/** Params por defecto de un instrumento. */
// `?? []` en los dos: un proyecto de una versión más nueva puede traer un
// instrumento o un efecto que esta no conoce.
export function defaultInstrumentParams(kind: InstrumentKind): Record<string, number> {
  const out: Record<string, number> = {};
  for (const spec of INSTRUMENT_PARAMS[kind] ?? []) out[spec.key] = spec.default;
  return out;
}

/** Params por defecto de un efecto. */
export function defaultEffectParams(kind: EffectKind): Record<string, number> {
  const out: Record<string, number> = {};
  for (const spec of EFFECT_PARAMS[kind] ?? []) out[spec.key] = spec.default;
  return out;
}

/**
 * Con qué NACE un efecto puesto a mano o por Claude en esa cadena. En la de entrada quien canta se oye por ella: lo que
 * se puede hacer sin retraso, se hace sin retraso.
 */
export function freshEffectParams(kind: EffectKind, chain: 'insert' | 'input' | 'channel' = 'insert'): Record<string, number> {
  const out = defaultEffectParams(kind);
  for (const spec of EFFECT_PARAMS[kind]) if (spec.fresh !== undefined) out[spec.key] = spec.fresh;
  if ((kind === 'clipper' || kind === 'distortion') && chain === 'input') out['quality'] = 0;
  return out;
}

/**
 * Un valor guardado, como lo oye el motor. Lo que no es un número, de un archivo roto o tocado a mano, vale lo de
 * fábrica; en un selector, la opción más cercana (un mando MIDI deja valores de en medio).
 *
 * El rango de una perilla NO se impone: es hasta dónde llega el dedo, no lo que el efecto aguanta. El compositor pone
 * ecualizadores con la banda media a 14 kHz, fuera de los 8 de la perilla, y tienen que seguir sonando igual.
 */
export function soundParam(spec: ParamSpec, value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return spec.default;
  return spec.options ? Math.round(Math.min(spec.max, Math.max(spec.min, value))) : value;
}

/**
 * Con qué parámetros suena un efecto: los guardados (ver `soundParam`) y, donde falte uno, el de fábrica. A un proyecto
 * viejo le faltan los que se añadieron después, y ese hueco tiene que valer lo mismo para el motor, la interfaz y un LFO.
 */
export function completeEffectParams(kind: EffectKind, params: Readonly<Record<string, number>>): Record<string, number> {
  const out = { ...defaultEffectParams(kind), ...params };
  for (const spec of effectSpecs(kind)) out[spec.key] = soundParam(spec, out[spec.key]);
  return out;
}

/** Lo mismo para un instrumento. No vale para un canal con plugin: sus valores de fábrica los pone el plugin. */
export function completeInstrumentParams(kind: InstrumentKind, params: Readonly<Record<string, number>>): Record<string, number> {
  const out = { ...defaultInstrumentParams(kind), ...params };
  for (const spec of instrumentSpecs(kind)) out[spec.key] = soundParam(spec, out[spec.key]);
  return out;
}

/**
 * Busca el spec de un parámetro concreto.
 *
 * Acepta `undefined` a propósito: el `kind` de un instrumento/efecto viene del
 * archivo y el validador todavía no lo cierra a la unión, así que un `.orbit`
 * con un kind desconocido llegaba aquí con `INSTRUMENT_PARAMS[kind]` =
 * undefined y reventaba con un TypeError en toda la UI de perillas. Sin spec la
 * respuesta correcta es «no hay parámetro», no una excepción.
 */
export function findParamSpec(
  specs: readonly ParamSpec[] | undefined,
  key: string,
): ParamSpec | undefined {
  return specs?.find((s) => s.key === key);
}

/** Desnormaliza 0..1 → rango real del spec (respetando curva exp). */
export function denormalizeParam(spec: ParamSpec, norm: number): number {
  const t = Math.min(1, Math.max(0, norm));
  if (spec.curve === 'exp' && spec.min > 0) {
    return spec.min * Math.pow(spec.max / spec.min, t);
  }
  return spec.min + (spec.max - spec.min) * t;
}

/** Normaliza un valor real → 0..1 según el spec. */
export function normalizeParam(spec: ParamSpec, value: number): number {
  const v = Math.min(spec.max, Math.max(spec.min, value));
  if (spec.curve === 'exp' && spec.min > 0) {
    return Math.log(v / spec.min) / Math.log(spec.max / spec.min);
  }
  return (v - spec.min) / (spec.max - spec.min);
}
