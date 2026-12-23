import { globSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { preprocessCSS, resolveConfig, type InlineConfig } from 'vite';
import { beforeAll, describe, expect, it } from 'vitest';
import desktop from '../../apps/desktop/electron.vite.config';

const SRC = resolve(import.meta.dirname, '../../packages/ui/src');

/** Lo mismo que hace la app con cada `.css`: su propia configuración de Vite. */
let compile: (css: string, file?: string) => Promise<string>;
beforeAll(async () => {
  const { renderer } = desktop as { renderer: InlineConfig };
  const config = await resolveConfig({ css: renderer.css, configFile: false, logLevel: 'silent' }, 'build');
  compile = async (css, file = 'prueba.css') => (await preprocessCSS(css, join(SRC, file), config)).code;
});

const flat = (css: string) => css.replace(/\s+/g, ' ').trim();

/** Lo que hay en el primer nivel de una hoja, sin comentarios y sin lo de dentro. */
function topLevel(css: string): string[] {
  let text = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/"[^"]*"|'[^']*'/g, '');
  for (let next = ''; (next = text.replace(/\{[^{}]*\}/g, ';')) !== text; ) text = next;
  return text.split(';').map(flat).filter(Boolean);
}

describe('capa-hoy', () => {
  it('envuelve lo que no dice capa, con sus @media y sus @keyframes', async () => {
    const css = '.a { color: red; } @media print { .b { top: 0; } } @keyframes k { to { top: 1px; } }';
    expect(flat(await compile(css))).toBe(`@layer hoy { ${css} }`);
  });

  it('deja en paz lo que ya la dice, y un comentario no cuenta como decirla', async () => {
    expect(flat(await compile('/* una pieza */ @layer kit { .a { top: 0; } }'))).toBe('/* una pieza */ @layer kit { .a { top: 0; } }');
    expect(topLevel(await compile('/* sin @layer kit { } */ .a { top: 0; }'))).toEqual(['@layer hoy']);
  });

  it('un archivo a medio pasar se reparte, sin cambiar el orden', async () => {
    const out = await compile('.a { top: 0; } @layer modulo { .b { top: 0; } } .c { top: 0; }');
    expect(flat(out)).toBe('@layer hoy { .a { top: 0; } } @layer modulo { .b { top: 0; } } @layer hoy { .c { top: 0; } }');
  });

  it('la hoja que declara el orden se queda como está: sus tokens van sin capa', async () => {
    const css = '@layer hoy, kit, modulo; :root { --a: 1px; }';
    expect(flat(await compile(css))).toBe(css);
  });
});

describe('el CSS de la app', () => {
  it('todo queda en una de las tres capas: sin capa ganaría a las demás, y una mal escrita también', async () => {
    const files = globSync('**/*.css', { cwd: SRC }).map((f) => f.replaceAll('\\', '/'));
    expect(files.length).toBeGreaterThan(40);
    for (const file of files) {
      if (file === 'theme/v4.css') continue; // la que declara el orden
      for (const rule of topLevel(await compile(readFileSync(join(SRC, file), 'utf8'), file))) expect(rule, file).toMatch(/^@layer (hoy|kit|modulo)$/);
    }
  });

  it('el orden se declara antes que ninguna otra hoja', async () => {
    expect(topLevel(await compile(readFileSync(join(SRC, 'theme/v4.css'), 'utf8')))[0]).toBe('@layer hoy, kit, modulo');
    // App es lo primero que evalúa @orbit/ui, y v4.css, su primer import de los nuestros.
    const imports = (file: string) => [...readFileSync(join(SRC, file), 'utf8').matchAll(/^(?:import|export)\b[^;]*?'(\.[^']+)'/gm)].map((m) => m[1]);
    expect(imports('index.ts')[0]).toBe('./App');
    expect(imports('App.tsx')[0]).toBe('./theme/v4.css');
  });
});
