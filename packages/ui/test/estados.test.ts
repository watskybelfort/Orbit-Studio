/**
 * Un color, un significado (DIS-24): verde, encendido o sonando; ámbar, en solo o
 * aviso; rojo, grabar o borrar; y el acento, lo elegido y lo que se pulsa.
 *
 * La auditoría contó tres colores de «encendido»: el piloto de un efecto era azul, el
 * del Rack verde y el de la Playlist otro verde. Aquí se mira lo que se pinta, pieza a
 * pieza, y que «Clásico» siga con los suyos.
 */
import { describe, expect, it } from 'vitest';
import { THEMES, colorOf, contrast, inkContrast, over, paint, styleOf, token, type Path, type Rgba } from './painted';

const WINDOW: Path = ['.workspace', 'section.iw.popup', '.iw-body'];
const solid = (c: Rgba) => c.map((v) => Math.round(v * 100) / 100);

const LIT: [string, Path][] = [
  ['un interruptor de Ajustes', [...WINDOW, '.set-row', '.set-toggle.on']],
  ['el piloto de un canal', [...WINDOW, '.rack', '.rack-row', 'button.rack-led.on', 'button.rack-led.on::before']],
  ['el piloto de un LFO', [...WINDOW, '.lfo-row', 'button.lfo-led.on', 'button.lfo-led.on::before']],
  ['el piloto MIDI', [...WINDOW, '.set-row', 'span.midi-led.on']],
  ['el piloto de un efecto', [...WINDOW, '.fxc', 'button.fxc-led[aria-checked=true]', 'span.fxc-dot']],
  ['el sonido que suena en el Navegador', ['.sidebar', '.browser-entry.playing', 'span.browser-entry-dot']],
  ['el nivel del micro en la barra', ['.toolbar', 'button.tbtn.mon', 'span.mon-level']],
  ['el nivel del micro en Ajustes', [...WINDOW, '.in-meter', 'span.in-meter-fill']],
];

describe.each(THEMES)('tema %s', (theme) => {
  it('los medidores son del mismo verde, ámbar y rojo que el resto', () => {
    expect(token(theme, '--meter')).toEqual(token(theme, '--on'));
    expect(token(theme, '--meter-hot')).toEqual(token(theme, '--warn'));
    expect(token(theme, '--meter-clip')).toEqual(token(theme, '--rec'));
  });

  // El hijo que dibuja un interruptor o un efecto no se elige con el selector del padre
  // en una sola pieza: se mira el valor que gana.
  it.each(LIT)('%s, encendido, es verde', (_, path) => {
    expect(solid(paint(theme, path).fill)).toEqual(solid(token(theme, '--on')));
  });

  it.each(LIT.filter(([what]) => what.startsWith('el piloto')))('%s, encendido, se recorta de su fila', (_, path) => {
    const edge = colorOf(theme, path, 'border-color');
    for (const under of ['--window', '--cell']) expect(contrast(edge, token(theme, under))).toBeGreaterThanOrEqual(3);
  });

  it.each([
    ['Exportar', [...WINDOW, '.exp-seg', 'button.exp-seg-btn.selected']],
    ['el canal', [...WINDOW, '.chan-tabs', 'button.chan-tabbtn.active']],
    ['Autotune', [...WINDOW, '.at-views', 'button.at-view.is-on']],
    ['Ajustes', [...WINDOW, '.settings-nav', 'button[aria-pressed=true]']],
  ] as [string, Path][])('el elegido de un segmentado va en el pulgar, y se lee: %s', (_, path) => {
    expect(solid(paint(theme, path).fill)).toEqual(solid(token(theme, '--raised')));
    expect(inkContrast(theme, path)).toBeGreaterThanOrEqual(4.5);
  });

  it('el micro que satura se pone rojo', () => {
    expect(solid(paint(theme, [...WINDOW, '.in-meter', 'span.in-meter-fill.hot']).fill)).toEqual(solid(token(theme, '--rec')));
    expect(solid(paint(theme, ['.toolbar', 'button.tbtn.mon.hot', 'span.mon-level']).fill)).toEqual(solid(token(theme, '--rec')));
  });

  it.each([
    ['del Mixer', [...WINDOW, '.strip', '.strip-ms', 'button.strip-btn.on-solo'], [...WINDOW, '.strip', '.strip-ms', 'button.strip-btn.on-mute']],
    ['de un canal', [...WINDOW, '.chan-group', 'button.chan-toggle.solo.on'], [...WINDOW, '.chan-group', 'button.chan-toggle.mute.on']],
    ['de una carpeta', [...WINDOW, '.rack', '.rack-group-head', 'button.rack-group-btn.solo.on'], [...WINDOW, '.rack', '.rack-group-head', 'button.rack-group-btn.mute.on']],
  ] as [string, Path, Path][])('solo en ámbar y silencio sin color, y los dos se leen: %s', (_, solo, mute) => {
    expect(solid(paint(theme, solo).ink)).toEqual(solid(token(theme, '--warn-ink')));
    expect(inkContrast(theme, solo)).toBeGreaterThanOrEqual(4.5);
    expect(inkContrast(theme, mute)).toBeGreaterThanOrEqual(4.5);
    // Silenciar no puede confundirse con el botón en reposo.
    const [on, off] = [mute, mute.map((s) => s.replace('.on-mute', '').replace('.on', ''))].map((path) => paint(theme, path).fill) as [Rgba, Rgba];
    expect(contrast(over(on, off), off)).toBeGreaterThan(3);
  });
});

describe('Clásico sigue con los suyos', () => {
  it.each(LIT.filter(([what]) => /interruptor|LFO|MIDI|micro|Navegador/.test(what)))('%s', (_, path) => {
    // En Clásico no hay dibujo aparte: el piloto es el propio botón.
    const own = path.at(-1)!.endsWith('::before') ? path.slice(0, -1) : path;
    expect(styleOf('dark', own, 'background', { style: 'classic' })).toBe(styleOf('dark', [], '--accent', { style: 'classic' }));
  });

  it('y sus medidores, con sus colores', () => {
    expect(['--meter', '--meter-hot', '--meter-clip'].map((name) => styleOf('dark', [], name, { style: 'classic' }))).toEqual(['#46c46e', '#e6c95a', '#e6675a']);
  });
});
