/** Las fotos de la app se cambian repitiendo herramientas/captura.mjs, sin tocar la página. Aquí se ve si han salido como las espera. */

import { readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { IDIOMAS } from '../src/datos/rutas';
import { FOTO } from '../src/piezas/Ventana';

const carpeta = resolve(import.meta.dirname, '../src/capturas');
const VERSIONES = ['1440.avif', '2880.avif', '1440.webp'];
const esperadas = IDIOMAS.flatMap((i) => ['oscuro', 'claro'].flatMap((tema) => VERSIONES.map((v) => `app-${i}-${tema}-${v}`)));

describe('las fotos de la app', () => {
  it('están todas, y ninguna de más', () => {
    expect(readdirSync(carpeta).sort()).toEqual([...esperadas].sort());
  });

  it.each(esperadas)('%s tiene la proporción de la página y no pasa de 130 KB', async (nombre) => {
    const ruta = resolve(carpeta, nombre);
    const { width, height, format } = await sharp(ruta).metadata();
    const ancho = Number(/-(\d+)\./.exec(nombre)![1]);
    expect([width, height]).toEqual([ancho, (ancho * FOTO.alto) / FOTO.ancho]);
    expect(format).toBe(nombre.endsWith('.webp') ? 'webp' : 'heif');
    expect(statSync(ruta).size).toBeLessThan(130_000);
  });
});
