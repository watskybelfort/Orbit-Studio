/**
 * La letra del acabado suave (DIS-02, IOS-08): ningún título en mayúsculas, el gris es un
 * color y no una opacidad, y 700 solo en lo grande.
 *
 * Se recorre todo el CSS y se pregunta qué gana en cada sitio: lo que un módulo nuevo
 * escriba por su cuenta sale aquí, con su nombre.
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readText } from './read-source';
import { styleOf, THEMES, inkContrast, type Path } from './painted';

const SRC = join(__dirname, '../src');

/** Trocea sin partir dentro de paréntesis. */
function split(text: string, sep: RegExp): string[] {
  let depth = 0;
  let out = '';
  for (const c of text) {
    if (c === '(') depth++;
    if (c === ')') depth--;
    out += depth === 0 && sep.test(c) ? '\n' : c;
  }
  return out.split('\n').map((s) => s.trim()).filter(Boolean);
}

/** `:is(a, b) c` son dos: `a c` y `b c`. */
function expand(selector: string): string[] {
  const m = /:(?:is|where)\(((?:[^()]|\([^()]*\))*)\)/.exec(selector);
  if (!m) return [selector];
  return split(m[1]!, /,/).flatMap((one) => expand(selector.slice(0, m.index) + one + selector.slice(m.index + m[0].length)));
}

/** Cada selector que declara algo, con el camino de elementos que describe. */
function whoSets(property: string, test: (value: string) => boolean): { selector: string; path: Path }[] {
  const out = new Map<string, Path>();
  for (const file of readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.css'))) {
    const css = readText(join(SRC, file)).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const value = new RegExp(`(?:^|[;\\s])${property}:\\s*([^;]+)`).exec(body!)?.[1]?.trim();
      if (value === undefined || !test(value)) continue;
      for (const selector of split(selectors!.replace(/\s+/g, ' '), /,/).flatMap(expand)) {
        if (/^@|^\d+%$|^(from|to)$|disabled|data-style='classic'/.test(selector)) continue;
        out.set(selector, split(selector.replace(/:(?:not|has)\([^)]*\)/g, '').replace(/^html\S* /, ''), /[\s>]/));
      }
    }
  }
  return [...out].map(([selector, path]) => ({ selector, path }));
}

describe('títulos', () => {
  it('ninguno en mayúsculas; el código de una sala, sí: se dicta', () => {
    const upper = whoSets('text-transform', (v) => v === 'uppercase');
    expect(upper.length).toBeGreaterThan(10);
    expect(upper.filter(({ path }) => styleOf('dark', path, 'text-transform') === 'uppercase').map((r) => r.selector)).toEqual(['.collab-code-input']);
  });
});

/** Dibujos sin letra: ahí la opacidad no apaga nada que se lea. */
const DRAWN =
  /(?:svg|::after|input\[type='range'\]|\.(?:ae-progress-fill|at-trace-target|at-dial-needle|wire-line|route-cable__shadow|strip-route-dot|meter-rms|pl-swatch|pl-track-resize:hover|km-key|km-key\.black))$/;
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
