/** Lo que leen los buscadores, las redes y la pestaña del navegador. */

import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IDIOMAS, INDEXABLES, RUTAS } from '../src/datos/rutas';
import { leerOrigen } from '../src/datos/sitio';
import { pintarMapa, pintarPaginas } from '../src/paginas/pintar';
import { TARJETA } from '../src/piezas/Cabeza';

const publico = resolve(import.meta.dirname, '../public');
const paginas = pintarPaginas();
const buscables = paginas.filter((p) => INDEXABLES.some((i) => Object.values(RUTAS[i]).includes(p.ruta as never)));

/** El valor de una etiqueta de la cabeza. */
const dato = (html: string, etiqueta: string) => new RegExp(`<(?:meta|link)[^>]*${etiqueta}[^>]*?(?:content|href)="([^"]*)"`).exec(html)?.[1];
const versiones = (html: string) => Object.fromEntries([...html.matchAll(/rel="alternate" hrefLang="([^"]+)" href="([^"]+)"/g)].map((m) => [m[1], m[2]]));

describe('cada página', () => {
  it.each(paginas)('$ruta: su título, su descripción y su tarjeta', ({ html }) => {
    const titulo = /<title>([^<]+)<\/title>/.exec(html)![1]!;
    expect(titulo.length).toBeLessThanOrEqual(60);
    expect(dato(html, 'name="description"')!.length).toBeLessThanOrEqual(160);
    expect(dato(html, 'property="og:title"')).toBe(titulo);
    expect(dato(html, 'property="og:image"')).toMatch(/^https?:\/\/[^/]+\/tarjetas\/(es|en)\.png$/);
  });

  it('ningún título ni descripción se repite', () => {
    for (const que of [/<title>([^<]+)/, /name="description" content="([^"]+)/]) expect(new Set(paginas.map((p) => que.exec(p.html)![1])).size).toBe(paginas.length);
  });

  it.each(buscables)('$ruta: es la suya, y dice cuáles son las otras dos versiones', ({ ruta, html }) => {
    const propia = dato(html, 'rel="canonical"')!;
    expect(new URL(propia).pathname).toBe(ruta);
    const v = versiones(html);
    expect(Object.keys(v).sort()).toEqual(['en', 'es', 'x-default']);
    expect(v['x-default']).toBe(v.en);
    expect(Object.values(v)).toContain(propia);
    // Recíprocas: la otra apunta a las mismas. Si no, un buscador las ignora.
    for (const url of [v.es, v.en]) expect(versiones(paginas.find((p) => p.ruta === new URL(url!).pathname)!.html)).toEqual(v);
  });

  it('la perdida no se busca, y lleva a la portada de cada idioma', () => {
    for (const idioma of IDIOMAS) {
      const { html } = paginas.find((p) => p.ruta === RUTAS.perdida[idioma])!;
      expect(html).toContain('<meta name="robots" content="noindex"/>');
      expect(html).not.toContain('rel="canonical"');
      expect(html).toContain(`href="${RUTAS.inicio[idioma === 'es' ? 'en' : 'es']}" lang=`);
    }
  });
});

describe('las tarjetas', () => {
  it.each(IDIOMAS)('en %s: 1200 × 630 y menos de 300 KB', (idioma) => {
    const archivo = resolve(publico, `.${TARJETA.ruta(idioma)}`);
    const png = readFileSync(archivo);
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([TARJETA.ancho, TARJETA.alto]);
    expect(statSync(archivo).size).toBeLessThan(300_000);
  });
});

describe('la ficha de la app', () => {
  it('dice lo que es, y ni una nota ni una reseña que no existan', () => {
    const portadas = paginas.filter((p) => p.html.includes('application/ld+json'));
    expect(portadas.map((p) => p.ruta)).toEqual(['/', '/en/']);
    for (const { html } of portadas) {
      const ficha = JSON.parse(/application\/ld\+json">([^<]+)/.exec(html)![1]!) as Record<string, unknown>;
      expect(ficha).toMatchObject({ '@type': 'SoftwareApplication', name: 'Orbit Studio', offers: { price: '0' } });
      expect(Object.keys(ficha).filter((k) => /^(aggregateRating|review)/i.test(k))).toEqual([]);
    }
  });
});

describe('el mapa del sitio', () => {
  it('lleva las que se buscan y ninguna más', () => {
    const [mapa] = pintarMapa();
    const rutas = [...mapa!.texto.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]!).pathname);
    expect(rutas.sort()).toEqual(buscables.map((p) => p.ruta).sort());
  });
});

describe('el dominio', () => {
  it('sin decidir, la página pide que no la guarden', () => {
    expect(leerOrigen(undefined)).toEqual({ origen: 'http://127.0.0.1:5191', publica: false });
    expect(paginas[0]!.html).toContain('content="noindex"');
  });

  it('solo https: sin cifrar no hay motor ni micrófono. Y de la dirección, solo el origen', () => {
    expect(leerOrigen('https://ejemplo.test/lo-que-sea?x=1')).toEqual({ origen: 'https://ejemplo.test', publica: true });
    expect(() => leerOrigen('http://ejemplo.test')).toThrow(/https/);
    expect(() => leerOrigen('ejemplo.test')).toThrow();
  });
});

describe('el color de la barra del navegador', () => {
  it('es el fondo de cada tema', () => {
    const tokens = readFileSync(resolve(import.meta.dirname, '../src/estilo/tokens.css'), 'utf8');
    const { html } = paginas[0]!;
    const color = (tema: string) => new RegExp(`name="theme-color" content="(#[0-9a-f]{6})"[^>]*data-tema="${tema}"`).exec(html)![1]!;
    const claro = tokens.slice(tokens.indexOf(":root[data-theme='light']"));
    expect(tokens.slice(0, tokens.indexOf('@media'))).toContain(`--bg: ${color('dark')};`);
    expect(claro).toContain(`--bg: ${color('light')};`);
  });
});
