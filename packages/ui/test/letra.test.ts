/**
 * La letra del acabado suave (DIS-02, IOS-08): ningún título en mayúsculas, el gris es un
 * color y no una opacidad, y 700 solo en lo grande.
 *
 * Se recorre todo el CSS y se pregunta qué gana en cada sitio: lo que un módulo nuevo
 * escriba por su cuenta sale aquí, con su nombre.
 */
import { describe, expect, it } from 'vitest';
import { whoSets } from './css-rules';
import { inkContrast, styleOf, THEMES, type Path } from './painted';

describe('títulos', () => {
  it('ninguno en mayúsculas; el código de una sala, sí: se dicta', () => {
    const upper = whoSets('text-transform', (v) => v === 'uppercase');
    expect(upper.length).toBeGreaterThan(10);
    expect(upper.filter(({ path }) => styleOf('dark', path, 'text-transform') === 'uppercase').map((r) => r.selector)).toEqual(['.collab-code-input']);
  });
});

/** Dibujos sin letra: ahí la opacidad no apaga nada que se lea. */
const DRAWN =
  /(?:svg|::before|::after|\.(?:o-sl|ae-progress-fill|o-prog\[data-unknown\] > span|at-trace-target|at-dial-needle|wire-line|route-cable__shadow|strip-route-dot|pl-swatch|pl-track-resize:hover|km-key|km-key\.black))$/;
/** Con letra, y a propósito: lo que ya cantaste y la línea siguiente, que son letra
    grande, y la fila que llevas en la mano. */
const MEANT = /\.prompter-line\.is-(?:past|next)$|^\.rack-row\.dragging$/;

describe('el gris es un color', () => {
  it('ninguna letra se apaga con opacidad', () => {
    const faded = whoSets('opacity', (v) => Number(v) > 0 && Number(v) < 1).filter(({ path }) => Number(styleOf('dark', path, 'opacity')) < 1);
    expect(faded.length).toBeGreaterThan(10);
    expect(faded.map((r) => r.selector).filter((s) => !DRAWN.test(s) && !MEANT.test(s))).toEqual([]);
  });

  it.each(THEMES)('%s: los textos de ayuda de los campos se leen', (theme) => {
    const window: Path = ['.workspace', 'section.iw.popup', '.iw-body'];
    const fields: Path[] = [
      ['.sidebar', '.browser-search-box', 'input.browser-search'],
      [...window, '.settings-search-box', 'input.settings-search'],
      [...window, '.rack-search', 'input.rack-search-input'],
      [...window, 'input.nova-search'],
      [...window, 'input.prisma-search'],
      [...window, 'input.ver-input'],
      [...window, 'textarea.pinfo-field'],
      [...window, 'textarea.cmp-input'],
    ];
    for (const path of fields) expect(inkContrast(theme, [...path, `${path.at(-1)}::placeholder`]), path.at(-1)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(THEMES)('%s: lo que no hace nada se sigue leyendo', (theme) => {
    const window: Path = ['.workspace', 'section.iw.popup', '.iw-body'];
    const off: Path[] = [
      ['.prisma', '.prisma-macro.free', 'span.knob-label'],
      ['.prisma', '.prisma-macro.free', 'span.knob-value'],
      ['.hist', '.hist-row.undone', 'span.hist-label'],
      ['.lfo', '.lfo-row.off', 'span.lfo-name'],
      ['.set-row', '.input-route.missing', 'span'],
    ];
    for (const path of off) expect(inkContrast(theme, [...window, ...path]), path.join(' ')).toBeGreaterThanOrEqual(4.5);
    for (const line of ['is-past', 'is-next']) expect(inkContrast(theme, [...window, '.prompter', `.prompter-line.${line}`]), line).toBeGreaterThanOrEqual(3);
    expect(inkContrast(theme, [...window, '.prompter', '.prompter-line.is-future'])).toBeGreaterThanOrEqual(4.5);
  });
});

describe('pesos', () => {
  it('450 para leer y 600 para lo que destaca; Clásico, 400 y 700', () => {
    expect(['--w-text', '--w-strong'].map((w) => styleOf('dark', [], w))).toEqual(['450', '600']);
    expect(['--w-text', '--w-strong'].map((w) => styleOf('dark', [], w, { style: 'classic' }))).toEqual(['400', '700']);
  });

  it('700, solo desde 22 px', () => {
    const bold = whoSets('font-weight', (v) => v === '700' || v === 'bold').filter(({ path }) => styleOf('dark', path, 'font-weight') === '700');
    for (const { selector, path } of bold) expect(parseFloat(styleOf('dark', path, 'font-size') ?? '0'), selector).toBeGreaterThanOrEqual(22);
  });
});
