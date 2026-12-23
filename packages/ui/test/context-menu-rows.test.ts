/**
 * Un menú contextual enseña lo que se puede hacer, y nada más (IOS-11): en el de
 * una pista vacía, cuatro de siete filas se leían para nada. En la barra de menús
 * sí se quedan, apagadas: ahí se va a aprender dónde está cada cosa.
 */

import { readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readText } from './read-source';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../src');

/** Las etiquetas de apertura de los botones que son filas de un menú escrito a mano. */
function rows(src: string): string[] {
  return [...src.matchAll(/<button\b/g)]
    .map((m) => {
      let depth = 0;
      let end = m.index;
      for (; end < src.length; end++) {
        const c = src[end];
        if (c === '{') depth++;
        else if (c === '}') depth--;
        else if (c === '>' && depth === 0) break;
      }
      return src.slice(m.index, end + 1);
    })
    .filter((tag) => /className=(?:"|\{`)(?:param-)?menu-item\b/.test(tag));
}

describe('los menús contextuales', () => {
  it('no enseñan filas apagadas: lo que no se puede hacer no sale', () => {
    const found = ['browser', 'editors', 'widgets'].flatMap((dir) =>
      readdirSync(resolve(SRC, dir), { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith('.tsx'))
        .flatMap((file) => rows(readText(resolve(SRC, dir, file))).map((tag) => ({ file: `${dir}/${file.replaceAll('\\', '/')}`, tag }))),
    );
    expect(found.length).toBeGreaterThan(40);
    expect(found.filter(({ tag }) => /\b(?:aria-)?disabled\b/.test(tag))).toEqual([]);
  });
});
