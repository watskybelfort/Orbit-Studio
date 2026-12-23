/**
 * Buscar ordena por lo que se escribió (MEN-08): Intro elige la primera fila,
 * así que cada búsqueda de aquí dice cuál tiene que ser. Con los efectos y los
 * comandos de verdad, y en los dos idiomas, que es donde se rompe: «auto» daba
 * el filtro porque por dentro se llama «autofilter».
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Locale } from '@orbit/core';
import { fuzzyScore, inGroups, matchScore, ranked } from '../src/kit/rank';
import type { PluginInfo } from '../src/state/plugins';
// Media aplicación: compilarla aquí no cuenta para el límite de ninguna prueba.
import '../src/palette/default-commands';

/** Los módulos fijan su texto al cargarse, así que se cargan otra vez por idioma. */
async function inLocale(locale: Locale) {
  vi.resetModules();
  vi.stubGlobal('localStorage', { getItem: () => locale });
  const { effectMenu } = await import('../src/editors/mixer/effect-groups');
  const { registerDefaultCommands } = await import('../src/palette/default-commands');
  const { getPaletteCommands } = await import('../src/palette/registry');
  const { searchCommands } = await import('../src/palette/search');
  // Sin el puente de Electron: la paleta de un navegador, sin los sonidos.
  vi.stubGlobal('window', {});
  registerDefaultCommands();
  const commands = getPaletteCommands();
  return {
    effects: (query: string, opts: { voice?: boolean; plugins?: PluginInfo[] } = {}) =>
      effectMenu({ query, ...opts }).flatMap((g) => g.rows.map((r) => r.item.id)),
    palette: (query: string) => searchCommands(commands, query).map((c) => c.id),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('qué pesa más', () => {
  const score = (name: string, query: string, words = '', group = ''): number => matchScore({ name, words, group }, query) ?? -1;

  it('empezar por lo escrito > otra palabra > dentro > sus palabras > su grupo > nada', () => {
    const steps = [
      score('Filtro', 'fil'),
      score('Orbit Filtro', 'fil'),
      score('Perfil', 'fil'),
      score('Eco', 'fil', 'filtrar'),
      score('Eco', 'fil', '', 'Filtros'),
      score('Eco', 'fil'),
    ];
    expect(steps).toEqual([...steps].sort((a, b) => b - a));
    expect(new Set(steps).size).toBe(steps.length);
    expect(steps.at(-1)).toBe(-1);
  });

  it('un nombre muy largo no baja de escalón', () => {
    expect(score(`Filtro ${'y más '.repeat(60)}`, 'fil')).toBeGreaterThan(score('Orbit Filtro', 'fil'));
  });

  it('con una o dos letras, dentro de una palabra es casualidad', () => {
    expect(score('Flanger', 'an')).toBe(-1);
    expect(score('Flanger', 'ang')).toBeGreaterThan(0);
  });

  it('con una letra, solo el nombre: entre las demás palabras hay de todas', () => {
    expect(score('Comp', 'c')).toBeGreaterThan(0);
    expect(score('Vinyl', 'c', 'crackle', 'Color')).toBe(-1);
    expect(score('Vinyl', 'cr', 'crackle', 'Color')).toBeGreaterThan(0);
  });

  it('las comillas separan palabras', () => {
    expect(score('Cargar «808 Long»', '808')).toBeGreaterThan(score('Cargar x808', '808'));
  });

  it('las palabras, en cualquier orden y repartidas; si falta una, no casa', () => {
    expect(score('Orbit Reverb', 'reverb orbit')).toBeGreaterThan(0);
    expect(score('Exportar…', 'exportar stems', 'wav mp3 stems')).toBeGreaterThan(0);
    expect(score('Exportar…', 'exportar nada', 'wav mp3 stems')).toBe(-1);
  });

  it('las iniciales ganan a mitad de frase y pierden contra quien empieza así', () => {
    expect(score('Abrir el Piano Roll', 'pr')).toBeGreaterThan(score('Guardar proyecto', 'pr'));
    expect(score('Metrónomo', 'me')).toBeGreaterThan(score('Modo enfoque', 'me'));
    expect(score('Guardar proyecto como…', 'gc')).toBeGreaterThan(0);
  });

  it('por letras sueltas solo si están todas y en orden', () => {
    expect(fuzzyScore('reverb', 'rvb')).not.toBeNull();
    expect(fuzzyScore('reverb', 'bvr')).toBeNull();
  });
});

describe('ordenar y agrupar', () => {
  it('a igualdad, como venían', () => {
    expect(ranked(['b', 'x', 'a', 'c'], (t) => (t === 'x' ? null : t === 'c' ? 2 : 1))).toEqual(['c', 'b', 'a']);
  });

  it('el grupo del mejor va arriba y los puestos siguen lo que se ve', () => {
    const groups = inGroups(['v1', 'a1', 'v2', 'a2'], (t) => t[0]!);
    expect(groups.map((g) => g.group)).toEqual(['v', 'a']);
    expect(groups.flatMap((g) => g.rows.map((r) => r.item))).toEqual(['v1', 'v2', 'a1', 'a2']);
    expect(groups.flatMap((g) => g.rows.map((r) => r.at))).toEqual([0, 1, 2, 3]);
  });
});

/** Lo que se escribe → el efecto que mete Intro. */
const EFFECTS: Record<Locale, Record<string, string>> = {
  es: {
    auto: 'autotune', tune: 'autotune', afinar: 'autotune', voz: 'autotune',
    filt: 'autofilter', filtro: 'autofilter', eq: 'eq', ecualizador: 'eq', graves: 'eq',
    an: 'analyzer', medir: 'analyzer', espectro: 'analyzer',
    c: 'compressor', comp: 'compressor', compresor: 'compressor', dinamica: 'compressor',
    lim: 'limiter', master: 'limiter', clip: 'clipper', recortar: 'clipper', eses: 'deesser', sibilancia: 'deesser', bombeo: 'pump', agacharse: 'pump', gross: 'timefx', frenazo: 'timefx', 'al reves': 'timefx', gate: 'gate', puerta: 'gate', ruido: 'gate',
    rev: 'reverb', sala: 'reverb', hall: 'reverb', conv: 'convolver', impulso: 'convolver',
    del: 'delay', eco: 'delay', st: 'stereo', ancho: 'stereo',
    ch: 'chorus', coro: 'chorus', fl: 'flanger', ph: 'phaser',
    dr: 'distortion', dist: 'distortion', saturar: 'distortion', crush: 'bitcrush', lofi: 'bitcrush', vinilo: 'vinyl', polvo: 'vinyl',
    rvb: 'reverb', cmp: 'compressor', dly: 'delay',
    autotune: 'autotune', melodyne: 'autotune', sidechain: 'compressor', 'side-chain': 'compressor', 'lo-fi': 'bitcrush', cinta: 'distortion', techo: 'limiter',
  },
  en: {
    auto: 'autotune', tune: 'autotune', pitch: 'autotune', vocal: 'autotune',
    filt: 'autofilter', sweep: 'autofilter', eq: 'eq', bass: 'eq',
    sc: 'analyzer', meter: 'analyzer', spectrum: 'analyzer',
    c: 'compressor', comp: 'compressor', dyn: 'compressor', lim: 'limiter', clip: 'clipper', esses: 'deesser', kickstart: 'pump', halftime: 'timefx', 'tape stop': 'timefx', loud: 'limiter', noise: 'gate',
    rev: 'reverb', room: 'reverb', conv: 'convolver', echo: 'delay', wide: 'stereo',
    dist: 'distortion', sat: 'distortion', dust: 'vinyl',
    hall: 'reverb', sidechain: 'compressor', lofi: 'bitcrush', tape: 'distortion', lowpass: 'autofilter', ceiling: 'limiter',
  },
};

/** Lo que se escribe → el comando que ejecuta Intro en Ctrl+K. */
const COMMANDS: Record<Locale, Record<string, string>> = {
  es: {
    piano: 'ver.pianoRoll', cr: 'ver.channelRack', ch: 'ver.channelRack', pl: 'ver.playlist',
    mix: 'ver.mixer', eq: 'ver.mixer', filt: 'ver.mixer', reverb: 'ver.mixer',
    comp: 'ver.composer', an: 'ver.scope', auto: 'ver.automation', stem: 'ver.stems', enr: 'ver.graph', hist: 'ver.history',
    aju: 'ver.settings', lfo: 'ver.lfo', nova: 'ver.nova', 'abrir mixer': 'ver.mixer', nav: 'ver.browser',
    guardar: 'archivo.guardar', 'exportar stems': 'ver.export', 'nuevo beat': 'archivo.nuevo-beat', opciones: 'ver.settings',
    repr: 'transporte.play', metro: 'transporte.metronomo', atajos: 'ayuda.atajos',
  },
  en: {
    piano: 'ver.pianoRoll', cr: 'ver.channelRack', playl: 'ver.playlist', mix: 'ver.mixer', eq: 'ver.mixer', filt: 'ver.mixer',
    beat: 'ver.composer', auto: 'ver.automation', stem: 'ver.stems', rout: 'ver.graph', hist: 'ver.history', sett: 'ver.settings',
    save: 'archivo.guardar', 'export stems': 'ver.export', metro: 'transporte.metronomo', 'open mixer': 'ver.mixer', op: 'archivo.abrir',
  },
};

describe.each(['es', 'en'] as const)('lo que mete Intro (%s)', (locale) => {
  let app: Awaited<ReturnType<typeof inLocale>>;
  beforeEach(async () => {
    app ??= await inLocale(locale);
  }, 60_000);

  it('en el «+» de efectos', () => {
    const typed = Object.keys(EFFECTS[locale]);
    expect(Object.fromEntries(typed.map((q) => [q, app.effects(q)[0]]))).toEqual(EFFECTS[locale]);
  });

  it('en la paleta', () => {
    const typed = Object.keys(COMMANDS[locale]);
    expect(Object.fromEntries(typed.map((q) => [q, app.palette(q)[0]]))).toEqual(COMMANDS[locale]);
  });

  it('en una pista de voz sale lo mismo: «Para la voz» no adelanta a nadie', () => {
    for (const [typed, effect] of Object.entries(EFFECTS[locale])) expect(app.effects(typed, { voice: true })[0], typed).toBe(effect);
  });

  it('los plugins propios compiten: el que se llama así va por delante del que solo se busca así', () => {
    const plugin = (id: string, name: string): PluginInfo => ({ id, name, params: [], effect: true, instrument: false, view: null });
    const plugins = [plugin('bobina', 'Vinilo Dust'), plugin('auto-pan', 'Auto Pan')];
    expect(app.effects('dust', { plugins })[0]).toBe('plugin:bobina');
    // A igualdad, el de Orbit.
    expect(app.effects('auto', { plugins }).slice(0, 2)).toEqual(['autotune', 'plugin:auto-pan']);
    // Y por el nombre de su archivo.
    expect(app.effects('bobina', { plugins })).toEqual(['plugin:bobina']);
  });

  it('se lee en el orden de la búsqueda, sin familias por medio', () => {
    expect(app.effects('c')).toEqual(['compressor', 'clipper', 'bitcrush', 'chorus', 'convolver']);
  });

  it('sin nada escrito, el menú de siempre; con algo que no existe, nada', () => {
    expect(app.effects('')[0]).toBe('compressor');
    expect(app.effects('', { voice: true })[0]).toBe('autotune');
    expect(app.effects('nada-que-ver')).toEqual([]);
  });
});
