/**
 * Errores del main que llegan a la UI, en su idioma (auditoría 05-H18).
 *
 * Con la interfaz en inglés salían en español: el aviso de un export
 * fallido («Ruta no permitida…»), «Modelo desconocido», «Carpeta no
 * registrada»… Ahora pasan por `tr(es, en)` como sus vecinos. Quedan sin
 * traducir solo los de contrato entre preload y main (`canal: requiere X`),
 * que no salen si el renderer es el nuestro.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const main = join(__dirname, '..', 'src', 'main');
const files = ['index.ts', join('ai', 'ai-host.ts'), join('ai', 'ai-guards.ts')];
const CONTRACT = /^['`][a-z-]+:[a-z-]+ (requiere|solo)|^['`]journal: /;

describe('errores del main traducidos', () => {
  for (const file of files) {
    it(file, () => {
      const src = readFileSync(join(main, file), 'utf8');
      const bare = [...src.matchAll(/new Error\((['`][^\n]*)/g)]
        .map((m) => m[1]!)
        .filter((arg) => !CONTRACT.test(arg));
      expect(bare).toEqual([]);
    });
  }

  it('el aviso de escritura no enseña la ruta del usuario', () => {
    const src = readFileSync(join(main, 'index.ts'), 'utf8');
    const write = src.slice(src.indexOf("ipcMain.handle('file:write'"), src.indexOf('// ── Proyectos .orbit'));
    expect(write).not.toMatch(/Ruta no permitida: \$\{target\}/);
    expect(write).toMatch(/tr\(\s*'No se puede escribir ahí\./);
  });
});
