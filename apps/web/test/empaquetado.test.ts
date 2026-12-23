/**
 * La web se empaqueta con el código de los paquetes tal como está hoy. Es la
 * prueba que avisa si un cambio en el motor o en el modelo deja la web sin
 * construir, o hace que quien visita baje más de la cuenta. No escribe nada.
 */

import { brotliCompressSync } from 'node:zlib';
import { resolve } from 'node:path';
import { parseOggOpus } from '@orbit/engine';
import { build, type Rollup } from 'vite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const raiz = resolve(import.meta.dirname, '..');
let salida: Rollup.RollupOutput['output'];

type Archivo = (typeof salida)[number];
const texto = (f: Archivo) => (f.type === 'chunk' ? f.code : String(f.source));
/** Lo que viaja: el texto va en Brotli; las letras y las fotos ya vienen comprimidas. */
const bytes = (f: Archivo) => (/\.(html|css|js)$/.test(f.fileName) ? brotliCompressSync(texto(f)).length : (f as Rollup.OutputAsset).source.length);
const kB = (fs: Archivo[]) => fs.reduce((n, f) => n + bytes(f), 0) / 1000;
const de = (que: RegExp) => salida.filter((f) => que.test(f.fileName));
const js = () => de(/\.js$/);

/** Un trozo y lo que arrastra por importación directa. */
function conLoSuyo(...nombres: string[]): typeof salida {
  const todos = new Map(salida.map((f) => [f.fileName, f]));
  const vistos = new Set<string>();
  for (let nombre = nombres.pop(); nombre; nombre = nombres.pop()) {
    const f = todos.get(nombre);
    if (!f || vistos.has(nombre)) continue;
    vistos.add(nombre);
    if (f.type === 'chunk') nombres.push(...f.imports);
  }
  return salida.filter((f) => vistos.has(f.fileName)) as typeof salida;
}

/** Lo que baja al abrir la página: los módulos que pide su HTML. Las páginas comparten guion y Rollup no lo marca como entrada. */
function inicial(): typeof salida {
  const guiones = [...texto(salida.find((f) => f.fileName === 'index.html')!).matchAll(/<script type="module"[^>]* src="\/([^"]+)"/g)].map((m) => m[1]!);
  expect(guiones).toHaveLength(1);
  return conLoSuyo(...guiones);
}

describe('la web, empaquetada', () => {
  // Compila el motor entero y su worklet: 3 s sola, y hasta 40 medidos con otras cinco compilaciones al lado.
  beforeAll(async () => {
    vi.stubEnv('ORBIT_WEB_ORIGEN', 'https://ejemplo.test');
    const r = await build({ root: raiz, configFile: resolve(raiz, 'vite.config.ts'), logLevel: 'error', build: { write: false } });
    salida = (Array.isArray(r) ? r[0]! : (r as Rollup.RollupOutput)).output;
  }, 120_000);
  afterAll(() => void vi.unstubAllEnvs());

  it('salen las páginas y el worklet del motor', () => {
    const nombres = salida.map((f) => f.fileName);
    expect(nombres).toEqual(expect.arrayContaining(['index.html', 'en/index.html', 'privacidad.html', '404.html', 'en/404.html', 'sitemap.xml', 'robots.txt']));
    expect(nombres.filter((n) => /kernel\.worklet.*\.js$/.test(n))).toHaveLength(1);
  });

  it('con el dominio puesto, todas las direcciones son las suyas y se deja encontrar', () => {
    const html = (nombre: string) => texto(salida.find((f) => f.fileName === nombre)!);
    expect(html('en/index.html')).toContain('<link rel="canonical" href="https://ejemplo.test/en/"/>');
    for (const nombre of ['index.html', 'privacidad.html', 'sitemap.xml', 'robots.txt']) expect(html(nombre), nombre).not.toMatch(/noindex|127\.0\.0\.1/);
    expect(html('404.html')).toContain('noindex');
    expect(html('robots.txt')).toContain('Sitemap: https://ejemplo.test/sitemap.xml');
  });

  // Los topes son los de docs/AUDIT/2026-12-23/09-web.md, §14.
  it('al abrir baja poco; el motor, solo al ir a tocar', () => {
    const deEntrada = inicial();
    expect(kB(deEntrada)).toBeLessThan(8);
    expect(kB(de(/\.css$/))).toBeLessThan(14);
    for (const pagina of de(/\.html$/)) expect(kB([pagina]), pagina.fileName).toBeLessThan(18);
    const luego = js().filter((f) => !deEntrada.includes(f));
    const deSeccion = (f: Archivo) => /componer|voz|notas|llevar|llegada|enlace/.test(f.fileName);
    // El motor y el modelo eran 135 en la ficha. En la v4 van por 143: medidores por efecto, loops a tempo y redobles.
    expect(kB(luego.filter((f) => !deSeccion(f)))).toBeLessThan(150);
    // Bajan al acercarse a su sección: 9 «Tu voz», 36 el compositor (la ficha le daba 62) y 6 «Llévate tu beat».
    expect(kB(luego.filter(deSeccion))).toBeLessThan(55);
  });

  it('la primera pantalla entera cabe en 160 KB, con las letras y la foto más grande', () => {
    const fotos = de(/app-.*\.avif$/);
    // Dos idiomas, dos temas y dos densidades.
    expect(fotos).toHaveLength(8);
    const foto = fotos.reduce((a, b) => (bytes(a) > bytes(b) ? a : b));
    const letras = de(/\.woff2$/);
    expect(letras).toHaveLength(2);
    expect(kB([...de(/^index\.html$/), ...de(/\.css$/), ...inicial(), ...letras, foto])).toBeLessThan(160);
  });

  it('lleva el beat grabado: cuatro vueltas y la cola, sin pasar de lo que pesa una foto', () => {
    const { source } = salida.find((f) => f.fileName === 'beat.ogg') as Rollup.OutputAsset;
    expect(source.length).toBeLessThan(130_000);
    const { samples, tags } = parseOggOpus(source as Uint8Array);
    expect(samples / 48000).toBeCloseTo((16 * 60) / 140 + 1.5, 1);
    expect(tags.TITLE).toBe('Trap');
  });

  it('no se publica nada de más: ni mapas del código, ni rutas de este PC, ni claves', () => {
    expect(de(/\.map$/)).toEqual([]);
    for (const f of de(/\.(html|css|js|json|xml|txt|webmanifest)$/)) {
      expect(texto(f), f.fileName).not.toMatch(/sourceMappingURL|[A-Z]:[\\/]+Users|\/home\/|-----BEGIN|\b(?:sk-[a-z]|sk_live_|ghp_|AKIA|AIza)[\w-]{12}/);
    }
  });

  it('React se queda en casa: pinta al construir y no llega al navegador', () => {
    const conReact = js().filter((f) => /react\.(element|transitional)/.test(texto(f)));
    expect(conReact.map((f) => f.fileName)).toEqual([]);
  });
});
