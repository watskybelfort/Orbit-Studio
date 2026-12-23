/** Las fotos de la app se cambian repitiendo herramientas/captura.mjs, sin tocar la página. Aquí se ve si han salido como las espera. */

import { readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { IDIOMAS } from '../src/datos/rutas';
import { EXPORT_PRESETS } from '../../../packages/ui/src/export/export-presets';
import { RECORTE } from '../src/piezas/Llevar';
import { FOTO } from '../src/piezas/Ventana';
import { TEXTOS } from '../src/textos';

const carpeta = resolve(import.meta.dirname, '../src/capturas');
const VERSIONES = { app: ['1440.avif', '2880.avif', '1440.webp'], export: ['600.avif', '1200.avif', '600.webp'] };
const esperadas = Object.entries(VERSIONES).flatMap(([que, vs]) => IDIOMAS.flatMap((i) => ['oscuro', 'claro'].flatMap((tema) => vs.map((v) => `${que}-${i}-${tema}-${v}`))));

describe('las fotos de la app', () => {
  it('están todas, y ninguna de más', () => {
    expect(readdirSync(carpeta).sort()).toEqual([...esperadas].sort());
  });

  it.each(esperadas)('%s tiene la proporción de la página y no pasa de 130 KB', async (nombre) => {
    const ruta = resolve(carpeta, nombre);
    const { width, height, format } = await sharp(ruta).metadata();
    const ancho = Number(/-(\d+)\./.exec(nombre)![1]);
    const caja = nombre.startsWith('app') ? FOTO : RECORTE;
    expect([width, height]).toEqual([ancho, (ancho * caja.alto) / caja.ancho]);
    expect(format).toBe(nombre.endsWith('.webp') ? 'webp' : 'heif');
    expect(statSync(ruta).size).toBeLessThan(130_000);
  });
});

it('los destinos que cuenta la página son los de Exportar, con los archivos que salen', () => {
  // El WAV sale siempre. La app habla aquí el idioma de quien la prueba: se comparan los nombres en uno de los dos.
  const cuantos = EXPORT_PRESETS.map(({ fields: f }) => ['.wav', ...(f.midi ? ['.mid'] : []), ...(f.mp3 ? ['.mp3'] : []), ...(f.stems ? ['.wav'] : [])]);
  for (const i of IDIOMAS) expect(TEXTOS[i].llevar.destinos.map((d) => d.archivos.map((a) => a.slice(-4)))).toEqual(cuantos);
  const nombres = IDIOMAS.map((i) => TEXTOS[i].llevar.destinos.map((d) => d.nombre));
  expect(nombres).toContainEqual(EXPORT_PRESETS.map((p) => p.title));
});
