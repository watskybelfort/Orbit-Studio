/**
 * Renderer en sandbox con el preload en CJS (auditoría 05-H11).
 *
 * Un preload ESM no puede correr en sandbox; por eso las ventanas iban con
 * `sandbox: false`. El preload solo usa `contextBridge` e `ipcRenderer`: se
 * emite en CJS (`index.cjs`) y la ventana va en sandbox.
 *
 * Medido con Electron 43.7.7 y el `out/preload/index.cjs` de `npm run build`,
 * en un script fuera del repo: sin `preload-error`, `window.orbit` con sus 23
 * grupos de API y `typeof require`/`typeof process` = `undefined` en la página.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const desktop = join(__dirname, '..');

describe('sandbox y preload CJS', () => {
  it('la ventana principal carga el preload .cjs en sandbox', () => {
    const src = readFileSync(join(desktop, 'src', 'main', 'index.ts'), 'utf8');
    expect(src).toContain("preload: join(__dirname, '../preload/index.cjs')");
    expect(src).toContain('sandbox: true');
    expect(src).not.toContain('sandbox: false');
    expect(src).not.toContain('nodeIntegration: true');
  });

  it('electron-vite emite el preload en CJS con extensión .cjs', () => {
    const cfg = readFileSync(join(desktop, 'electron.vite.config.ts'), 'utf8');
    const preload = cfg.slice(cfg.indexOf('preload: {'), cfg.indexOf('renderer: {'));
    expect(preload).toMatch(/format: 'cjs'/);
    expect(preload).toMatch(/entryFileNames: '\[name\]\.cjs'/);
  });

  it('el preload solo importa electron', () => {
    const src = readFileSync(join(desktop, 'src', 'preload', 'index.ts'), 'utf8');
    const imports = [...src.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
    expect(new Set(imports)).toEqual(new Set(['electron']));
  });
});
