/**
 * Los volcados de memoria (`core.*`) que deja un proceso caído son enormes y
 * no deben entrar al repo. La regla vive en `.gitignore`, pero una regla que
 * nadie vigila se borra en un conflicto de merge sin que salte nada; este test
 * la sujeta.
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function reglas(): string[] {
  return readFileSync(resolve(RAIZ, '.gitignore'), 'utf8')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'));
}

describe('.gitignore · volcados de memoria', () => {
  it('ignora cualquier archivo `core.*`', () => {
    expect(reglas()).toContain('core.*');
  });

  it('no hay una regla que los vuelva a incluir', () => {
    expect(reglas()).not.toContain('!core.*');
  });
});
