/**
 * Quién declara una propiedad, en todo el CSS de la interfaz. Con `styleOf` de `painted.ts`
 * se pregunta luego qué gana ahí: así una regla nueva de cualquier módulo sale con su
 * nombre, sin una lista que alguien tenga que acordarse de ampliar.
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Path } from './painted';
import { readText } from './read-source';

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
export function whoSets(property: string, test: (value: string) => boolean): { selector: string; path: Path }[] {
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
