/**
 * El servidor de colaboración se carga solo al hospedar (auditoría 05-H6).
 *
 * `@orbit/server` arrastra yjs, y-protocols, lib0 y ws; importado de forma
 * estática iba entero en `out/main/index.js` y se parseaba en cada arranque
 * para un servidor que solo arranca con «Hospedar». Medido con `npm run build`:
 * el main pasa de 367 491 B a 247 023 B y el servidor queda en un chunk
 * aparte (121 592 B) que se pide con `import()`.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = readFileSync(join(__dirname, '..', 'src', 'main', 'index.ts'), 'utf8');

describe('@orbit/server bajo demanda', () => {
  it('el main no importa valores de @orbit/server de forma estática', () => {
    for (const m of src.matchAll(/^import (type )?\{[^}]*\} from '@orbit\/server';$/gm)) {
      expect(m[1], m[0]).toBe('type ');
    }
  });

  it('startServer llega con import() dentro de server:start', () => {
    const start = src.slice(src.indexOf("ipcMain.handle('server:start'"), src.indexOf("ipcMain.handle('server:stop'"));
    expect(start).toContain("await import('@orbit/server')");
  });

  it('las utilidades de dirección vienen del módulo puro host.ts', () => {
    expect(src).toContain("from '../../../server/src/host';");
    const host = readFileSync(join(__dirname, '..', '..', 'server', 'src', 'host.ts'), 'utf8');
    expect(host).not.toMatch(/^import /m);
  });
});
