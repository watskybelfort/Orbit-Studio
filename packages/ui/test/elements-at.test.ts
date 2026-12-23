/**
 * Con la interfaz al 125 %, soltar el cable de una pista en el canal 3 del Mixer
 * no lo conectaba, y al 80 % lo conectaba al 1: el navegador da el ratón y las
 * cajas con la escala contada, y `elementFromPoint` sin contarla.
 */

import { readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { elementsAt } from '../src/kit/elements-at';
import { readText } from './read-source';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../src');

describe('qué hay debajo del ratón', () => {
  it('se pregunta con la escala de la interfaz contada', () => {
    const asked: number[][] = [];
    const doc = (zoom: number) =>
      ({ documentElement: { currentCSSZoom: zoom }, elementsFromPoint: (x: number, y: number) => (asked.push([x, y]), []) }) as unknown as Document;
    elementsAt(doc(1), 100, 40);
    elementsAt(doc(1.25), 100, 40);
    elementsAt(doc(0.75), 100, 40);
    expect(asked).toEqual([[100, 40], [125, 50], [75, 30]]);
  });

  it('nadie lo pregunta por su cuenta', () => {
    const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !f.endsWith('elements-at.ts'));
    expect(files.length).toBeGreaterThan(100);
    expect(files.filter((f) => /\.elements?FromPoint\(/.test(readText(resolve(SRC, f))))).toEqual([]);
  });
});
