// Smoke test del PAQUETE de Windows (no de la app corriendo).
//
// Por qué no CDP: el proceso empaquetado apaga a propósito el puerto de
// depuración remota — `apps/desktop/src/main/index.ts` calcula
// `debugPort` como `!app.isPackaged ? process.env['ORBIT_DEBUG_PORT'] : undefined`,
// así que un `.exe` instalado NUNCA abre el puerto CDP que usa
// `tools/qa/cdp.mjs`. Eso es una guarda de seguridad deliberada (no exponer
// el protocolo de depuración en la app que corre en la máquina del usuario),
// no un descuido — así que un smoke "abrir la app y hablarle por CDP" no es
// viable en CI sin debilitar esa guarda. Este script hace la comprobación que
// SÍ es viable y además más determinística: que lo que `electron-builder`
// generó tenga el pack de sonidos completo en la ruta exacta que el main
// busca cuando `app.isPackaged` (`factoryDir()` en
// `apps/desktop/src/main/index.ts`, resources/sound-library) — el fallo
// concreto que preocupaba a la auditoría: la app instalada arrancando sin
// sonidos porque `extraResources` se desalineó, con el build de CI en verde
// igual porque nunca empaqueta.
//
// Uso:
//   node tools/qa/package-smoke.mjs [dir-unpacked] [instalador.exe]
//
// Sin argumentos: busca dentro de apps/desktop/dist/ una carpeta *-unpacked
// (la que deja electron-builder con target nsis antes de armar el instalador)
// y el instalador. Si hay varios instaladores, toma el que se llama como la
// versión ACTUAL de apps/desktop/package.json (`Orbit-Studio-Setup-<v>.exe`,
// el artifactName de electron-builder.yml): es determinista y no adivina «el
// más nuevo» (auditoría 05-H17: en dist/ se juntaban 5 instaladores viejos y
// el smoke sin argumentos fallaba). Si ninguno o más de uno casa, exige rutas
// explícitas: elegir por fecha o versión más alta podría validar otro build.
//
// Además lee los FUSIBLES del ejecutable (auditoría 05-H12): el `.exe` no
// puede servir de Node genérico (`ELECTRON_RUN_AS_NODE`), ni aceptar
// `NODE_OPTIONS` ni `--inspect`, y solo carga la app del asar. La guarda del
// CDP de arriba no cubría eso: las opciones de Node seguían vivas.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { LISTA, archivosDe, leerInventario } from '../instalador/inventario.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const distDir = join(repoRoot, 'apps', 'desktop', 'dist');
const sourceManifestPath = join(
  repoRoot,
  'packages',
  'sound-library',
  'factory',
  'manifest.json',
);

function fail(msg) {
  console.error(`FALLO: ${msg}`);
  process.exit(1);
}

function findUnpackedDir() {
  if (process.argv[2]) return resolve(process.argv[2]);
  if (!existsSync(distDir)) {
    fail(`no existe ${distDir} — ¿corriste "npm run dist -w @orbit/desktop" antes?`);
  }
  const candidates = readdirSync(distDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.endsWith('-unpacked'));
  if (candidates.length === 0) fail(`no encontré ninguna carpeta *-unpacked dentro de ${distDir}`);
  if (candidates.length > 1) fail(`hay varias carpetas *-unpacked en ${distDir}; indicá su ruta explícita como primer argumento`);
  return join(distDir, candidates[0].name);
}

/** Versión actual de la app, o null si no se puede leer. */
function currentVersion() {
  try {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'apps', 'desktop', 'package.json'), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : null;
  } catch {
    return null;
  }
}

