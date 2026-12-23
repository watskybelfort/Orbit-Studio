/**
 * La web se empaqueta con el código de los paquetes tal como está hoy. Es la
 * prueba que avisa si un cambio en el motor o en el modelo deja la web sin
 * construir, o hace que quien visita baje más de la cuenta. No escribe nada.
 */

import { brotliCompressSync } from 'node:zlib';
import { resolve } from 'node:path';
import { parseOggOpus } from '@orbit/engine';
import { build, type Rollup } from 'vite';
import { beforeAll, describe, expect, it } from 'vitest';

const raiz = resolve(import.meta.dirname, '..');
let salida: Rollup.RollupOutput['output'];

const texto = (f: (typeof salida)[number]) => (f.type === 'chunk' ? f.code : String(f.source));
const kB = (fs: (typeof salida)[number][]) => fs.reduce((n, f) => n + brotliCompressSync(texto(f)).length, 0) / 1000;
const js = () => salida.filter((f) => f.fileName.endsWith('.js'));

/** Lo que baja al abrir la página: la entrada y lo que arrastra por importación directa. */
function inicial(): typeof salida {
  const todos = new Map(salida.map((f) => [f.fileName, f]));
  const vistos = new Set<string>();
  const cola = salida.filter((f) => f.type === 'chunk' && f.isEntry).map((f) => f.fileName);
  for (let nombre = cola.pop(); nombre; nombre = cola.pop()) {
    const f = todos.get(nombre);
    if (!f || vistos.has(nombre)) continue;
    vistos.add(nombre);
    if (f.type === 'chunk') cola.push(...f.imports);
  }
  return salida.filter((f) => vistos.has(f.fileName)) as typeof salida;
}

describe('la web, empaquetada', () => {
  // Compila el motor entero y su worklet: 3 s sola, y hasta 40 medidos con otras cinco compilaciones al lado.
  beforeAll(async () => {
    const r = await build({ root: raiz, configFile: resolve(raiz, 'vite.config.ts'), logLevel: 'error', build: { write: false } });
    salida = (Array.isArray(r) ? r[0]! : (r as Rollup.RollupOutput)).output;
  }, 120_000);

  it('salen las páginas y el worklet del motor', () => {
    const nombres = salida.map((f) => f.fileName);
    expect(nombres).toEqual(expect.arrayContaining(['index.html', 'en/index.html']));
    expect(nombres.filter((n) => /kernel\.worklet.*\.js$/.test(n))).toHaveLength(1);
  });

  it('al abrir baja poco; el motor, solo al ir a tocar', () => {
    const deEntrada = inicial();
    expect(kB(deEntrada)).toBeLessThan(8);
    expect(kB(js().filter((f) => !deEntrada.includes(f)))).toBeLessThan(135);
  });

  it('lleva el beat grabado: cuatro vueltas y la cola, sin pasar de lo que pesa una foto', () => {
    const { source } = salida.find((f) => f.fileName === 'beat.ogg') as Rollup.OutputAsset;
    expect(source.length).toBeLessThan(130_000);
    const { samples, tags } = parseOggOpus(source as Uint8Array);
    expect(samples / 48000).toBeCloseTo((16 * 60) / 140 + 1.5, 1);
    expect(tags.TITLE).toBe('Trap');
  });

  it('React se queda en casa: pinta al construir y no llega al navegador', () => {
    const conReact = js().filter((f) => /react\.(element|transitional)/.test(texto(f)));
    expect(conReact.map((f) => f.fileName)).toEqual([]);
  });
});
