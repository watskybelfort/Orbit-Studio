/**
 * La marca y los colores salen de una sola fuente. Si alguien toca el emblema o
 * un color del tema y no regenera, el instalador y la web se quedan con lo de
 * antes: aquí se nota.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error -- guion .mjs sin tipos
import { aCss, aXaml, contraste, leerColor } from './color.mjs';
// @ts-expect-error -- guion .mjs sin tipos
import { atrasados, leerEmblema, piezas } from './generar.mjs';
// @ts-expect-error -- guion .mjs sin tipos
import { leerTema } from './tema.mjs';

const lee = (ruta: string) => readFileSync(resolve(import.meta.dirname, '../..', ruta), 'utf8');

describe('leer los colores de un tema', () => {
  it('calcula lo mismo que Chromium', () => {
    // Medido en un Chrome de verdad: los 58 colores de la hoja, en los dos temas, sin una sola diferencia.
    expect(aCss(leerColor('oklch(from #5aa9e6 min(l, .53) c h)'))).toBe('#1c71ab');
    expect(aCss(leerColor('oklch(from #5aa9e6 max(l, .76) c h)'))).toBe('#6ab9f7');
    expect(aCss(leerColor('color-mix(in oklab, #5aa9e6 18%, transparent)'))).toBe('rgb(90 169 230 / .18)');
    expect(aCss(leerColor('color-mix(in srgb, #f1f2f5 14%, #1b1c21)'))).toBe('#393a3f');
    expect(aXaml(leerColor('rgb(255 255 255 / .09)'))).toBe('#17FFFFFF');
  });

  it('manda la especificidad y luego lo que va detrás, como en el navegador', () => {
    const css = `
      :root { --a: #111111; --b: #111111; }
      :root:not([data-style='classic']) { --b: #222222; }
      [data-theme='light'] { --a: #333333; --b: #333333; }
      .otra { --a: #444444; }
      @media (min-width: 1px) { :root { --a: #555555; } }`;
    const claro = leerTema([css], { tema: 'light' });
    expect([aCss(claro.color('--a')), aCss(claro.color('--b'))]).toEqual(['#333333', '#222222']);
    expect(aCss(leerTema([css], { tema: 'light', estilo: 'classic' }).color('--b'))).toBe('#333333');
  });

  it('ante algo que no entiende, se para en vez de inventar', () => {
    expect(() => leerColor('hwb(200 10% 20%)')).toThrow(/no sé leer/);
    expect(() => leerTema([':root { --a: var(--no-existe); }']).color('--a')).toThrow(/no-existe/);
    expect(() => leerTema([':root { --a: var(--a); }']).color('--a')).toThrow(/a sí mismo/);
  });
});

describe('la marca', () => {
  let hechas: Map<string, string>;
  beforeAll(async () => {
    hechas = await piezas();
  });

  it('todo lo que sale de los originales está al día', async () => {
    // Si falla: node tools/marca/generar.mjs, y mira lo que cambió antes de subirlo.
    expect((await atrasados()).map((p: { ruta: string }) => p.ruta)).toEqual([]);
  });

  it('el SVG original lleva los colores del tema', () => {
    const svg = lee('packages/ui/src/marca/emblema.svg');
    const tema = leerTema([lee('packages/ui/src/theme/marca.css')]);
    expect([...new Set(svg.match(/#[0-9a-f]{6}/g))]).toEqual(['--brand-ring-a', '--brand-ring-b', '--brand-ink'].map(tema.texto));
  });

  it('el emblema se distingue del fondo en claro y en oscuro', () => {
    const web = hechas.get('apps/web/src/estilo/tokens.css')!;
    for (const tema of ['dark', 'light']) {
      const t = leerTema([web], { tema });
      const [fondo, a, b, tinta] = ['--bg', '--brand-ring-a', '--brand-ring-b', '--brand-ink'].map(t.color);
      expect(contraste(a, fondo)).toBeGreaterThan(3);
      expect(contraste(b, fondo)).toBeGreaterThan(3);
      expect(contraste(tinta, fondo)).toBeGreaterThan(7);
    }
  });

  it('las medidas del emblema salen de sus trazos', () => {
    const { aro, ondas } = leerEmblema();
    expect(aro).toEqual({ radio: 26, trazo: 4 });
    expect(ondas).toEqual({ ancho: 4, paso: 6, altos: [14, 22, 30, 18, 12] });
  });
});
