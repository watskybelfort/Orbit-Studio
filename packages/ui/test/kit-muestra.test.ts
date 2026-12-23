/**
 * La página de muestra enseña todas las piezas y no llega a quien instala Orbit.
 *
 * Una pieza que no está en la página se queda sin mirar en claro y en acrílico, que es
 * por lo que existe. Y es de desarrollo: ni la compilación la tiene de entrada ni nada de
 * la app la importa.
 */
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { forcedSelector } from '../src/kit/muestra/estados';
import { readSource, readText } from './read-source';

const SRC = resolve(__dirname, '../src');
const DESKTOP = resolve(__dirname, '../../../apps/desktop');

describe('la página de muestra', () => {
  it('enseña todas las piezas del juego', () => {
    const pieces = [...readSource('kit/index.ts').matchAll(/export \{ ([^}]*) \}/g)]
      .flatMap((m) => m[1]!.split(', '))
      .filter((name) => !name.startsWith('type '));
    const page = readSource('kit/muestra/Muestra.tsx');
    expect(pieces.length).toBeGreaterThan(10);
    expect(pieces.filter((name) => !page.includes(`<${name}`))).toEqual([]);
  });

  it('no es una entrada de la compilación', () => {
    const config = readText(join(DESKTOP, 'electron.vite.config.ts'));
    const inputs = [...config.matchAll(/input: r\('([^']+)'\)/g)].map((m) => m[1]);
    expect(inputs).toContain('src/renderer/index.html');
    expect(inputs.filter((file) => file!.includes('piezas'))).toEqual([]);
  });

  it('nada de la app la importa', () => {
    const files = [SRC, join(DESKTOP, 'src')].flatMap((root) =>
      readdirSync(root, { recursive: true, encoding: 'utf8' })
        .filter((f) => /\.tsx?$/.test(f) && !/kit[\\/]muestra|piezas\.tsx$/.test(f))
        .map((f) => join(root, f)),
    );
    expect(files.length).toBeGreaterThan(300);
    expect(files.filter((f) => /kit\/muestra|\/muestra'/.test(readText(f)))).toEqual([]);
  });
});

describe('los estados, puestos a la vista', () => {
  it('encima, pulsado y con foco preguntan por la marca y no por el puntero', () => {
    expect(forcedSelector('.o-btn:hover::before')).toBe(".o-btn[data-ver~='encima']::before");
    expect(forcedSelector('.o-sw:active:enabled::before')).toBe(".o-sw[data-ver~='pulsado']:enabled::before");
    expect(forcedSelector('.o-fld:has(> input:focus)')).toBe(".o-fld:has(> input[data-ver~='foco'])");
    expect(forcedSelector(':focus-visible')).toBe("[data-ver~='foco']");
  });

  it('lo demás se queda como está', () => {
    for (const s of ['.o-btn:disabled', '.x:focus-within', '.o-sel:open::picker(select)']) expect(forcedSelector(s)).toBe(s);
  });
});
