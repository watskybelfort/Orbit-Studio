// La lista de archivos de cada versión: `resources\orbit-archivos.txt`, tamaño y ruta por línea, y al final cuántos son.
//
// Con ella el instalador comprueba que la versión nueva llegó entera, y sabe qué quitar de la
// anterior sin llevarse nada que no sea suyo (apps/desktop/instalador/ventana/Inventario.cs).
// La escribe electron-builder al empaquetar, con la carpeta de la app ya terminada y justo
// antes de comprimirla (`artifactBuildStarted` en electron-builder.yml).
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { nsisDirecto } from './nsis-directo.mjs';

export const LISTA = 'resources/orbit-archivos.txt';

/** Todos los archivos de una carpeta, con `/` y en orden. Un enlace no cabe en una app. */
export function archivosDe(carpeta, dentro = '') {
  return readdirSync(join(carpeta, dentro), { withFileTypes: true })
    .flatMap((e) => {
      const ruta = dentro ? `${dentro}/${e.name}` : e.name;
      if (e.isDirectory()) return archivosDe(carpeta, ruta);
      if (!e.isFile()) throw new Error(`${ruta} no es un archivo normal`);
      return [ruta];
    })
    .sort();
}

/** Lo que dice la lista de esa app: ruta → tamaño. Si está cortada, se para. */
export function leerInventario(carpeta) {
  const lineas = readFileSync(join(carpeta, LISTA), 'utf8').replace(/\n$/, '').split('\n');
  const total = lineas.pop();
  if (total !== `total\t${lineas.length}`) throw new Error(`${LISTA} está cortada: su última línea no dice que son ${lineas.length}`);
  return new Map(lineas.map((l) => {
    const [mide, ruta] = l.split('\t');
    return [ruta.replaceAll('\\', '/'), Number(mide)];
  }));
}

export function escribirInventario(carpeta) {
  const suyos = archivosDe(carpeta).filter((r) => r !== LISTA);
  writeFileSync(join(carpeta, LISTA), suyos.map((r) => `${statSync(join(carpeta, r)).size}\t${r.replaceAll('/', '\\')}\n`).join('') + `total\t${suyos.length}\n`);
  return suyos.length;
}

/** El gancho de electron-builder. No dice dónde está la app: al lado de lo que va a compilar. */
export function artifactBuildStarted({ file }) {
  nsisDirecto();
  const app = join(dirname(file), 'win-unpacked');
  if (!existsSync(join(app, 'resources', 'app.asar'))) throw new Error(`no encuentro la app empaquetada en ${app}: sin su lista el instalador no pondría nada`);
  console.log(`  • lista de archivos escrita  total=${escribirInventario(app)}`);
}
