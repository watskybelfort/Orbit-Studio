// El único guion para publicar Orbit (INS-03): empaqueta, comprueba, firma la
// actualización, sube la versión a GitHub y despliega la web, en ese orden. Si algo
// falla, se para ahí y dice cómo seguir.
//
//   npm run publicar                          ENSAYO: lo prepara y comprueba todo; no sube nada
//   npm run publicar -- --sin-empaquetar      ensayo con lo que ya hay en apps/desktop/dist
//   npm run publicar -- --de-verdad --notas <notas.md>
//   npm run publicar -- --de-verdad --solo-web    la versión ya está; faltaba la web
//
//   --clave <ruta>      la clave que firma, o ORBIT_CLAVE_ACTUALIZACIONES. Siempre fuera
//                       de cualquier repositorio (docs/FIRMA.md)
//   ORBIT_WEB_ORIGEN    la dirección de la web. Sin ella, la web no se despliega
//
// La versión sube como borrador y no se hace visible hasta que GitHub devuelve la misma
// huella de cada archivo: nadie se encuentra una versión a medias.
//
// Las pruebas y el lint se pasan antes. Esto no los repite.
import { execFileSync } from 'node:child_process';
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SIGNATURE_CONTEXT, parseBlockMap, parseManifest, verifyManifest } from '../apps/desktop/src/main/self-update.ts';
import { UPDATE_PUBLIC_KEY } from '../apps/desktop/src/main/update-key.ts';
import { fichaDe } from './qa/compilar-instalador.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(RAIZ, 'apps', 'desktop', 'dist');
const CON_VALOR = new Set(['--clave', '--notas']);
const SUELTAS = new Set(['--de-verdad', '--sin-empaquetar', '--solo-web']);

/** Una opción mal escrita para el guion: publicar no es sitio para adivinar. */
export function leerOpciones(args, entorno = {}) {
  const o = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (SUELTAS.has(a)) o[a] = true;
    else if (CON_VALOR.has(a) && args[i + 1] && !args[i + 1].startsWith('--')) o[a] = args[++i];
    else throw new Error(`no entiendo «${a}»`);
  }
  const r = {
    deVerdad: o['--de-verdad'] === true,
    empaquetar: o['--sin-empaquetar'] !== true,
    soloWeb: o['--solo-web'] === true,
    notas: o['--notas'] ?? null,
    clave: o['--clave'] ?? (entorno.ORBIT_CLAVE_ACTUALIZACIONES || null),
    origen: entorno.ORBIT_WEB_ORIGEN || null,
  };
  if (r.deVerdad && !r.empaquetar) throw new Error('--sin-empaquetar es solo para ensayar: lo que se publica se compila en el momento');
  if (r.deVerdad && !r.soloWeb && !r.notas) throw new Error('faltan las novedades: --notas <archivo.md>');
  if (r.origen && !/^https:\/\/[^/\s]+\/?$/.test(r.origen)) throw new Error('ORBIT_WEB_ORIGEN tiene que ser https://dominio');
  return r;
}

/**
 * La clave privada, para firmar, o null si no hay. Ningún error enseña lo que había en
 * el archivo: `JSON.parse`, por ejemplo, copia un trozo en el suyo.
 */
