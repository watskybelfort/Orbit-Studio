/**
 * El pack de fábrica, medido: defectos que se oyen en CADA golpe y que ningún
 * test de forma ve. Se miden los WAV del disco, que son los que viajan en el
 * instalador, con el mismo banco que se usa a mano (`medir.ts`).
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { leerWav, medirSonido, type Medidas } from './medir';
import { entrySamples, loadManifest } from '../src/index';

const PACK = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'factory');
const { entries } = loadManifest(fs.readFileSync(path.join(PACK, 'manifest.json'), 'utf8'));

const medidas = new Map<string, Medidas>();
function medir(file: string): Medidas {
  let m = medidas.get(file);
  if (!m) medidas.set(file, (m = medirSonido(leerWav(fs.readFileSync(path.join(PACK, file))))));
  return m;
}

describe('ningún archivo del pack trae un defecto objetivo', () => {
  // Medir los 290 WAV cuesta unos segundos en reposo; de ahí el margen.
  it('sin continua: se come margen y chasquea al cortar la nota', () => {
    // El bajo redondo salió a -30 dBFS de continua y nadie lo vio en un año.
    // El peor de los demás es el loop hardtek, a -45.
    const malos = entries
      .flatMap((e) => entrySamples(e))
      .map((s) => ({ file: s.file, dc: medir(s.file).dcDb }))
      .filter((x) => x.dc > -44);
    expect(malos).toEqual([]);
  }, 60_000);

  it('todos acaban en silencio, sin escalón', () => {
    const malos = entries
      .flatMap((e) => entrySamples(e))
      .map((s) => ({ file: s.file, fin: medir(s.file).finDb }))
      .filter((x) => x.fin > -30);
    expect(malos).toEqual([]);
  }, 60_000);
});
