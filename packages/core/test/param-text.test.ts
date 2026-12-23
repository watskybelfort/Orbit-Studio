/** Cómo se lee un parámetro: nombre en los dos idiomas y valor en sus unidades. */
import { afterEach, describe, expect, it } from 'vitest';
import {
  describeCommand,
  EFFECT_PARAMS,
  findParamSpec,
  formatParamValue,
  INSTRUMENT_PARAMS,
  paramKeyLabel,
  paramLabel,
  paramNeutral,
  paramOptionLabel,
  paramStep,
  paramShortLabel,
  paramTooltip,
  setLocale,
  type EffectKind,
  type InstrumentKind,
} from '../src';
import { PARAM_NAMES } from '../src/model/param-text';

const MINUS = '\u2212';
const NBSP = '\u00a0';
const fx = (kind: EffectKind, key: string) => findParamSpec(EFFECT_PARAMS[kind], key)!;
const inst = (kind: InstrumentKind, key: string) => findParamSpec(INSTRUMENT_PARAMS[kind], key)!;

afterEach(() => setLocale('es'));

describe('nombre de un parámetro', () => {
  it('en español, los del compresor y el ecualizador que pide la auditoría', () => {
    const names = (kind: EffectKind) => EFFECT_PARAMS[kind].map((s) => paramLabel(s.label));
    expect(names('compressor')).toEqual(['Umbral', 'Ratio', 'Ataque', 'Relajación', 'Codo', 'Compensar', 'El detector ignora por debajo de', 'Compensar solo']);
    expect(names('eq')).toEqual([
      'Corte grave', 'Graves', 'Frec. graves', 'Medios', 'Frec. medios', 'Q', 'Agudos', 'Frec. agudos', 'Corte agudo',
      'Medios 2', 'Frec. medios 2', 'Q 2', 'Medios 3', 'Frec. medios 3', 'Q 3', 'Pendiente del corte grave', 'Pendiente del corte agudo',
    ]);
    expect(names('reverb')).toEqual(['Tamaño', 'Amortiguación', 'Anchura', 'Pre-delay', 'Entrada']);
  });

  it('en inglés, los mismos: «Medios» ya no se queda en español', () => {
    setLocale('en');
    const names = (kind: EffectKind) => EFFECT_PARAMS[kind].map((s) => paramLabel(s.label));
    expect(names('compressor')).toEqual(['Threshold', 'Ratio', 'Attack', 'Release', 'Knee', 'Makeup', 'Detector low cut', 'Auto makeup']);
    expect(names('eq')).toEqual(['Low cut', 'Bass', 'Low freq', 'Mids', 'Mid freq', 'Q', 'Treble', 'High freq', 'High cut',
      'Mids 2', 'Mid 2 freq', 'Q 2', 'Mids 3', 'Mid 3 freq', 'Q 3', 'Low cut slope', 'High cut slope']);
  });

  it('ningún nombre de core se queda sin escribir en los dos idiomas', () => {
    // La tabla dice qué se traduce y qué se deja igual a propósito: un
    // parámetro nuevo que no esté en ella falla aquí, no en la pantalla.
    const missing: string[] = [];
    for (const table of [INSTRUMENT_PARAMS, EFFECT_PARAMS]) {
      for (const specs of Object.values(table)) {
        for (const s of specs) if (!PARAM_NAMES[s.label]) missing.push(s.label);
      }
    }
    expect([...new Set(missing)]).toEqual([]);
  });

  it('el nombre de siempre queda en el globo para quien lo busque así', () => {
    expect(paramTooltip('Thresh')).toBe('Umbral (Thresh)');
    expect(paramTooltip('Ratio')).toBeUndefined();
    setLocale('en');
    expect(paramTooltip('Thresh')).toBeUndefined();
  });

  it('debajo de una perilla ningún nombre pasa de doce letras: cortado con «…» no dice nada', () => {
    // Autotune va aparte: su panel los escribe en dos líneas. Un selector tiene
    // más ancho que una perilla.
    const long: string[] = [];
    for (const locale of ['es', 'en'] as const) {
      setLocale(locale);
      for (const table of [INSTRUMENT_PARAMS, EFFECT_PARAMS]) {
        for (const [kind, specs] of Object.entries(table)) {
          if (kind === 'autotune') continue;
          for (const s of specs) {
            const shown = paramShortLabel(s.label);
            if (!s.options && shown.length > 12) long.push(shown);
          }
        }
      }
    }
    expect(long).toEqual([]);
  });

  it('el corto no confunde dos perillas del mismo instrumento', () => {
    const twice: string[] = [];
    for (const locale of ['es', 'en'] as const) {
      setLocale(locale);
      for (const table of [INSTRUMENT_PARAMS, EFFECT_PARAMS]) {
        for (const [kind, specs] of Object.entries(table)) {
          const names = specs.map((s) => paramShortLabel(s.label));
          twice.push(...names.filter((n, i) => names.indexOf(n) !== i).map((n) => `${kind}: ${n}`));
        }
      }
    }
    expect(twice).toEqual([]);
  });

  it('un nombre que no conoce (un plugin de JS) sale tal cual', () => {
    expect(paramShortLabel('Sparkle')).toBe('Sparkle');
    expect(paramLabel('Sparkle')).toBe('Sparkle');
    expect(paramKeyLabel(EFFECT_PARAMS, 'sparkle')).toBe('sparkle');
  });

  it('dentro de cada tabla una clave se llama igual en todos: con ella basta para nombrarla', () => {
    const clash: string[] = [];
    for (const table of [INSTRUMENT_PARAMS, EFFECT_PARAMS]) {
      for (const specs of Object.values(table)) {
        for (const s of specs) if (paramKeyLabel(table, s.key) !== paramLabel(s.label)) clash.push(`${s.key}: ${s.label}`);
      }
    }
    expect(clash).toEqual([]);
  });

  it('el historial no enseña la clave', () => {
    const label = (cmd: Parameters<typeof describeCommand>[0]) => describeCommand(cmd);
    const at = { trackIndex: 1, slotIndex: 0, value: 0.5 };
    expect(label({ type: 'setChannelParam', channelId: 'c', key: 'cutoff', value: 900 })).toBe('Canal: Corte');
    expect(label({ type: 'setEffectParam', ...at, key: 'threshold' })).toBe('Efecto: Umbral');
    expect(label({ type: 'setInputEffectParam', ...at, key: 'makeup' })).toBe('Efecto de entrada: Compensar');
    expect(label({ type: 'setChannelEffectParam', channelId: 'c', slotIndex: 0, key: 'size', value: 0 })).toBe('Efecto del canal: Tamaño');
    setLocale('en');
    expect(label({ type: 'setEffectParam', ...at, key: 'threshold' })).toBe('Effect: Threshold');
  });

  it('las opciones de un selector', () => {
    expect(paramOptionLabel('Square')).toBe('Cuadrada');
    expect(paramOptionLabel('1/8.')).toBe('1/8.');
    setLocale('en');
    expect(paramOptionLabel('Invertida')).toBe('Inverted');
    expect(paramOptionLabel('Square')).toBe('Square');
  });
});

