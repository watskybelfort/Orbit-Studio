/**
 * Un solo «patrón activo» (90 §8.9).
 *
 * Diez sitios decidían por su cuenta qué patrón usar si no había ninguno
 * elegido, y al buscarlos salió otro. La regla vive en `patternInUse`
 * (`@orbit/core`), que tiene su prueba; esto solo impide que nazca otra copia,
 * que es como se llegó a once: dos ventanas que no se ponen de acuerdo.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const PACKAGES = join(__dirname, '../..');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((f) => f.isFile() && /\.tsx?$/.test(f.name))
    .map((f) => join(f.parentPath, f.name));
}

describe('el patrón en uso', () => {
  it('no se vuelve a decidir a mano en la interfaz ni en el puente', () => {
    const copies = [join(PACKAGES, 'ui/src'), join(PACKAGES, 'claude-bridge/src')]
      .flatMap(sources)
      .filter((file) => /patternOrder(\[0\]|\.find\()/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(PACKAGES, file));
    expect(copies).toEqual([]);
  });
});
