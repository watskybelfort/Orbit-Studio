/**
 * Lo que no dice su capa cae en `hoy`, por debajo del kit (`theme/v4.css`): una regla
 * de ahí que le ponga a una pieza `.o-…` algo que el kit ya declara no hace nada, y no
 * avisa nadie. Va en `@layer modulo`.
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import postcss, { type AtRule, type Rule } from 'postcss';
import { describe, expect, it } from 'vitest';
import { readText } from './read-source';

const SRC = join(__dirname, '../src');

/** Las piezas que pinta un selector: las del último elemento, sin lo que solo descarta. */
const pieces = (selector: string): string[] =>
  /(?:[^\s>+~()]|\([^()]*(?:\([^()]*\)[^()]*)*\))+$/.exec(selector.replace(/::[\w-]+(\([^)]*\))?/g, '').trim())?.[0]
    .replace(/:(?:not|has)\((?:[^()]|\([^()]*\))*\)/g, '')
    .match(/\.o-[\w-]+/g) ?? [];

function layerOf(rule: Rule): string {
  for (let p = rule.parent; p; p = p.parent as Rule['parent']) if (p.type === 'atrule' && (p as AtRule).name === 'layer') return (p as AtRule).params;
  return 'hoy';
}

describe('las capas de los estilos', () => {
  it('nada de `hoy` le discute al kit una de sus piezas', () => {
    const kit = new Map<string, Set<string>>();
    const today: { where: string; piece: string; prop: string }[] = [];
    for (const file of readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.css'))) {
      postcss.parse(readText(join(SRC, file))).walkRules((rule) => {
        const layer = layerOf(rule);
        if (layer !== 'kit' && layer !== 'hoy') return;
        for (const selector of rule.selectors) for (const piece of pieces(selector)) rule.each((node) => {
          if (node.type !== 'decl' || node.prop.startsWith('--')) return;
          if (layer === 'kit') kit.set(piece, (kit.get(piece) ?? new Set()).add(node.prop));
          else today.push({ where: `${file}: ${selector}`, piece, prop: node.prop });
        });
      });
    }
    const family = (prop: string) => prop.split('-')[0]!;
    const lost = today.filter(({ piece, prop }) => [...(kit.get(piece) ?? [])].some((k) => k === prop || (k === family(prop) && k !== 'display')));
    expect(kit.size).toBeGreaterThan(30);
    expect(lost.map((l) => `${l.where} { ${l.prop} }`)).toEqual([]);
  });
});