describe('valor de un parámetro, en sus unidades', () => {
  it('con unidad', () => {
    expect(formatParamValue(fx('compressor', 'threshold'), -18)).toBe(`${MINUS}18,0${NBSP}dB`);
    expect(formatParamValue(fx('compressor', 'attack'), 0.01)).toBe(`10${NBSP}ms`);
    expect(formatParamValue(fx('eq', 'highFreq'), 6000)).toBe(`6,00${NBSP}kHz`);
    expect(formatParamValue(fx('autotune', 'speed'), 40)).toBe(`40${NBSP}ms`);
    expect(formatParamValue(fx('chorus', 'rate'), 0.8)).toBe(`0,80${NBSP}Hz`);
  });

  it('lo que va a los dos lados del cero enseña su signo', () => {
    expect(formatParamValue(fx('eq', 'midGain'), 3)).toBe(`+3,0${NBSP}dB`);
    expect(formatParamValue(fx('compressor', 'knee'), 6)).toBe(`6,0${NBSP}dB`);
    expect(formatParamValue(inst('prisma', 'filterEnv'), 0.5)).toBe(`+50${NBSP}%`);
  });

  it('una cantidad 0..1 es un porcentaje, y una anchura de 0 a 2, también', () => {
    expect(formatParamValue(fx('reverb', 'size'), 0.6)).toBe(`60${NBSP}%`);
    expect(formatParamValue(fx('stereo', 'width'), 1)).toBe(`100${NBSP}%`);
  });

  it('una ganancia lineal se lee en decibelios, como el fader', () => {
    expect(formatParamValue(fx('distortion', 'output'), 1)).toBe(`0,0${NBSP}dB`);
    expect(formatParamValue(inst('sampler', 'gain'), 2)).toBe(`+6,0${NBSP}dB`);
  });

  it('la proporción del compresor y la del FM no son lo mismo', () => {
    expect(formatParamValue(fx('compressor', 'ratio'), 4)).toBe('4:1');
    expect(formatParamValue(inst('fm', 'ratio'), 2)).toBe('×2,00');
  });

  it('lo que se cuenta va entero, y si un proyecto viejo guardó medio, se dice', () => {
    expect(formatParamValue(inst('synth', 'octave'), 1)).toBe('+1');
    expect(formatParamValue(inst('synth', 'octave'), 0.7)).toBe('+0,7');
    expect(formatParamValue(fx('chorus', 'voices'), 3)).toBe('3');
  });

  it('un selector dice su opción', () => {
    expect(formatParamValue(fx('delay', 'time'), 4)).toBe('1/8.');
    expect(formatParamValue(inst('sampler', 'polarity'), 1)).toBe('Invertida');
  });

  it('paramStep: de uno en uno lo que se cuenta; lo demás, continuo', () => {
    expect(paramStep(inst('synth', 'octave'))).toBe(1);
    expect(paramStep(fx('phaser', 'stages'))).toBe(1);
    expect(paramStep(fx('compressor', 'threshold'))).toBeUndefined();
  });

  it('paramNeutral: donde el parámetro no hace nada, si existe', () => {
    expect(paramNeutral(fx('eq', 'midGain'))).toBe(0);
    expect(paramNeutral(inst('synth', 'octave'))).toBe(0);
    // Ganancias y anchura: 1 es 0 dB y 100 %.
    expect(paramNeutral(fx('distortion', 'output'))).toBe(1);
    expect(paramNeutral(fx('stereo', 'width'))).toBe(1);
    // Van de 0 a 2, pero son segundos; o tiene opciones; o empieza en su mínimo.
    expect(paramNeutral(inst('sampler', 'fadeIn'))).toBeUndefined();
    expect(paramNeutral(fx('distortion', 'mode'))).toBeUndefined();
    expect(paramNeutral(fx('compressor', 'threshold'))).toBeUndefined();
  });
});
