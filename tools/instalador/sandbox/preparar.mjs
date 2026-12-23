// Prepara la prueba del instalador en Windows Sandbox. NO la abre ni ejecuta nada.
//
//   node tools/instalador/sandbox/preparar.mjs <Setup de la 4.0.0> <Setup de la nueva>
//
// Deja una carpeta nueva en la temporal con los dos instaladores, el guion y un .wsb con las
// rutas de este PC. Un doble clic en ese .wsb abre el Sandbox (hay que tenerlo activado en
// «Características de Windows»), corre prueba.ps1 y deja `informe\informe.txt` al lado.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url));
const xml = (t) => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** La versión que dice el nombre de un instalador. */
export function versionDe(ruta) {
  const v = /^Orbit-Studio-Setup-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)\.exe$/.exec(basename(ruta))?.[1];
  if (!v) throw new Error(`«${basename(ruta)}» no se llama como un instalador de Orbit`);
  return v;
}

export function preparar(vieja, nueva) {
  if (versionDe(vieja) !== '4.0.0') throw new Error('la primera tiene que ser la 4.0.0');
  const version = versionDe(nueva);
  for (const f of [vieja, nueva]) if (!existsSync(f)) throw new Error(`no está ${basename(f)}`);
  const carpeta = realpathSync.native(mkdtempSync(join(tmpdir(), 'orbit-sandbox-')));
  const entrada = join(carpeta, 'entrada');
  const informe = join(carpeta, 'informe');
  mkdirSync(entrada);
  mkdirSync(informe);
  copyFileSync(vieja, join(entrada, 'vieja.exe'));
  copyFileSync(nueva, join(entrada, 'nueva.exe'));
  writeFileSync(join(entrada, 'version.txt'), version);
  // Con su marca: sin ella, Windows PowerShell lee mal las tildes.
  for (const f of ['piezas.ps1', 'prueba.ps1']) writeFileSync(join(entrada, f), `\uFEFF${readFileSync(join(AQUI, f), 'utf8')}`);
  const wsb = join(carpeta, 'prueba.wsb');
  writeFileSync(wsb, readFileSync(join(AQUI, 'prueba.wsb'), 'utf8').replace('{{ENTRADA}}', () => xml(entrada)).replace('{{INFORME}}', () => xml(informe)));
  return { carpeta, wsb, informe: join(informe, 'informe.txt') };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [vieja, nueva] = process.argv.slice(2);
    if (!vieja || !nueva) throw new Error('faltan los dos instaladores: el de la 4.0.0 y el nuevo');
    const { wsb, informe } = preparar(resolve(vieja), resolve(nueva));
    console.log(`Listo, sin abrir nada.\n  Para probar: doble clic en ${wsb}\n  El resultado: ${informe}`);
  } catch (e) {
    console.error(`SE PARA: ${e.message}`);
    process.exitCode = 1;
  }
}