export function leerClave(ruta, publica) {
  if (!ruta && !publica) return null;
  if (!ruta) throw new Error('Orbit lleva clave pública y falta la privada: sin firma, quien ya la tiene instalada no podría actualizarse. Pásala con --clave');
  if (!publica) throw new Error('hay clave privada, pero falta pegar la pública en apps/desktop/src/main/update-key.ts');
  if (!isAbsolute(ruta) || !existsSync(ruta)) throw new Error('no encuentro la clave: hace falta su ruta completa');
  for (let d = dirname(realpathSync.native(ruta)); ; d = dirname(d)) {
    if (existsSync(join(d, '.git'))) throw new Error('la clave está dentro de un repositorio: sácala de ahí y, si llegó a subirse, haz otra');
    if (d === dirname(d)) break;
  }
  let clave;
  try {
    // El `>` de PowerShell guarda en UTF-16, o en UTF-8 con marca: valen los tres.
    const bytes = readFileSync(ruta);
    const { privateKey } = JSON.parse(bytes.toString(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8').replace(/^\uFEFF/, ''));
    clave = createPrivateKey({ key: Buffer.from(privateKey, 'base64'), format: 'der', type: 'pkcs8' });
  } catch {
    throw new Error('ese archivo no es una clave de «gallery-sign.ts keygen»');
  }
  if (createPublicKey(clave).export({ format: 'der', type: 'spki' }).toString('base64') !== publica) throw new Error('la clave privada no es la pareja de la pública de update-key.ts');
  return clave;
}

/** Lo que Orbit lee para actualizarse, y su firma. Se comprueba con el código de la app. */
export function manifiesto({ version, exe, blockmap, clave, publica, fecha = new Date() }) {
  const sha512 = createHash('sha512').update(exe).digest('base64');
  const archivo = `Orbit-Studio-Setup-${version}.exe`;
  const texto = `version: ${version}\nfiles:\n  - url: ${archivo}\n    sha512: ${sha512}\n    size: ${exe.length}\npath: ${archivo}\nsha512: ${sha512}\nreleaseDate: '${fecha.toISOString()}'\n`;
  const leido = parseManifest(texto);
  if (leido?.version !== version || leido.sha512 !== sha512 || leido.size !== exe.length) throw new Error('la app no entendería este latest.yml');
  if (!parseBlockMap(blockmap, exe.length)) throw new Error('el .blockmap no es el de este instalador');
  if (!clave) return { texto, firma: null };
  const firma = sign('sha256', Buffer.from(SIGNATURE_CONTEXT + texto), { key: clave, dsaEncoding: 'ieee-p1363' }).toString('base64');
  if (!verifyManifest(texto, firma, publica)) throw new Error('la app no aceptaría esta firma');
  return { texto, firma };
}

/** Qué le falta a la ficha del instalador; vacío si está bien. */
export function fallosDeFicha({ textos, nsis, dpi }, version) {
  const fallos = [];
  if (textos.CompanyName !== 'Orbit Studio') fallos.push(`el editor es «${textos.CompanyName ?? ''}»`);
  if (!textos.FileVersion?.startsWith(version.replace(/-.*/, ''))) fallos.push(`dice ser la ${textos.FileVersion ?? '?'}`);
  if (!/^3\.12\b/.test(nsis ?? '')) fallos.push(`está hecho con NSIS ${nsis ?? '?'}`);
  if (!dpi) fallos.push('se vería borroso: su manifiesto no declara la escala');
  return fallos;
}

/** Los archivos de GitHub, contra los de aquí. */
export function fallosDeSubida(subidos, locales) {
  const fallos = locales.filter(({ nombre, sha256, bytes }) => {
    const s = subidos.find((a) => a.name === nombre);
    return !s || s.state !== 'uploaded' || s.size !== bytes || s.digest !== `sha256:${sha256}`;
  }).map((l) => l.nombre);
  return [...fallos, ...subidos.filter((s) => !locales.some((l) => l.nombre === s.name)).map((s) => `${s.name}, que sobra`)];
}

/** La de `npx`, exacta: con `wrangler@4` la web saldría con lo último que hubiera ese día. */
const WRANGLER = 'wrangler@4.177.0';

/** El entorno de lo que se lanza: dónde está la clave que firma no le hace falta a nadie más. */
export function entornoDeOtros(entorno, mas = {}) {
  const e = { ...entorno, ...mas };
  for (const k of Object.keys(e)) if (k.toUpperCase() === 'ORBIT_CLAVE_ACTUALIZACIONES') delete e[k]; // Windows no distingue mayúsculas
  return e;
}

/** Órdenes de verdad. `npm` y `npx` son `.cmd`: pasan por la consola, siempre con texto fijo. */
const ordenes = {
  leer: (que, args) => execFileSync(que, args, { cwd: RAIZ, env: entornoDeOtros(process.env), encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim(),
  hacer: (que, args, { cwd = RAIZ, env = {} } = {}) => void execFileSync(que, args, { cwd, env: entornoDeOtros(process.env, env), stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true, shell: /^np[mx]$/.test(que) && process.platform === 'win32' }),
};

/** De aquí sale todo lo que va dentro del instalador. */
export const ENTRADAS = ['apps/desktop', 'packages', 'tools/stubs', 'tools/instalador', 'package.json', 'package-lock.json'];
/** Y de aquí, además de `packages`, lo que va en la web. */
const DE_LA_WEB = ['apps/web', 'packages', 'package.json', 'package-lock.json'];
/** El único que la propia publicación deja cambiado: se vuelve a escribir en cada una. */
const RELEASE_JSON = 'apps/web/src/datos/release.json';
/**
 * Lo que se vuelve a hacer cada vez, y las dependencias. Lo demás, si git no lo sigue, sobra.
 * De `out` se empaqueta todo, y compilar solo vacía sus tres carpetas (`emptyOutDir` en
 * electron.vite.config.ts): algo suelto al lado de ellas se colaría en cada versión. De `build`,
 * donde electron-builder busca iconos y guiones, solo se rehace la ventana del instalador.
 */
const SE_REHACE = /^(apps\/desktop\/(dist|out\/(main|preload|renderer)|node_modules)|apps\/web\/(dist|node_modules|\.wrangler)|packages\/[^/]+\/(node_modules|dist))\/|^apps\/desktop\/build\/OrbitSetup\.exe$|^(apps|packages)\/[^/]+\/[^/]+\.tsbuildinfo$/;

/** Archivos que git no sigue, o ignora, y que acabarían dentro del instalador. `texto`: de `git status`. */
export function losQueSobran(texto) {
  return texto.split(/\r?\n/).filter((l) => /^(\?\?|!!) /.test(l)).map((l) => l.slice(3).replace(/^"|"$/g, '')).filter((r) => !SE_REHACE.test(r));
}

/** ¿Es lo que hay en el disco, exactamente, ese commit? Vacío si sí. */
function noEsElCommit(leer, commit, entradas = ENTRADAS) {
  const avisos = [];
  if (leer('git', ['rev-parse', 'HEAD']) !== commit) avisos.push('el commit ha cambiado');
  if (leer('git', ['status', '--porcelain', '--untracked-files=no', '--', '.', `:(exclude)${RELEASE_JSON}`])) avisos.push('hay cambios sin commit');
  const sobran = losQueSobran(leer('git', ['-c', 'core.quotePath=false', 'status', '--porcelain', '--ignored', '--untracked-files=all', '--', ...entradas]));
  if (sobran.length) avisos.push(`git no sigue ${sobran.slice(0, 5).join(', ')}${sobran.length > 5 ? ` y ${sobran.length - 5} más` : ''}, y se publicaría`);
  return avisos;
}

/** Siempre dicho: sin él, `gh` lo deduce de la carpeta, y en una copia podría ser otro. Es donde Orbit busca. */
const EN_REPO = ['--repo', 'watskybelfort/Orbit-Studio'];

/** Lo que haya de esa versión en GitHub, o null. Que no haya red no es que no exista. */
function enGitHub(leer, tag) {
  try {
    return JSON.parse(leer('gh', ['release', 'view', tag, ...EN_REPO, '--json', 'isDraft,assets']));
  } catch (e) {
    if (/release not found/i.test(`${e.stderr ?? ''}${e.message}`)) return null;
    throw new Error('GitHub no contesta, o falta entrar con «gh auth login»', { cause: e });
  }
}

export async function publicar(o, { leer, hacer } = ordenes, { version, dist = DIST, publica = UPDATE_PUBLIC_KEY, ficha = fichaDe, decir = console.log } = {}) {
  const tag = `v${version}`;
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(version ?? '')) throw new Error('la versión de package.json no es una versión');
  decir(o.deVerdad ? `Se publica Orbit ${version}.` : `Ensayo de Orbit ${version}: no se sube nada.`);

  // Lo primero, también si solo falta la web: que lo que sale sea lo último de main, tal cual.
  const commit = leer('git', ['rev-parse', 'HEAD']);
  const avisos = noEsElCommit(leer, commit, o.soloWeb ? DE_LA_WEB : [...new Set([...ENTRADAS, ...DE_LA_WEB])]);
  leer('git', ['fetch', '--quiet', 'origin', 'main']);
  if (leer('git', ['rev-parse', 'origin/main']) !== commit) avisos.push('esto no es lo último de main');
  const pararse = () => {
    if (avisos.length && o.deVerdad) throw new Error(avisos.join('; '));
    for (const a of avisos) decir(`  Aviso: ${a}. De verdad, se pararía aquí.`);
  };
  if (o.soloWeb) pararse();

  if (!o.soloWeb) {
    // Antes de compilar diez minutos, lo que se puede saber ya.
    const clave = leerClave(o.clave, publica);
    decir(clave ? 'La actualización va firmada.' : 'Sin clave: la versión sale sin firma de actualización, y Orbit solo avisa y enlaza (docs/FIRMA.md).');
    if (o.notas && !(existsSync(o.notas) && readFileSync(o.notas, 'utf8').trim())) avisos.push('las novedades están vacías');
    const antes = enGitHub(leer, tag);
    if (antes && !antes.isDraft) avisos.push(`la ${version} ya está publicada`);
    pararse();

    if (o.empaquetar) hacer('npm', ['run', 'dist', '-w', '@orbit/desktop']);
    const instalador = join(dist, `Orbit-Studio-Setup-${version}.exe`);
    const mapa = `${instalador}.blockmap`;
    if (!existsSync(instalador) || !existsSync(mapa)) throw new Error(`no está el instalador de la ${version} con su .blockmap en apps/desktop/dist`);
    hacer(process.execPath, [join(RAIZ, 'tools', 'qa', 'package-smoke.mjs'), join(dist, 'win-unpacked'), instalador]);
    // Compilar tarda minutos: si algo cambió entre medias, lo de dentro no es ese commit.
    const despues = noEsElCommit(leer, commit).filter((a) => !avisos.includes(a));
    if (despues.length) throw new Error(`mientras se compilaba, ${despues.join('; ')}: esto no es el commit ${commit.slice(0, 8)}. Vuelve a lanzarlo`);
    const mal = fallosDeFicha(ficha(instalador), version);
    if (mal.length) throw new Error(`el instalador no está bien: ${mal.join('; ')}`);

    const { texto, firma } = manifiesto({ version, exe: readFileSync(instalador), blockmap: readFileSync(mapa), clave, publica });
    const yml = join(dist, 'latest.yml');
    writeFileSync(yml, texto);
    const rutas = [instalador, mapa, yml];
    if (firma) {
      writeFileSync(`${yml}.sig`, `${firma}\n`);
      rutas.push(`${yml}.sig`);
    }
    const locales = rutas.map((ruta) => ({ nombre: ruta.split(/[\\/]/).pop(), bytes: statSync(ruta).size, sha256: createHash('sha256').update(readFileSync(ruta)).digest('hex') }));
    for (const l of locales) decir(`  ${l.nombre} · ${(l.bytes / 1e6).toFixed(1)} MB · ${l.sha256}`);

    if (!o.deVerdad) decir(`Ensayo: aquí se subirían esos ${locales.length} archivos a la ${tag}.`);
    else {
      if (antes) {
        hacer('gh', ['release', 'upload', tag, ...EN_REPO, ...rutas, '--clobber']);
        hacer('gh', ['release', 'edit', tag, ...EN_REPO, '--notes-file', o.notas, '--target', commit]);
      } else {
        hacer('gh', ['release', 'create', tag, ...EN_REPO, ...rutas, '--draft', '--target', commit, '--title', `Orbit Studio ${version}`, '--notes-file', o.notas, ...(version.includes('-') ? ['--prerelease'] : [])]);
      }
      const fallos = fallosDeSubida(enGitHub(leer, tag)?.assets ?? [], locales);
      if (fallos.length) throw new Error(`no subió bien: ${fallos.join(', ')}. La ${version} sigue en borrador, sin verse; vuelve a lanzar esto`);
      hacer('gh', ['release', 'edit', tag, ...EN_REPO, '--draft=false', ...(version.includes('-') ? [] : ['--latest'])]);
      decir(`Publicada la ${version}.`);
    }
  }

  if (version.includes('-')) return void decir('Es una versión de prueba: la web se queda con la anterior.');
  if (!o.origen) return void decir('La web no se despliega: falta ORBIT_WEB_ORIGEN, su dirección.');
  if (!o.deVerdad) return void decir(`Ensayo: aquí se desplegaría la web en ${o.origen}.`);
  try {
    hacer('npm', ['run', 'web:release']);
    hacer('npm', ['run', 'web:build'], { env: { ORBIT_WEB_ORIGEN: o.origen } });
    hacer('npx', ['--yes', WRANGLER, 'deploy'], { cwd: join(RAIZ, 'apps', 'web') });
  } catch (e) {
    throw new Error('la versión está publicada, pero la web no se desplegó. Para repetir solo eso: npm run publicar -- --de-verdad --solo-web', { cause: e });
  }
  decir('Desplegada la web. Falta el commit de apps/web/src/datos/release.json.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { version } = JSON.parse(readFileSync(join(RAIZ, 'apps', 'desktop', 'package.json'), 'utf8'));
    await publicar(leerOpciones(process.argv.slice(2), process.env), ordenes, { version });
  } catch (e) {
    console.error(`SE PARA: ${e.message}`);
    process.exitCode = 1;
  }
}
