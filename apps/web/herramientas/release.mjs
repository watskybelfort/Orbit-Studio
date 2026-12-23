// Apunta en la web cuál es la última versión publicada de Orbit: número, fecha,
// peso, huella y enlace del instalador, tal como los da GitHub.
//
//   npm run web:release              lee la última publicada y escribe src/datos/release.json
//   npm run web:release -- --mirar   solo dice si está al día, y sale con 1 si no
//
// Va después de publicar la versión y antes de construir la web. Solo lee de
// GitHub, con la sesión de `gh`; no publica nada.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const DESTINO = resolve(import.meta.dirname, '../src/datos/release.json');

/** De lo que contesta `gh release view --json` a lo que enseña la web. Si algo no está, se dice: una descarga a medias no se publica. */
export function deGitHub({ tagName, publishedAt, isDraft, isPrerelease, assets }) {
  const version = /^v(\d+\.\d+\.\d+)$/.exec(tagName ?? '')?.[1];
  if (!version || isDraft || isPrerelease) throw new Error(`${tagName} no es una versión publicada`);
  const exe = assets.filter((a) => a.name.endsWith('.exe'));
  if (exe.length !== 1) throw new Error(`${tagName} tiene ${exe.length} instaladores, y tiene que haber uno`);
  const [{ size, digest, url, state }] = exe;
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(digest ?? '')?.[1];
  if (!sha256) throw new Error(`el instalador de ${tagName} no trae su huella SHA-256`);
  if (state !== 'uploaded' || !(size > 0)) throw new Error(`el instalador de ${tagName} no ha terminado de subirse`);
  if (!url.startsWith('https://github.com/') || !url.includes(`/releases/download/${tagName}/`)) throw new Error(`dirección rara: ${url}`);
  return { version, fecha: publishedAt.slice(0, 10), bytes: size, sha256, url };
}

export function ultima() {
  const texto = execFileSync('gh', ['release', 'view', '--repo', 'watskybelfort/Orbit-Studio', '--json', 'tagName,publishedAt,isDraft,isPrerelease,assets'], { encoding: 'utf8', cwd: import.meta.dirname, windowsHide: true });
  return deGitHub(JSON.parse(texto));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const nueva = `${JSON.stringify(ultima(), null, 2)}\n`;
    const igual = readFileSync(DESTINO, 'utf8').replace(/\r/g, '') === nueva;
    if (process.argv.includes('--mirar')) {
      console.log(igual ? 'la web enseña la última versión' : 'la web enseña otra versión: npm run web:release');
      process.exitCode = igual ? 0 : 1;
    } else {
      if (!igual) writeFileSync(DESTINO, nueva);
      console.log(`${igual ? 'ya estaba' : 'apuntada'} la ${JSON.parse(nueva).version}`);
    }
  } catch (e) {
    console.error(`FALLO: ${e.message}`);
    process.exitCode = 1;
  }
}
