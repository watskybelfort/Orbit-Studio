/**
 * Los golpes por capas (`golpes.ts`), con el listón con el que entraron.
 *
 * No juzga el gusto: mide lo que hace que cada uno sirva para su papel, y que
 * es justo donde el sonido anterior se quedaba corto.
 */

import { describe, expect, it } from 'vitest';
import { GOLPES } from './golpes';
import { centsRespectoA, medirSonido, midi808 } from './medir';

const SR = 44100;
const cache = new Map<string, ReturnType<(typeof GOLPES)[number]['render']>>();
const render = (id: string) => {
  let r = cache.get(id);
  if (!r) cache.set(id, (r = GOLPES.find((g) => g.id === id)!.render(SR)));
  return r;
};
const medir = (id: string) => medirSonido({ ...render(id), rate: SR });

describe('golpes por capas', () => {
  it('ids únicos, y la carpeta dice la categoría', () => {
    expect(new Set(GOLPES.map((g) => g.id)).size).toBe(GOLPES.length);
    for (const g of GOLPES) expect(g.id.startsWith(`${g.category}/`), g.id).toBe(true);
  });

  it('deterministas bit a bit, finitos y sin escalón al entrar ni al salir', () => {
    for (const g of GOLPES) {
      const a = render(g.id);
      // Los 808 son una sola fórmula y cuestan medio segundo: basta con uno.
      if (g.category !== '808s' || g.id.endsWith('golpe')) {
        const b = g.render(SR);
        expect(a.left, g.id).toEqual(b.left);
        expect(a.right, g.id).toEqual(b.right);
      }
      expect(a.left.some((v) => !Number.isFinite(v)), g.id).toBe(false);
      const m = medir(g.id);
      expect(m.inicioDb - m.picoDb, `${g.id}: entra con clic`).toBeLessThan(-30);
      expect(m.dcDb - m.picoDb, `${g.id}: continua`).toBeLessThan(-44);
    }
  }, 30_000);

  it('el grave es mono en todos', () => {
    for (const g of GOLPES) expect(medir(g.id).graveLadoDb, g.id).toBeLessThan(-20);
  }, 30_000);

  it('los 808 están afinados y se oyen en un altavoz que no baja de 200 Hz', () => {
    for (const g of GOLPES.filter((x) => x.category === '808s')) {
      const hz = 440 * 2 ** ((midi808(g.keyRoot!) - 69) / 12);
      expect(Math.abs(centsRespectoA(render(g.id).left, hz, SR)), g.id).toBeLessThan(3);
      // El 808 largo de Do del kernel pierde 24 dB ahí, y el de Fa, 20.
      expect(medir(g.id).movilDb, g.id).toBeGreaterThan(-19.5);
    }
  }, 30_000);

  it('los bombos conservan el golpe donde el altavoz pequeño sí llega', () => {
    // Los del kernel pierden entre 5 y 10 dB por debajo de 200 Hz. La primera
    // versión de estos perdía de 12 a 18: gordos en monitores, mudos en el móvil.
    for (const g of GOLPES.filter((x) => x.id.includes('/kick-'))) {
      expect(medir(g.id).movilDb, g.id).toBeGreaterThan(-10);
    }
  }, 30_000);

  it('las tomas de round-robin son golpes distintos del mismo plato', () => {
    const [a, b] = [medir('drums/trap/hat-04'), medir('drums/trap/hat-04-b')];
    expect(render('drums/trap/hat-04').left).not.toEqual(render('drums/trap/hat-04-b').left);
    expect(Math.abs(a.brilloAtaque / b.brilloAtaque - 1)).toBeLessThan(0.1);
  });
});