function findInstaller() {
  if (process.argv[3]) {
    const explicit = resolve(process.argv[3]);
    if (!existsSync(explicit) || !statSync(explicit).isFile()) fail(`no existe el archivo instalador indicado: ${explicit}`);
    return explicit;
  }
  if (!existsSync(distDir)) return null;
  const candidates = readdirSync(distDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.exe'));
  if (candidates.length > 1) {
    const version = currentVersion();
    const matching = version ? candidates.filter((entry) => entry.name.endsWith(`-${version}.exe`)) : [];
    if (matching.length === 1) return join(distDir, matching[0].name);
    fail(`hay varios instaladores en ${distDir} y ninguno es justo el de la versión actual (${version ?? 'desconocida'}); indicá la ruta explícita del build actual como segundo argumento`);
  }
  return candidates.length === 1 ? join(distDir, candidates[0].name) : null;
}

// ── Fusibles de Electron ─────────────────────────────────────────────────────
// Formato (el de @electron/fuses, leído a mano para no depender de un paquete
// transitivo): el centinela, un byte de versión (1), un byte de longitud y un
// byte por fusible: '0' apagado, '1' encendido, 'r' retirado.
const FUSE_SENTINEL = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
const FUSE_NAMES = [
  'RunAsNode',
  'EnableCookieEncryption',
  'EnableNodeOptionsEnvironmentVariable',
  'EnableNodeCliInspectArguments',
  'EnableEmbeddedAsarIntegrityValidation',
  'OnlyLoadAppFromAsar',
  'LoadBrowserProcessSpecificV8Snapshot',
  'GrantFileProtocolExtraPrivileges',
];
/** Lo que exige `electronFuses` de apps/desktop/electron-builder.yml. */
const REQUIRED_FUSES = {
  RunAsNode: false,
  EnableNodeOptionsEnvironmentVariable: false,
  EnableNodeCliInspectArguments: false,
  OnlyLoadAppFromAsar: true,
  EnableCookieEncryption: true,
};

function readFuses(exePath) {
  const bytes = readFileSync(exePath);
  const at = bytes.indexOf(FUSE_SENTINEL);
  if (at === -1) fail(`no encontré los fusibles de Electron en ${exePath}`);
  const pos = at + FUSE_SENTINEL.length;
  if (bytes[pos] !== 1) fail(`versión de fusibles desconocida (${bytes[pos]}) en ${exePath}`);
  const length = bytes[pos + 1];
  const fuses = {};
  for (let i = 0; i < length && i < FUSE_NAMES.length; i++) {
    const state = String.fromCharCode(bytes[pos + 2 + i]);
    fuses[FUSE_NAMES[i]] = state === '1' ? true : state === '0' ? false : state;
  }
  return fuses;
}

const unpackedDir = findUnpackedDir();
if (!existsSync(unpackedDir)) fail(`no existe el directorio unpacked: ${unpackedDir}`);
console.log(`— Directorio unpacked: ${unpackedDir}`);

// 1) El pack de sonidos está donde el main lo busca empaquetado.
const packDir = join(unpackedDir, 'resources', 'sound-library');
const manifestPath = join(packDir, 'manifest.json');
if (!existsSync(manifestPath)) {
  fail(
    `falta ${manifestPath} — el pack de sonidos no se copió al empaquetar ` +
      `(extraResources en apps/desktop/electron-builder.yml)`,
  );
}

let manifest;
try {
  manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
} catch (err) {
  fail(`manifest.json empaquetado no es JSON válido: ${err.message}`);
}
const entries = manifest.entries;
if (!Array.isArray(entries) || entries.length === 0) {
  fail('manifest.json empaquetado no tiene "entries" válidas');
}

// 2) Coincide con el pack fuente — ni parcial ni de una versión vieja.
if (!existsSync(sourceManifestPath)) {
  fail(`no encuentro el manifest fuente en ${sourceManifestPath} para comparar`);
}
const sourceManifest = JSON.parse(readFileSync(sourceManifestPath, 'utf8'));
const sourceEntries = sourceManifest.entries ?? [];
if (entries.length !== sourceEntries.length) {
  fail(
    `el pack empaquetado tiene ${entries.length} entradas pero el pack fuente ` +
      `tiene ${sourceEntries.length} — se desalineó el extraResources`,
  );
}
if (!isDeepStrictEqual(manifest, sourceManifest)) {
  fail('el manifest empaquetado no coincide con el fuente: cambió la identidad, ruta o metadata del pack');
}

// 3) Cada archivo que el manifest referencia existe de verdad en el pack.
const missing = [];
for (const entry of entries) {
  if (!existsSync(join(packDir, entry.file))) missing.push(entry.file);
}
if (missing.length > 0) {
  fail(
    `${missing.length} archivo(s) del manifest no están en el pack empaquetado, ` +
      `ej.: ${missing.slice(0, 5).join(', ')}`,
  );
}
// El manifest no contiene necesariamente hashes. Dos WAV con el mismo nombre
// y tamaño pueden sonar distinto: comparar bytes evita aprobar una copia vieja
// aunque también se haya copiado el manifest nuevo. Solo un archivo por vez.
for (const entry of sourceEntries) {
  const sourceFile = join(dirname(sourceManifestPath), entry.file);
  const packedFile = join(packDir, entry.file);
  try {
    if (!readFileSync(sourceFile).equals(readFileSync(packedFile))) {
      fail(`contenido distinto del fuente en el audio empaquetado: ${entry.file}`);
    }
  } catch (err) {
    fail(`no pude comparar el contenido de ${entry.file}: ${err.message}`);
  }
}
console.log(`OK — pack de sonidos completo: ${entries.length} entradas, manifest y contenido iguales al fuente en ${packDir}`);

// 4) El ejecutable principal existe en la raíz del unpacked.
const exeInRoot = readdirSync(unpackedDir).find((name) => name.toLowerCase().endsWith('.exe'));
if (!exeInRoot) fail(`no hay ningún .exe en la raíz de ${unpackedDir}`);
console.log(`OK — ejecutable empaquetado: ${exeInRoot}`);

// 4b) Fusibles: ni Node genérico, ni NODE_OPTIONS, ni --inspect; solo el asar.
const fuses = readFuses(join(unpackedDir, exeInRoot));
const wrongFuses = Object.entries(REQUIRED_FUSES)
  .filter(([name, want]) => fuses[name] !== want)
  .map(([name, want]) => `${name}=${String(fuses[name])} (debe ser ${want})`);
if (wrongFuses.length > 0) {
  fail(`fusibles de Electron sin endurecer (electronFuses en electron-builder.yml): ${wrongFuses.join(', ')}`);
}
console.log(`OK — fusibles: ${Object.entries(REQUIRED_FUSES).map(([n, v]) => `${n}=${v}`).join(', ')}`);

// 4c) El desinstalador solo quita lo que tiene en su lista. Si Electron trae un
// archivo nuevo en la raíz, ahí se quedaría para siempre: que se sepa ahora.
const inventoryRules = join(repoRoot, 'apps', 'desktop', 'instalador', 'ventana', 'Inventario.cs');
if (!existsSync(inventoryRules)) fail(`falta ${inventoryRules}: no puedo comprobar qué quita el desinstalador`);
const rootList = /string\[\] Raiz = \{([\s\S]*?)\}/.exec(readFileSync(inventoryRules, 'utf8'))?.[1];
if (!rootList) fail(`no encuentro la lista «Raiz» en ${inventoryRules}`);
const removable = new Set([...rootList.matchAll(/"([^"]+)"/g)].map((m) => m[1]).concat('Orbit Studio.exe', 'resources', 'locales'));
const orphans = readdirSync(unpackedDir).filter((name) => !removable.has(name));
if (orphans.length > 0) {
  fail(`el desinstalador no conoce ${orphans.join(', ')}: añádelo a «Raiz» en apps/desktop/instalador/ventana/Inventario.cs`);
}
console.log(`OK — el desinstalador conoce los ${readdirSync(unpackedDir).length} elementos de la carpeta de la app`);

// 4d) Ni falta ni SOBRA nada. Un archivo que se colara en una carpeta que se empaqueta
// llegaría a todo el mundo: el paquete solo puede llevar lo que se sabe explicar.
if (!existsSync(join(unpackedDir, LISTA))) fail(`falta ${LISTA}: el instalador no pondría nada (artifactBuildStarted en electron-builder.yml)`);
let listed;
try {
  listed = leerInventario(unpackedDir);
} catch (error) {
  fail(error.message);
}
const present = archivosDe(unpackedDir).filter((path) => path !== LISTA);
const off = [
  ...present.filter((path) => listed.get(path) !== statSync(join(unpackedDir, path)).size),
  ...[...listed.keys()].filter((path) => !present.includes(path)),
];
if (off.length > 0) fail(`la carpeta no es la de su lista: ${off.slice(0, 5).join(', ')}`);
/** Cada `file` del manifiesto, también los de dentro: un instrumento trae uno por nota y por fuerza. */
const filesIn = (node) => (node && typeof node === 'object' ? Object.entries(node).flatMap(([k, v]) => (k === 'file' && typeof v === 'string' ? [v] : filesIn(v))) : []);
const sounds = new Set(filesIn(sourceManifest).map((file) => `resources/sound-library/${file}`));
const explained = (path) =>
  !path.includes('/') || // la raíz ya se miró arriba
  sounds.has(path) ||
  /^locales\/(en-US|es|es-419)\.pak$/.test(path) ||
  /^resources\/(app\.asar|elevate\.exe|licencias\/Inter-OFL\.txt|sound-library\/manifest\.json)$/.test(path) ||
  /^resources\/app\.asar\.unpacked\/node_modules\/onnxruntime-node\//.test(path);
const extra = present.filter((path) => !explained(path));
if (extra.length > 0) fail(`en el paquete sobra ${extra.slice(0, 5).join(', ')}${extra.length > 5 ? ` y ${extra.length - 5} más` : ''}`);
const lost = [...sounds].filter((path) => !listed.has(path));
if (lost.length > 0) fail(`faltan sonidos del manifest: ${lost.slice(0, 5).join(', ')}`);
console.log(`OK — ${present.length} archivos, los de su lista, y ninguno de más`);

// 5) Tamaño del instalador (el que se sube a la Release).
const installerPath = findInstaller();
if (installerPath && existsSync(installerPath)) {
  const bytes = statSync(installerPath).size;
  const mb = (bytes / (1024 * 1024)).toFixed(1);
  console.log(`OK — instalador: ${installerPath} (${mb} MB)`);
} else {
  console.warn('AVISO: no encontré el .exe del instalador para reportar su tamaño.');
}

console.log('Smoke test de empaquetado: PASÓ.');
