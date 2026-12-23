import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- guion .mjs sin tipos
import { lanePath, linkModules, unlinkModules } from './carril.mjs';

const base = resolve(tmpdir(), 'orbit-carriles');

describe('carril: qué se puede quitar', () => {
  it('solo un hijo directo de orbit-carriles', () => {
    expect(lanePath(base, 'mixer')).toBe(join(base, 'mixer'));
    expect(lanePath(base, 'ola-2b')).toBe(join(base, 'ola-2b'));
  });

  // Solo la función que valida: no hay nada que borre cerca de estas rutas.
  it('rechaza todo lo demás', () => {
    for (const malo of ['', '.', '..', '../x', 'a/b', 'a\\b', '/', 'C:\\', '~', 'Mixer', '-x', ' ', 'x'.repeat(25), undefined, null, 3]) {
      expect(() => lanePath(base, malo), String(malo)).toThrow();
    }
    for (const mala of ['', '.', 'orbit-carriles', resolve(tmpdir()), resolve(base, '..')]) {
      expect(() => lanePath(mala, 'mixer'), mala).toThrow();
    }
  });
});

describe('carril: las dependencias se enlazan y se sueltan sin tocar el original', () => {
  function maqueta() {
    const dir = mkdtempSync(join(tmpdir(), 'orbit-carril-test-'));
    const root = join(dir, 'repo');
    const lane = join(dir, 'copia');
    for (const p of ['node_modules/react', 'node_modules/@types/node', 'node_modules/.vite', 'node_modules/@orbit', 'packages/core']) {
      mkdirSync(join(root, p), { recursive: true });
    }
    writeFileSync(join(root, 'node_modules/react/index.js'), 'react');
    writeFileSync(join(root, 'packages/core/yo.txt'), 'repo');
    mkdirSync(join(lane, 'packages/core'), { recursive: true });
    writeFileSync(join(lane, 'packages/core/yo.txt'), 'copia');
    return { root, lane };
  }

  it('@orbit apunta a la copia y lo demás al repo', async () => {
    const { root, lane } = maqueta();
    const { symlinkSync } = await import('node:fs');
    symlinkSync(join(root, 'packages/core'), join(root, 'node_modules/@orbit/core'), 'junction');
    linkModules(root, lane);
    expect(readFileSync(join(lane, 'node_modules/@orbit/core/yo.txt'), 'utf8')).toBe('copia');
    expect(realpathSync(join(lane, 'node_modules/react'))).toBe(realpathSync(join(root, 'node_modules/react')));
    expect(existsSync(join(lane, 'node_modules/.vite'))).toBe(false);

    expect(unlinkModules(lane)).toEqual([]);
    expect(readdirSync(join(lane, 'node_modules')).filter((f) => lstatSync(join(lane, 'node_modules', f)).isSymbolicLink())).toEqual([]);
    // Los dos originales siguen enteros: se soltó el enlace, no lo enlazado.
    expect(readFileSync(join(root, 'node_modules/react/index.js'), 'utf8')).toBe('react');
    expect(readFileSync(join(lane, 'packages/core/yo.txt'), 'utf8')).toBe('copia');
    expect(readFileSync(join(root, 'packages/core/yo.txt'), 'utf8')).toBe('repo');
  });
});
