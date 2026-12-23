/**
 * Un editor puede estar en su propia ventana, y su menú tiene que salir en ella
 * (MEN-10): el de los envíos salía en la principal, detrás. Quien lo pinta lo
 * sabe por `anchor`, el botón que lo abre; aquí se mira que ningún menú ni panel
 * de un editor se abra sin él.
 */

import { readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readText } from './read-source';

const EDITORS = resolve(dirname(fileURLToPath(import.meta.url)), '../src/editors');

/** Las etiquetas de apertura de lo que se pinta fuera de su sitio. */
function floatingTags(src: string): string[] {
  return [...src.matchAll(/<(?:MenuPortal|FloatingMenu|FloatingPanel|ParamMenu|SendMenu)\b/g)].map((m) => {
    let depth = 0;
    let end = m.index;
    for (; end < src.length; end++) {
      const c = src[end];
      if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '>' && depth === 0) break;
    }
    return src.slice(m.index, end + 1);
  });
}

describe('los menús y paneles de un editor', () => {
  it('dicen de qué botón salen, y con eso en qué ventana', () => {
    const files = readdirSync(EDITORS, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx'));
    const tags = files.flatMap((file) => floatingTags(readText(resolve(EDITORS, file))).map((tag) => ({ file, tag })));
    expect(tags.length).toBeGreaterThan(10);
    const lost = tags.filter(({ tag }) => !/\banchor=\{(?!null\})/.test(tag));
    expect(lost).toEqual([]);
  });
});
